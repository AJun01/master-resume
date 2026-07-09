import { eq } from "drizzle-orm";
import { db } from "../db";
import { subscriptions, type SubscriptionRow } from "../db/schema";
import { DEFAULT_PLAN, isPlanId, type PlanId } from "./plans";
import { billingEnabled } from "./stripe";

/**
 * Subscription state resolution (roadmap P4). Reads the Stripe mirror written by
 * the webhook. When billing is disabled (no STRIPE_SECRET_KEY) every user is on
 * the unlimited `local` plan — the pre-billing behavior.
 */

/** Stripe statuses that grant the paid plan's entitlements. */
const ENTITLED = new Set(["active", "trialing"]);

export async function getSubscription(
  userId: string,
): Promise<SubscriptionRow | null> {
  const [row] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.userId, userId))
    .limit(1);
  return row ?? null;
}

/** The user's effective plan id (billing off → `local`; no/expired sub → free). */
export async function getUserPlanId(userId: string): Promise<PlanId> {
  if (!billingEnabled()) return "local";
  const row = await getSubscription(userId);
  if (row && ENTITLED.has(row.status) && isPlanId(row.plan)) {
    return row.plan;
  }
  return DEFAULT_PLAN;
}

export async function getByCustomerId(
  customerId: string,
): Promise<SubscriptionRow | null> {
  const [row] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.stripeCustomerId, customerId))
    .limit(1);
  return row ?? null;
}

export interface UpsertSubscription {
  userId: string;
  stripeCustomerId?: string | null;
  stripeSubscriptionId?: string | null;
  plan?: PlanId;
  status?: string;
  currentPeriodEnd?: Date | null;
}

/** Upsert the subscription mirror (called from the Stripe webhook). */
export async function upsertSubscription(u: UpsertSubscription): Promise<void> {
  const set = {
    stripeCustomerId: u.stripeCustomerId ?? null,
    stripeSubscriptionId: u.stripeSubscriptionId ?? null,
    plan: u.plan ?? DEFAULT_PLAN,
    status: u.status ?? "none",
    currentPeriodEnd: u.currentPeriodEnd ?? null,
    updatedAt: new Date(),
  };
  await db
    .insert(subscriptions)
    .values({ userId: u.userId, ...set })
    .onConflictDoUpdate({ target: subscriptions.userId, set });
}
