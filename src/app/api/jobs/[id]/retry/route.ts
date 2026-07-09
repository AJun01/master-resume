import { NextResponse } from "next/server";
import { currentUserId } from "@/lib/auth/current-user";
import { retryJob } from "@/lib/queue/jobs";

export const runtime = "nodejs";

/** Manually retry a failed/dead job (roadmap P3 item 3): re-enqueues a new job
 * from the stored input and resolves the dead-letter entry. */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  try {
    const userId = await currentUserId();
    const res = await retryJob(userId, id);
    if (!res) {
      return NextResponse.json(
        { error: "Job not found, not yours, or not in a retryable state." },
        { status: 404 },
      );
    }
    return NextResponse.json(res);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Retry failed";
    const name = e instanceof Error ? e.name : "";
    const status =
      name === "QuotaExceededError"
        ? 429
        : name === "InsufficientCreditsError"
          ? 402
          : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
