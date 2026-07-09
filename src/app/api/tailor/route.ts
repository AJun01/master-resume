import { NextResponse } from "next/server";
import { z } from "zod";
import { currentUserId } from "@/lib/auth/current-user";
import { enqueueTailor } from "@/lib/queue/jobs";

export const runtime = "nodejs";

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
 * Enqueue a tailor run (roadmap P3). Returns immediately with a stable job id;
 * the standalone worker consumes the job and the client tails progress via
 * GET /api/tailor/stream?jobId=…. A duplicate request (same user + JD + master
 * version) returns the existing job (`deduped: true`) instead of paying twice.
 *
 * Replaces the old inline SSE pipeline: no more in-process run lock, and no
 * serverless request timeout bounding a multi-minute pipeline.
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

  try {
    const userId = await currentUserId();
    const { jobId, deduped } = await enqueueTailor(userId, parsed.data);
    return NextResponse.json({ jobId, deduped });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to enqueue tailor job";
    const name = e instanceof Error ? e.name : "";
    const status =
      name === "QuotaExceededError"
        ? 429
        : name === "InsufficientCreditsError"
          ? 402
          : /unauthorized/i.test(msg)
            ? 401
            : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
