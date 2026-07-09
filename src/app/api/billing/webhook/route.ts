import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { billingEnabled, getStripe } from "@/lib/billing/stripe";
import { grantPurchase } from "@/lib/billing/credits";
import { packById } from "@/lib/billing/packs";

export const runtime = "nodejs";
// Stripe needs the raw, unparsed body to verify the signature.
export const dynamic = "force-dynamic";

/**
 * Stripe webhook (roadmap P4, credit model). Verifies the signature against
 * STRIPE_WEBHOOK_SECRET, then grants prepaid credits for completed one-time
 * checkout sessions. Signature verification is mandatory — an unverified body
 * is rejected 400 (never trusted to grant credits). The grant is idempotent
 * per Checkout session, so Stripe's redeliveries can't double-credit.
 */
export async function POST(req: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!billingEnabled() || !secret) {
    return NextResponse.json(
      { error: "Billing/webhook not configured." },
      { status: 404 },
    );
  }

  const sig = req.headers.get("stripe-signature");
  if (!sig) {
    return NextResponse.json({ error: "Missing signature." }, { status: 400 });
  }

  const raw = await req.text();
  const stripe = getStripe();
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(raw, sig, secret);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Invalid signature";
    return NextResponse.json({ error: `Webhook verify failed: ${msg}` }, { status: 400 });
  }

  try {
    if (event.type === "checkout.session.completed") {
      const session = event.data.object as Stripe.Checkout.Session;
      await grantFromSession(session);
    }
    // All other event types are acknowledged (200) so Stripe stops retrying.
  } catch (e) {
    // Log + 500 so Stripe retries transient failures (the grant is idempotent).
    console.error("[stripe webhook] handler error:", e);
    return NextResponse.json({ error: "Handler error" }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}

/** Grant the purchased credits for a paid checkout session. The credit amount
 * comes from the session metadata WE set server-side at checkout creation
 * (signature-verified round trip), falling back to the pack catalog. */
async function grantFromSession(
  session: Stripe.Checkout.Session,
): Promise<void> {
  if (session.payment_status !== "paid") return; // async payment still pending

  const userId =
    session.client_reference_id ?? session.metadata?.userId ?? null;
  if (!userId) {
    console.warn(
      `[stripe webhook] session ${session.id} has no user reference — ignoring`,
    );
    return;
  }

  const fromMeta = Number(session.metadata?.credits);
  const credits =
    Number.isFinite(fromMeta) && fromMeta > 0
      ? Math.floor(fromMeta)
      : packById(session.metadata?.packId)?.credits ?? 0;
  if (credits <= 0) {
    console.warn(
      `[stripe webhook] session ${session.id} resolves to 0 credits — ignoring`,
    );
    return;
  }

  await grantPurchase(userId, session.id, credits);
  console.log(
    `[stripe webhook] granted ${credits} credits to ${userId} (session ${session.id})`,
  );
}
