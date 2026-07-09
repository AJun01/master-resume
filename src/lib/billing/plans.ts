/**
 * Plan catalog (roadmap P4). Client-safe: pure data + limit math, no Stripe or
 * db imports, so both the pricing UI and the server quota layer can use it.
 *
 * Each plan carries the same shape of monthly limits the P3 quota layer already
 * understands (`0` = unlimited). Stripe price ids come from env so the catalog
 * ships without secrets. `local` is the implicit plan when billing is disabled
 * (solo dev) — unlimited, never shown in the pricing UI.
 */

export type PlanId = "local" | "free" | "pro";

export interface PlanLimits {
  /** max completed tailor runs / month (0 = unlimited) */
  runs: number;
  /** max estimated model spend / month, USD (0 = unlimited) */
  costUsd: number;
}

export interface Plan extends PlanLimits {
  id: PlanId;
  label: string;
  /** USD/month for display (0 = free). */
  priceUsd: number;
  /** Stripe Price id (from env); undefined for free/local. */
  priceId?: string;
  /** Shown on the pricing page? (local is internal-only.) */
  purchasable: boolean;
}

export const PLANS: Record<PlanId, Plan> = {
  local: {
    id: "local",
    label: "Local (unlimited)",
    priceUsd: 0,
    runs: 0,
    costUsd: 0,
    purchasable: false,
  },
  free: {
    id: "free",
    label: "Free",
    priceUsd: 0,
    runs: 10,
    costUsd: 3,
    purchasable: false,
  },
  pro: {
    id: "pro",
    label: "Pro",
    priceUsd: 20,
    runs: 300,
    costUsd: 60,
    priceId: process.env.STRIPE_PRICE_PRO,
    purchasable: true,
  },
};

export const DEFAULT_PLAN: PlanId = "free";

export function isPlanId(v: string | null | undefined): v is PlanId {
  return v === "local" || v === "free" || v === "pro";
}

export function planLimits(planId: PlanId): PlanLimits {
  const p = PLANS[planId] ?? PLANS[DEFAULT_PLAN];
  return { runs: p.runs, costUsd: p.costUsd };
}

/** Resolve which plan a Stripe Price id corresponds to (webhook → plan). */
export function planForPriceId(priceId: string | null | undefined): PlanId | null {
  if (!priceId) return null;
  for (const p of Object.values(PLANS)) {
    if (p.priceId && p.priceId === priceId) return p.id;
  }
  return null;
}

/** Plans shown on the pricing page. */
export function purchasablePlans(): Plan[] {
  return Object.values(PLANS).filter((p) => p.purchasable);
}
