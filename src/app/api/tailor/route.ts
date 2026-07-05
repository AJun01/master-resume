import { NextResponse } from "next/server";
import { z } from "zod";
import { runTailorPipeline } from "@/lib/tailor/pipeline";
import { setActiveAbortSignal } from "@/lib/claude/client";

/** One tailor run at a time (globalThis survives dev HMR module reloads). */
const g = globalThis as typeof globalThis & { __tailorRunning?: boolean };

export const runtime = "nodejs";
// Pipeline can make up to 5 model calls (analyze + tailor + critic + re-tailor
// + critic). Give it headroom so a slow run isn't cut mid-flight.
export const maxDuration = 300;

const bodySchema = z.object({
  jdText: z.string().min(20, "Paste a fuller job description (>= 20 chars)."),
  company: z.string().optional(),
  roleTitle: z.string().optional(),
  referralSource: z
    .enum(["direct", "referral", "recruiter", "linkedin_easy_apply"])
    .optional(),
  jdUrl: z.string().optional(),
  jdPostedAt: z.string().optional(),
});

/**
 * Streams the 3-pass tailoring pipeline as Server-Sent Events so the UI can
 * show live step-by-step progress. Emits `progress` events per stage and a
 * final `done` (or `error`) event.
 */
export async function POST(req: Request) {
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues.map((i) => i.message).join("; ") },
      { status: 400 },
    );
  }

  if (g.__tailorRunning) {
    return NextResponse.json(
      {
        error:
          "A tailor run is already in progress — wait for it to finish (or restart the server if it's stuck).",
      },
      { status: 409 },
    );
  }
  g.__tailorRunning = true;
  // Browser disconnect / cancel aborts every remaining Claude call in the run
  // instead of letting it finish (and bill) in the background.
  setActiveAbortSignal(req.signal);

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (obj: unknown) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
        } catch {
          // client already disconnected; the abort signal stops the pipeline
        }
      };

      try {
        const result = await runTailorPipeline(parsed.data, (p) =>
          send({ type: "progress", ...p }),
        );
        send({
          type: "done",
          applicationId: result.applicationId,
          resumeVersionId: result.resumeVersionId,
          version: result.version,
          company: result.company,
          roleTitle: result.roleTitle,
          strategy: result.tailor.overall_strategy,
          atsScore: result.qa.atsScore,
          qaPassed: result.qa.passed,
          costUSD: result.costUSD,
          criticScore: result.critic?.score.total ?? null,
          fitScore: result.fit?.evaluation.fit_score ?? null,
          jdFocus: result.fit?.evaluation.jd_primary_focus ?? null,
          objective: Math.round(result.objective * 100),
          attempts: result.attempts,
          suggestionsCount: result.suggestions.length,
        });
      } catch (e) {
        const raw = e instanceof Error ? e.message : "Tailoring failed";
        // Anthropic transient capacity errors → friendly, actionable message.
        const friendly =
          /overload|529|rate.?limit|429|too many requests/i.test(raw)
            ? "Anthropic's API is busy right now (temporary overload). Wait a moment and try again — your input is fine."
            : raw;
        send({ type: "error", message: friendly });
      } finally {
        g.__tailorRunning = false;
        setActiveAbortSignal(null);
        try {
          controller.close();
        } catch {
          // stream may already be closed if the client disconnected
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
