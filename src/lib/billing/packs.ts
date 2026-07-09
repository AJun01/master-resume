/**
 * Credit top-up packs (roadmap P4, credit model). Client-safe: pure data, no
 * Stripe/db imports. One-time purchases (Stripe `mode: "payment"`), not
 * subscriptions. Price ids come from env so the catalog ships without secrets.
 */

export interface CreditPack {
  id: string;
  label: string;
  credits: number;
  priceUsd: number;
  /** Stripe one-time Price id (from env); a pack without one isn't buyable. */
  priceId?: string;
}

export const PACKS: CreditPack[] = [
  {
    id: "starter",
    label: "50 credits",
    credits: 50,
    priceUsd: 10,
    priceId: process.env.STRIPE_PRICE_PACK_STARTER,
  },
  {
    id: "plus",
    label: "200 credits",
    credits: 200,
    priceUsd: 30,
    priceId: process.env.STRIPE_PRICE_PACK_PLUS,
  },
];

export function packById(id: string | null | undefined): CreditPack | undefined {
  return PACKS.find((p) => p.id === id);
}

export function packForPriceId(
  priceId: string | null | undefined,
): CreditPack | undefined {
  if (!priceId) return undefined;
  return PACKS.find((p) => p.priceId && p.priceId === priceId);
}

/** Packs that are actually purchasable (have a configured Stripe price id). */
export function purchasablePacks(): CreditPack[] {
  return PACKS.filter((p) => Boolean(p.priceId));
}
