import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { billingEnabled, getStripe } from "@/lib/billing/stripe";
import { DEFAULT_PLAN, planForPriceId } from "@/lib/billing/plans";
import {
  getByCustomerId,
  upsertSubscription,
} from "@/lib/billing/subscription";

export const runtime = "nodejs";
// Stripe needs the raw, unparsed body to verify the signature.
export const dynamic = "force-dynamic";

/**
 * Stripe webhook (roadmap P4). Verifies the signature against
 * STRIPE_WEBHOOK_SECRET, then mirrors subscription lifecycle events into our
 * `subscriptions` table. Signature verification is mandatory — an unverified
 * body is rejected 400 (never trusted to change entitlements).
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
    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object as Stripe.Checkout.Session;
        const subId =
          typeof session.subscription === "string"
            ? session.subscription
            : session.subscription?.id;
        const userId =
          session.client_reference_id ?? session.metadata?.userId ?? null;
        if (subId) {
          const sub = await stripe.subscriptions.retrieve(subId);
          await mirror(sub, userId);
        }
        break;
      }
      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted": {
        const sub = event.data.object as Stripe.Subscription;
        await mirror(sub, sub.metadata?.userId ?? null);
        break;
      }
      default:
        // Unhandled event types are acknowledged (200) so Stripe stops retrying.
        break;
    }
  } catch (e) {
    // Log + 500 so Stripe retries transient failures (our upsert is idempotent).
    console.error("[stripe webhook] handler error:", e);
    return NextResponse.json({ error: "Handler error" }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}

/** Mirror a Stripe subscription into our table. Resolves the user id from the
 * subscription metadata, else the customer→user mapping we already stored. */
async function mirror(
  sub: Stripe.Subscription,
  userIdHint: string | null,
): Promise<void> {
  const customerId =
    typeof sub.customer === "string" ? sub.customer : sub.customer.id;

  let userId = userIdHint;
  if (!userId) {
    const existing = await getByCustomerId(customerId);
    userId = existing?.userId ?? null;
  }
  if (!userId) {
    console.warn(
      `[stripe webhook] no user for subscription ${sub.id} / customer ${customerId} — ignoring`,
    );
    return;
  }

  // `plan` mirrors the actual subscribed price; ENTITLEMENT is gated separately
  // by `status` in getUserPlanId (active/trialing). So a user who schedules a
  // cancellation (status stays "active", cancel_at_period_end=true) keeps Pro
  // until the period actually ends and Stripe sends the "canceled" event.
  const priceId = sub.items.data[0]?.price?.id ?? null;
  const plan = planForPriceId(priceId) ?? DEFAULT_PLAN;

  await upsertSubscription({
    userId,
    stripeCustomerId: customerId,
    stripeSubscriptionId: sub.id,
    plan,
    status: sub.status,
    currentPeriodEnd: periodEnd(sub),
  });
}

/** current_period_end has moved between the subscription top level and per-item
 * across recent API versions — read whichever is present, defensively. */
function periodEnd(sub: Stripe.Subscription): Date | null {
  const top = (sub as unknown as { current_period_end?: number })
    .current_period_end;
  const item = (
    sub.items.data[0] as unknown as { current_period_end?: number } | undefined
  )?.current_period_end;
  const secs = top ?? item;
  return typeof secs === "number" ? new Date(secs * 1000) : null;
}
