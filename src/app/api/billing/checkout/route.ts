import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { currentUserId } from "@/lib/auth/current-user";
import { packById } from "@/lib/billing/packs";
import { billingEnabled, getStripe, siteUrl } from "@/lib/billing/stripe";

export const runtime = "nodejs";

const bodySchema = z.object({ pack: z.string() });

/** Start a Stripe Checkout session for a one-time credit pack (roadmap P4,
 * credit model). Returns the hosted checkout URL; the webhook grants the
 * credits once payment completes. */
export async function POST(req: Request) {
  if (!billingEnabled()) {
    return NextResponse.json({ error: "Billing is not enabled." }, { status: 404 });
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  const pack = parsed.success ? packById(parsed.data.pack) : undefined;
  if (!pack) {
    return NextResponse.json({ error: "Unknown credit pack." }, { status: 400 });
  }
  if (!pack.priceId) {
    return NextResponse.json(
      { error: `Pack "${pack.id}" is not purchasable (missing STRIPE_PRICE_PACK_*).` },
      { status: 400 },
    );
  }

  try {
    const userId = await currentUserId();
    const stripe = getStripe();

    // Email is best-effort (helps Stripe dedupe customers across purchases).
    const [u] = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      line_items: [{ price: pack.priceId, quantity: 1 }],
      success_url: `${siteUrl()}/billing?checkout=success`,
      cancel_url: `${siteUrl()}/billing?checkout=cancelled`,
      client_reference_id: userId,
      ...(u?.email ? { customer_email: u.email } : {}),
      // The webhook grants credits from this server-set metadata (recorded at
      // purchase time, so later pack-catalog changes can't reprice old buys).
      metadata: { userId, packId: pack.id, credits: String(pack.credits) },
    });

    return NextResponse.json({ url: session.url });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Checkout failed";
    const status = /unauthorized/i.test(msg) ? 401 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
