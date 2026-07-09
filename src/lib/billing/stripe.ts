import Stripe from "stripe";

/**
 * Stripe client singleton (roadmap P4). Server-only — the secret key must never
 * reach the browser. Billing is OFF unless STRIPE_SECRET_KEY is set, mirroring
 * the auth gate: with billing off, everyone is on the unlimited `local` plan and
 * the app behaves exactly as it did pre-billing (zero solo-dev impact).
 */

let _stripe: Stripe | null = null;

export function billingEnabled(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY);
}

export function getStripe(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) {
    throw new Error(
      "STRIPE_SECRET_KEY is not set — billing is disabled. Add it to .env to enable Stripe.",
    );
  }
  // apiVersion intentionally omitted: stripe-node pins its own tested version,
  // and passing a literal risks a type mismatch on SDK upgrades.
  if (!_stripe) _stripe = new Stripe(key);
  return _stripe;
}

/** Public site URL for Stripe redirect (checkout success/cancel, portal return). */
export function siteUrl(): string {
  return (
    process.env.APP_URL ||
    process.env.NEXTAUTH_URL ||
    "http://localhost:3000"
  ).replace(/\/$/, "");
}
