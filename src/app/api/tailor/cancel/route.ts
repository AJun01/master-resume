import { NextResponse } from "next/server";
import { z } from "zod";
import { currentUserId } from "@/lib/auth/current-user";
import { requestCancel } from "@/lib/queue/jobs";

export const runtime = "nodejs";

const bodySchema = z.object({ jobId: z.string().min(1) });

/** Cooperatively cancel an in-flight tailor job (roadmap P3). Flags the row and
 * drops the pg-boss job if still queued; the worker stops between stages. */
export async function POST(req: Request) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "jobId is required" }, { status: 400 });
  }
  try {
    const userId = await currentUserId();
    const ok = await requestCancel(userId, parsed.data.jobId);
    if (!ok) {
      return NextResponse.json(
        { error: "Job not found or already finished." },
        { status: 404 },
      );
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Cancel failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
