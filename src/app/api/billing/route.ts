import { NextResponse } from "next/server";
import { currentUserId } from "@/lib/auth/current-user";
import { purchasablePlans } from "@/lib/billing/plans";
import { billingEnabled } from "@/lib/billing/stripe";
import { getUserPlanId } from "@/lib/billing/subscription";
import { resolveLimits } from "@/lib/billing/enforce";
import { getPeriodUsage } from "@/lib/queue/quota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Billing status for the /billing page: current plan, catalog, usage. */
export async function GET() {
  try {
    const userId = await currentUserId();
    const [plan, usage, limits] = await Promise.all([
      getUserPlanId(userId),
      getPeriodUsage(userId),
      resolveLimits(userId),
    ]);
    const plans = purchasablePlans().map((p) => ({
      id: p.id,
      label: p.label,
      priceUsd: p.priceUsd,
      runs: p.runs,
      costUsd: p.costUsd,
      configured: Boolean(p.priceId),
    }));
    return NextResponse.json({
      billingEnabled: billingEnabled(),
      plan,
      plans,
      usage,
      limits,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to load billing";
    const status = /unauthorized/i.test(msg) ? 401 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
