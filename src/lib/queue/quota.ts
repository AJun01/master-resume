import { and, eq, gte, sql } from "drizzle-orm";
import { db } from "../db";
import { usageLedger } from "../db/schema";
import { newId } from "../util/id";

/**
 * Per-user usage quotas + the cost ledger (roadmap P3 item 5).
 *
 * The ledger is append-only (one row per completed run). Quotas sum it over the
 * current calendar month and gate `enqueueTailor`. Both limits default to 0 =
 * UNLIMITED, so solo local dev is unaffected until you opt in via env — matching
 * the project's "zero impact on the single-user setup" convention.
 */

const num = (v: string | undefined, d: number) => {
  const n = v ? Number(v) : NaN;
  return Number.isFinite(n) ? n : d;
};

/** Max completed tailor runs per user per month (0 = unlimited). */
export const MONTHLY_RUN_LIMIT = num(process.env.USER_MONTHLY_RUN_LIMIT, 0);
/** Max estimated model spend per user per month, USD (0 = unlimited). */
export const MONTHLY_COST_LIMIT_USD = num(
  process.env.USER_MONTHLY_COST_LIMIT_USD,
  0,
);
/**
 * HARD per-user monthly token ceiling (roadmap P4 item 3) — input+output tokens.
 * Independent of plan: it caps even a paid/unlimited plan so a runaway loop
 * can't rack up unbounded cost. 0 = disabled.
 */
export const MONTHLY_TOKEN_CEILING = num(
  process.env.USER_MONTHLY_TOKEN_CEILING,
  0,
);

export interface QuotaLimits {
  /** 0 = unlimited */
  runs: number;
  /** 0 = unlimited */
  costUsd: number;
}

export interface UsageTotals {
  runs: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export function quotaLimits(): QuotaLimits {
  return { runs: MONTHLY_RUN_LIMIT, costUsd: MONTHLY_COST_LIMIT_USD };
}

/** True when no limit is configured (unlimited / solo-dev default). */
export function quotasDisabled(l: QuotaLimits = quotaLimits()): boolean {
  return l.runs <= 0 && l.costUsd <= 0;
}

/** Start of the current calendar month in UTC — the quota accounting window. */
export function periodStart(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** Pure quota decision (unit-tested): does this usage breach these limits? */
export function isOverQuota(
  usage: UsageTotals,
  limits: QuotaLimits,
): { over: boolean; reason?: string } {
  if (limits.runs > 0 && usage.runs >= limits.runs) {
    return {
      over: true,
      reason: `monthly run limit reached (${usage.runs}/${limits.runs} runs)`,
    };
  }
  if (limits.costUsd > 0 && usage.costUsd >= limits.costUsd) {
    return {
      over: true,
      reason: `monthly cost limit reached ($${usage.costUsd.toFixed(2)}/$${limits.costUsd.toFixed(2)})`,
    };
  }
  return { over: false };
}

/** Pure hard-ceiling decision (unit-tested): input+output tokens vs the cap. */
export function isOverTokenCeiling(
  usage: UsageTotals,
  ceiling: number,
): { over: boolean; reason?: string } {
  if (ceiling <= 0) return { over: false };
  const tokens = usage.inputTokens + usage.outputTokens;
  if (tokens >= ceiling) {
    return {
      over: true,
      reason: `monthly token ceiling reached (${tokens.toLocaleString()}/${ceiling.toLocaleString()} tokens)`,
    };
  }
  return { over: false };
}

export class QuotaExceededError extends Error {
  constructor(reason: string) {
    super(
      `Monthly usage quota exceeded: ${reason}. Raise the limit (USER_MONTHLY_* env) or wait for the next month.`,
    );
    this.name = "QuotaExceededError";
  }
}

/** Aggregate a user's usage since `since` (default: start of this month). */
export async function getPeriodUsage(
  userId: string,
  since: Date = periodStart(),
): Promise<UsageTotals> {
  const [row] = await db
    .select({
      runs: sql<number>`count(*)::int`,
      inputTokens: sql<number>`coalesce(sum(${usageLedger.inputTokens}), 0)::int`,
      outputTokens: sql<number>`coalesce(sum(${usageLedger.outputTokens}), 0)::int`,
      costUsd: sql<number>`coalesce(sum(${usageLedger.costUsd}), 0)::float8`,
    })
    .from(usageLedger)
    .where(and(eq(usageLedger.userId, userId), gte(usageLedger.createdAt, since)));
  return {
    runs: row?.runs ?? 0,
    inputTokens: row?.inputTokens ?? 0,
    outputTokens: row?.outputTokens ?? 0,
    costUsd: row?.costUsd ?? 0,
  };
}

export interface RecordUsageInput {
  userId: string;
  jobId?: string;
  applicationId?: string;
  resumeVersionId?: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  attempts?: number;
  model?: string;
}

/** Append one run's token spend to the ledger (called after a run completes).
 * Idempotent per jobId (hardening §2): a redelivered completion no-ops instead
 * of double-counting usage against quotas/billing. */
export async function recordUsage(u: RecordUsageInput): Promise<void> {
  await db
    .insert(usageLedger)
    .values({
      id: newId("use"),
      userId: u.userId,
      jobId: u.jobId,
      applicationId: u.applicationId,
      resumeVersionId: u.resumeVersionId,
      model: u.model ?? process.env.ANTHROPIC_MODEL ?? "claude-sonnet-4-20250514",
      inputTokens: u.inputTokens,
      outputTokens: u.outputTokens,
      costUsd: u.costUsd,
      attempts: u.attempts,
    })
    .onConflictDoNothing({ target: usageLedger.jobId });
}
