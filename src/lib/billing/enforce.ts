import {
  MONTHLY_TOKEN_CEILING,
  QuotaExceededError,
  getPeriodUsage,
  isOverQuota,
  isOverTokenCeiling,
  quotaLimits,
  quotasDisabled,
  type QuotaLimits,
} from "../queue/quota";
import { planLimits } from "./plans";
import { billingEnabled } from "./stripe";
import { getUserPlanId } from "./subscription";

/**
 * Billing enforcement (roadmap P4 items 2 + 3). Combines two independent gates:
 *
 *  1. Plan-based quota — the monthly run/cost limit of the user's plan (when
 *     billing is on) or the env limits (when off, preserving P3 behavior).
 *  2. Hard token ceiling — an absolute per-user monthly token cap applied
 *     REGARDLESS of plan, so even an unlimited/paid plan can't run away.
 *
 * This is the single entry point `enqueueTailor` calls before creating a job.
 */

/** The monthly run/cost limits that actually apply to this user right now. */
export async function resolveLimits(userId: string): Promise<QuotaLimits> {
  if (!billingEnabled()) return quotaLimits(); // env limits (default unlimited)
  return planLimits(await getUserPlanId(userId));
}

/** Throw QuotaExceededError if a new run would breach plan quota or the ceiling. */
export async function assertCanEnqueue(userId: string): Promise<void> {
  const limits = await resolveLimits(userId);
  const ceiling = MONTHLY_TOKEN_CEILING;

  // Nothing configured on either axis → skip the usage query entirely.
  if (quotasDisabled(limits) && ceiling <= 0) return;

  const usage = await getPeriodUsage(userId);

  if (!quotasDisabled(limits)) {
    const q = isOverQuota(usage, limits);
    if (q.over) throw new QuotaExceededError(q.reason ?? "plan limit reached");
  }

  const c = isOverTokenCeiling(usage, ceiling);
  if (c.over) throw new QuotaExceededError(c.reason ?? "token ceiling reached");
}
