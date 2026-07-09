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
/** Credits a single tailor run costs under FLAT pricing (the default). */
export const CREDITS_PER_RUN = num(process.env.CREDITS_PER_RUN, 1);
/**
 * Variable pay-per-use pricing (hardening §3): when CREDIT_UNIT_USD > 0, a
 * run settles at ceil(actualModelCostUsd / CREDIT_UNIT_USD) credits instead of
 * the flat CREDITS_PER_RUN. 0 (default) = flat pricing, behavior unchanged.
 */
export const CREDIT_UNIT_USD = num(process.env.CREDIT_UNIT_USD, 0);
/**
 * Credits RESERVED per run — the max estimate a hold places up front. Under
 * flat pricing this equals CREDITS_PER_RUN; under variable pricing set it to
 * a safe ceiling (settle charges the real cost and the difference is released
 * with the hold). Settle never charges more than what was reserved.
 */
export const CREDITS_MAX_PER_RUN = num(
  process.env.CREDITS_MAX_PER_RUN,
  CREDITS_PER_RUN,
);

/** Pure: credits a finished run costs, given its actual model spend
 * (unit parameterized for unit tests; callers use the env default). */
export function creditsForRun(
  actualCostUsd: number,
  unitUsd: number = CREDIT_UNIT_USD,
): number {
  if (unitUsd <= 0) return CREDITS_PER_RUN; // flat pricing
  return Math.max(1, Math.ceil(actualCostUsd / unitUsd));
}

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

/** Executor = the shared db or a transaction handle (same query surface). */
type Executor = Pick<typeof db, "select">;

async function sumLedger(userId: string, ex: Executor = db): Promise<number> {
  const [row] = await ex
    .select({ s: sql<number>`coalesce(sum(${creditLedger.credits}), 0)::int` })
    .from(creditLedger)
    .where(eq(creditLedger.userId, userId));
  return row?.s ?? 0;
}

async function sumHolds(userId: string, ex: Executor = db): Promise<number> {
  const [row] = await ex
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
 * Reserve `cost` credits for a job (default: the per-run max estimate).
 * ATOMIC per user (hardening §3): the whole place-hold-then-check runs in a
 * transaction holding a per-user advisory lock, so two concurrent enqueues
 * serialize and can't both pass the balance check. The lock is transaction-
 * scoped (auto-released at commit/rollback); an insufficient balance throws,
 * which rolls the hold back with the transaction. Idempotent per jobId.
 * No-op when billing is disabled.
 */
export async function reserve(
  userId: string,
  jobId: string,
  cost: number = CREDITS_MAX_PER_RUN,
): Promise<void> {
  if (!creditsEnabled() || cost <= 0) return;
  await ensureSignupGrant(userId);

  await db.transaction(async (tx) => {
    // Per-user serialization across instances/workers. hashtext → int4,
    // implicitly widened to the bigint advisory-lock keyspace.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${userId}))`);

    await tx
      .insert(creditHolds)
      .values({ jobId, userId, credits: cost })
      .onConflictDoNothing({ target: creditHolds.jobId });

    const [settled, held] = await Promise.all([
      sumLedger(userId, tx),
      sumHolds(userId, tx),
    ]);
    const available = availableFrom(settled, held);
    if (available < 0) {
      // Throwing rolls the transaction (and this hold) back atomically.
      // Report the balance the user actually had before this run's hold.
      throw new InsufficientCreditsError(settled - (held - cost), cost);
    }
  });
}

/**
 * Settle a completed run: convert the hold into a permanent debit, atomically.
 * Under variable pricing `cost` is the run's REAL credit cost — the hold is
 * deleted in the same transaction, so any reserved-but-unspent difference is
 * released implicitly. The charge is CAPPED at the reserved amount: the 402
 * gate was based on the reservation, so a user is never debited past what the
 * hold guaranteed (an over-estimate is the operator's pricing knob, not the
 * user's problem). Idempotent — the debit is unique per jobId, so a pg-boss
 * retry that reaches completion twice cannot double-charge. No-op when
 * billing is disabled.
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
    const charge = Math.min(Math.abs(cost), hold.credits);
    if (charge < Math.abs(cost)) {
      console.warn(
        `[credits] ${jobId}: actual cost ${Math.abs(cost)} exceeds reserved ${hold.credits} — charging the reserved cap (raise CREDITS_MAX_PER_RUN)`,
      );
    }
    await tx
      .insert(creditLedger)
      .values({
        id: newId("cdebit"),
        userId: hold.userId,
        kind: "debit",
        credits: -charge,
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

/** True when the user can afford a run right now (for UI/preflight). Checks
 * against the RESERVATION amount — that's what enqueue will actually hold. */
export async function canAfford(
  userId: string,
  cost: number = CREDITS_MAX_PER_RUN,
): Promise<boolean> {
  if (!creditsEnabled()) return true;
  const { available } = await getBalance(userId);
  return hasEnough(available, cost);
}
