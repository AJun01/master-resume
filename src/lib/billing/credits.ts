import { eq, sql } from "drizzle-orm";
import { db } from "../db";
import { creditHolds, creditLedger } from "../db/schema";
import { newId } from "../util/id";
import { billingEnabled } from "./stripe";

/**
 * Prepaid credit wallet (roadmap P4, credit model).
 *
 * Balance model:
 *   settled  = SUM(credit_ledger.credits)     (grants + purchases − debits)
 *   held     = SUM(credit_holds.credits)       (active reservations)
 *   available = settled − held
 *
 * Lifecycle of one run (idempotent end-to-end, keyed by jobId):
 *   enqueue     → reserve(jobId, cost)   places a hold (fails if broke → 402)
 *   completed   → settle(jobId, cost)    hold → debit (unique per jobId)
 *   failed/etc. → release(jobId)          drop the hold, no charge
 *
 * Credits are only enforced when billing is enabled (Stripe key set). With
 * billing off (solo dev) every credit op is a no-op → unlimited, unchanged.
 */

const num = (v: string | undefined, d: number) => {
  const n = v ? Number(v) : NaN;
  return Number.isFinite(n) ? n : d;
};

/** Free credits granted once on a user's first credit interaction. */
export const SIGNUP_FREE_CREDITS = num(process.env.SIGNUP_FREE_CREDITS, 10);
/** Credits a single tailor run costs. */
export const CREDITS_PER_RUN = num(process.env.CREDITS_PER_RUN, 1);

export function creditsEnabled(): boolean {
  return billingEnabled();
}

export class InsufficientCreditsError extends Error {
  constructor(available: number, cost: number) {
    super(
      `Insufficient credits: this run costs ${cost} but you have ${available}. Top up on the Billing page.`,
    );
    this.name = "InsufficientCreditsError";
  }
}

/** Pure: available balance from its two components (unit-tested). */
export function availableFrom(settled: number, held: number): number {
  return settled - held;
}

/** Pure: can a run of `cost` proceed given `available`? (unit-tested) */
export function hasEnough(available: number, cost: number): boolean {
  return cost <= 0 || available >= cost;
}

async function sumLedger(userId: string): Promise<number> {
  const [row] = await db
    .select({ s: sql<number>`coalesce(sum(${creditLedger.credits}), 0)::int` })
    .from(creditLedger)
    .where(eq(creditLedger.userId, userId));
  return row?.s ?? 0;
}

async function sumHolds(userId: string): Promise<number> {
  const [row] = await db
    .select({ s: sql<number>`coalesce(sum(${creditHolds.credits}), 0)::int` })
    .from(creditHolds)
    .where(eq(creditHolds.userId, userId));
  return row?.s ?? 0;
}

/**
 * Grant the one-time signup credits, idempotently: the row's PK is derived
 * from the userId, so a concurrent/second call conflicts and no-ops.
 */
export async function ensureSignupGrant(userId: string): Promise<void> {
  if (!creditsEnabled() || SIGNUP_FREE_CREDITS <= 0) return;
  await db
    .insert(creditLedger)
    .values({
      id: `signupgrant_${userId}`,
      userId,
      kind: "signup_grant",
      credits: SIGNUP_FREE_CREDITS,
      note: "Welcome credits",
    })
    .onConflictDoNothing({ target: creditLedger.id });
}

export interface BalanceSummary {
  available: number;
  settled: number;
  held: number;
}

export async function getBalance(userId: string): Promise<BalanceSummary> {
  await ensureSignupGrant(userId);
  const [settled, held] = await Promise.all([
    sumLedger(userId),
    sumHolds(userId),
  ]);
  return { available: availableFrom(settled, held), settled, held };
}

/**
 * Reserve `cost` credits for a job. Optimistic: place the hold (idempotent per
 * jobId), then verify the balance didn't go negative; if it did, roll the hold
 * back and refuse. No-op when billing is disabled.
 */
export async function reserve(
  userId: string,
  jobId: string,
  cost: number = CREDITS_PER_RUN,
): Promise<void> {
  if (!creditsEnabled() || cost <= 0) return;
  await ensureSignupGrant(userId);

  await db
    .insert(creditHolds)
    .values({ jobId, userId, credits: cost })
    .onConflictDoNothing({ target: creditHolds.jobId });

  const [settled, held] = await Promise.all([
    sumLedger(userId),
    sumHolds(userId),
  ]);
  const available = availableFrom(settled, held);
  if (available < 0) {
    await db.delete(creditHolds).where(eq(creditHolds.jobId, jobId));
    // Report the balance the user actually had before this run's hold.
    throw new InsufficientCreditsError(settled - (held - cost), cost);
  }
}

/**
 * Settle a completed run: convert the hold into a permanent debit, atomically.
 * Idempotent — the debit is unique per jobId, so a pg-boss retry that reaches
 * completion twice cannot double-charge. No-op when billing is disabled.
 */
export async function settle(
  jobId: string,
  cost: number = CREDITS_PER_RUN,
): Promise<void> {
  if (!creditsEnabled() || cost <= 0) return;
  await db.transaction(async (tx) => {
    const [hold] = await tx
      .select()
      .from(creditHolds)
      .where(eq(creditHolds.jobId, jobId))
      .limit(1);
    // Charge against the userId that reserved (fallback: skip if no hold and no
    // way to attribute — but debit uniqueness still guards against dupes).
    await tx.delete(creditHolds).where(eq(creditHolds.jobId, jobId));
    if (!hold) return; // already settled/released — nothing to charge
    await tx
      .insert(creditLedger)
      .values({
        id: newId("cdebit"),
        userId: hold.userId,
        kind: "debit",
        credits: -Math.abs(cost),
        jobId,
        note: "Tailor run",
      })
      .onConflictDoNothing({ target: creditLedger.jobId });
  });
}

/** Release a reservation without charging (run failed/cancelled/dead-lettered). */
export async function release(jobId: string): Promise<void> {
  if (!creditsEnabled()) return;
  await db.delete(creditHolds).where(eq(creditHolds.jobId, jobId));
}

/**
 * Grant purchased credits, idempotent per Stripe Checkout session (a
 * re-delivered webhook can't double-grant).
 */
export async function grantPurchase(
  userId: string,
  stripeSessionId: string,
  credits: number,
): Promise<void> {
  if (credits <= 0) return;
  await db
    .insert(creditLedger)
    .values({
      id: newId("cbuy"),
      userId,
      kind: "purchase",
      credits,
      stripeSessionId,
      note: "Credit top-up",
    })
    .onConflictDoNothing({ target: creditLedger.stripeSessionId });
}

/** Recent ledger entries for the billing page. */
export async function listLedger(userId: string, limit = 20) {
  return db
    .select()
    .from(creditLedger)
    .where(eq(creditLedger.userId, userId))
    .orderBy(sql`${creditLedger.createdAt} desc`)
    .limit(limit);
}

/** True when the user can afford a run right now (for UI/preflight). */
export async function canAfford(
  userId: string,
  cost: number = CREDITS_PER_RUN,
): Promise<boolean> {
  if (!creditsEnabled()) return true;
  const { available } = await getBalance(userId);
  return hasEnough(available, cost);
}
