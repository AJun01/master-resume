import { NextResponse } from "next/server";
import { currentUserId } from "@/lib/auth/current-user";
import { billingEnabled, getStripe, siteUrl } from "@/lib/billing/stripe";
import { getSubscription } from "@/lib/billing/subscription";

export const runtime = "nodejs";

/** Open the Stripe customer billing portal (manage/cancel) — roadmap P4. */
export async function POST() {
  if (!billingEnabled()) {
    return NextResponse.json({ error: "Billing is not enabled." }, { status: 404 });
  }
  try {
    const userId = await currentUserId();
    const sub = await getSubscription(userId);
    if (!sub?.stripeCustomerId) {
      return NextResponse.json(
        { error: "No billing account yet — subscribe first." },
        { status: 400 },
      );
    }
    const session = await getStripe().billingPortal.sessions.create({
      customer: sub.stripeCustomerId,
      return_url: `${siteUrl()}/billing`,
    });
    return NextResponse.json({ url: session.url });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Portal failed";
    const status = /unauthorized/i.test(msg) ? 401 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
