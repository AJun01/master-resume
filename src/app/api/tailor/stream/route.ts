import { NextResponse } from "next/server";
import { currentUserId } from "@/lib/auth/current-user";
import { getJob } from "@/lib/queue/jobs";
import { SSE_MAX_MS, SSE_POLL_MS } from "@/lib/queue/config";
import type { TailorJobResult, TailorProgress } from "@/lib/queue/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Reconnect-safe progress stream (roadmap P3 item 1). The tailor_jobs row is
 * the single source of truth; this route just tails it. Because state lives in
 * the row (not in the connection), a client can drop and reconnect with the
 * same jobId — even after a page reload — and resume from the current step, or
 * receive the terminal result immediately if the job already finished.
 */
export async function GET(req: Request) {
  const jobId = new URL(req.url).searchParams.get("jobId");
  if (!jobId) {
    return NextResponse.json({ error: "jobId is required" }, { status: 400 });
  }

  let userId: string;
  try {
    userId = await currentUserId();
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const initial = await getJob(userId, jobId);
  if (!initial) {
    return NextResponse.json({ error: "Job not found" }, { status: 404 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const send = (obj: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
        } catch {
          closed = true;
        }
      };
      const ping = () => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`: ping\n\n`));
        } catch {
          closed = true;
        }
      };
      const finish = () => {
        closed = true;
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };

      const emitTerminal = (
        status: string,
        result: TailorJobResult | null,
        error: string | null,
      ): boolean => {
        if (status === "completed" && result) {
          send({ type: "done", ...result });
          return true;
        }
        if (status === "failed" || status === "dead") {
          send({
            type: "error",
            message:
              error ??
              "The tailor run failed. See the Jobs page to retry it.",
            status,
          });
          return true;
        }
        if (status === "cancelled") {
          send({ type: "error", message: "Run cancelled.", status });
          return true;
        }
        return false;
      };

      // Snapshot first, so a fresh/reconnected client immediately sees where the
      // run is (or its final result) without waiting a poll interval.
      let lastKey = "";
      const emitProgress = (p: TailorProgress | null | undefined) => {
        if (!p) return;
        const key = `${p.index}:${p.label}`;
        if (key !== lastKey) {
          lastKey = key;
          send({ type: "progress", ...p });
        }
      };

      emitProgress(initial.progress as TailorProgress | null);
      if (
        emitTerminal(
          initial.status,
          initial.result as TailorJobResult | null,
          initial.error,
        )
      ) {
        finish();
        return;
      }
      // Guarantee at least one real event per connection: a still-queued job
      // has no progress yet, and with bounded streams (hardening §2) the client
      // treats any message — including this — as proof the reconnect is healthy.
      if (!initial.progress) {
        send({ type: "status", status: initial.status });
      }

      let sincePing = 0;
      const startedAt = Date.now();
      while (!closed) {
        if (req.signal.aborted) {
          finish();
          return;
        }
        // Bounded stream (hardening §2): close cleanly before a serverless
        // platform kills the response; the EventSource reconnects with the
        // same jobId and resumes from the row snapshot. 0 = unbounded.
        if (SSE_MAX_MS > 0 && Date.now() - startedAt >= SSE_MAX_MS) {
          finish();
          return;
        }
        await sleep(SSE_POLL_MS);
        const row = await getJob(userId, jobId);
        if (!row) {
          send({ type: "error", message: "Job disappeared." });
          finish();
          return;
        }
        emitProgress(row.progress as TailorProgress | null);
        if (
          emitTerminal(
            row.status,
            row.result as TailorJobResult | null,
            row.error,
          )
        ) {
          finish();
          return;
        }
        // Keep-alive comment roughly every 15s so proxies don't drop the idle
        // connection while a long model call is in flight.
        sincePing += SSE_POLL_MS;
        if (sincePing >= 15_000) {
          sincePing = 0;
          ping();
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

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
