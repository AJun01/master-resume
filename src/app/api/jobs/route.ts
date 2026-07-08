import { NextResponse } from "next/server";
import { currentUserId } from "@/lib/auth/current-user";
import { listDeadLetter, listJobs } from "@/lib/queue/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Recent jobs + open dead-letter entries for the current user (admin view). */
export async function GET() {
  try {
    const userId = await currentUserId();
    const [jobs, deadLetters] = await Promise.all([
      listJobs(userId),
      listDeadLetter(userId),
    ]);
    return NextResponse.json({ jobs, deadLetters });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to load jobs";
    const status = /unauthorized/i.test(msg) ? 401 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
