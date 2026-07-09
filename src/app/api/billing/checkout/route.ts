import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { currentUserId } from "@/lib/auth/current-user";
import { PLANS, isPlanId } from "@/lib/billing/plans";
import { billingEnabled, getStripe, siteUrl } from "@/lib/billing/stripe";
import { getSubscription } from "@/lib/billing/subscription";

export const runtime = "nodejs";

const bodySchema = z.object({ plan: z.string() });

/** Start a Stripe Checkout session for a plan (roadmap P4). Returns the hosted
 * checkout URL; the webhook records the subscription once payment completes. */
export async function POST(req: Request) {
  if (!billingEnabled()) {
    return NextResponse.json({ error: "Billing is not enabled." }, { status: 404 });
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success || !isPlanId(parsed.data.plan)) {
    return NextResponse.json({ error: "Unknown plan." }, { status: 400 });
  }
  const plan = PLANS[parsed.data.plan];
  if (!plan.purchasable || !plan.priceId) {
    return NextResponse.json(
      { error: `Plan "${plan.id}" is not purchasable (missing STRIPE_PRICE_*).` },
      { status: 400 },
    );
  }

  try {
    const userId = await currentUserId();
    const stripe = getStripe();

    // Reuse the user's Stripe customer if we've seen one; otherwise let Checkout
    // create it. Email is best-effort (helps Stripe dedupe customers).
    const existing = await getSubscription(userId);
    const [u] = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      line_items: [{ price: plan.priceId, quantity: 1 }],
      success_url: `${siteUrl()}/billing?checkout=success`,
      cancel_url: `${siteUrl()}/billing?checkout=cancelled`,
      client_reference_id: userId,
      ...(existing?.stripeCustomerId
        ? { customer: existing.stripeCustomerId }
        : u?.email
          ? { customer_email: u.email }
          : {}),
      // Carry our user id on the subscription so every later webhook can map
      // customer → user without a lookup.
      subscription_data: { metadata: { userId } },
      metadata: { userId, plan: plan.id },
    });

    return NextResponse.json({ url: session.url });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Checkout failed";
    const status = /unauthorized/i.test(msg) ? 401 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
