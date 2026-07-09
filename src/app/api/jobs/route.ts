import { NextResponse } from "next/server";
import { currentUserId } from "@/lib/auth/current-user";
import { listDeadLetter, listJobs } from "@/lib/queue/jobs";
import { getPeriodUsage, quotaLimits } from "@/lib/queue/quota";
import { creditsEnabled, getBalance } from "@/lib/billing/credits";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Recent jobs + open dead-letter entries + period usage for the current user.
 * `credits` is the available prepaid balance (null when billing is off). */
export async function GET() {
  try {
    const userId = await currentUserId();
    const [jobs, deadLetters, usage, credits] = await Promise.all([
      listJobs(userId),
      listDeadLetter(userId),
      getPeriodUsage(userId),
      creditsEnabled()
        ? getBalance(userId).then((b) => b.available)
        : Promise.resolve(null),
    ]);
    return NextResponse.json({
      jobs,
      deadLetters,
      usage,
      limits: quotaLimits(),
      credits,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to load jobs";
    const status = /unauthorized/i.test(msg) ? 401 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
