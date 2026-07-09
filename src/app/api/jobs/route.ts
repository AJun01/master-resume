import { NextResponse } from "next/server";
import { currentUserId } from "@/lib/auth/current-user";
import { listDeadLetter, listJobs } from "@/lib/queue/jobs";
import { getPeriodUsage } from "@/lib/queue/quota";
import { resolveLimits } from "@/lib/billing/enforce";
import { getUserPlanId } from "@/lib/billing/subscription";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Recent jobs + open dead-letter entries + period usage for the current user. */
export async function GET() {
  try {
    const userId = await currentUserId();
    const [jobs, deadLetters, usage, limits, plan] = await Promise.all([
      listJobs(userId),
      listDeadLetter(userId),
      getPeriodUsage(userId),
      resolveLimits(userId),
      getUserPlanId(userId),
    ]);
    return NextResponse.json({ jobs, deadLetters, usage, limits, plan });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to load jobs";
    const status = /unauthorized/i.test(msg) ? 401 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
