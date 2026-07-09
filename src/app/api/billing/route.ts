import { NextResponse } from "next/server";
import { currentUserId } from "@/lib/auth/current-user";
import {
  CREDITS_MAX_PER_RUN,
  getBalance,
  hasEnough,
  listLedger,
} from "@/lib/billing/credits";
import { purchasablePacks } from "@/lib/billing/packs";
import { billingEnabled } from "@/lib/billing/stripe";
import { getPeriodUsage } from "@/lib/queue/quota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Billing status for the /billing page (credit model): balance, packs,
 * recent ledger, month-to-date usage, and a run-affordability preflight. */
export async function GET() {
  try {
    const userId = await currentUserId();
    if (!billingEnabled()) {
      // Solo dev / billing off: unlimited, nothing to show or buy.
      return NextResponse.json({
        billingEnabled: false,
        creditsPerRun: CREDITS_MAX_PER_RUN,
        canAfford: true,
      });
    }
    const [balance, ledger, usage] = await Promise.all([
      getBalance(userId),
      listLedger(userId),
      getPeriodUsage(userId),
    ]);
    const packs = purchasablePacks().map((p) => ({
      id: p.id,
      label: p.label,
      credits: p.credits,
      priceUsd: p.priceUsd,
    }));
    return NextResponse.json({
      billingEnabled: true,
      balance,
      creditsPerRun: CREDITS_MAX_PER_RUN,
      canAfford: hasEnough(balance.available, CREDITS_MAX_PER_RUN),
      packs,
      ledger: ledger.map((l) => ({
        id: l.id,
        kind: l.kind,
        credits: l.credits,
        note: l.note,
        createdAt: l.createdAt,
      })),
      usage,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to load billing";
    const status = /unauthorized/i.test(msg) ? 401 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
