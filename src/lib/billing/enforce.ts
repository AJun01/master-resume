import {
  MONTHLY_TOKEN_CEILING,
  QuotaExceededError,
  getPeriodUsage,
  isOverQuota,
  isOverTokenCeiling,
  quotaLimits,
  quotasDisabled,
} from "../queue/quota";
import { reserve } from "./credits";

/**
 * Enqueue gate (roadmap P4, credit model). Three independent guards, cheapest
 * first, all default-off in solo dev:
 *
 *  1. Prepaid credits — reserve `cost` credits for this job (fails → 402 when
 *     the wallet is empty). No-op when billing is disabled.
 *  2. Optional env monthly run/cost cap (P3 `USER_MONTHLY_*`) — an extra
 *     operator backstop, off by default.
 *  3. Hard token ceiling (`USER_MONTHLY_TOKEN_CEILING`) — a plan-independent
 *     abuse cap that applies even with unlimited credits.
 *
 * Credits are reserved LAST so we don't hold credits when a cheaper guard would
 * reject anyway. The caller releases the reservation if the enqueue then fails.
 */
export async function assertCanEnqueue(
  userId: string,
  jobId: string,
  cost?: number,
): Promise<void> {
  // Guards 2 + 3 share one usage query.
  const limits = quotaLimits();
  const ceiling = MONTHLY_TOKEN_CEILING;
  if (!quotasDisabled(limits) || ceiling > 0) {
    const usage = await getPeriodUsage(userId);
    if (!quotasDisabled(limits)) {
      const q = isOverQuota(usage, limits);
      if (q.over) throw new QuotaExceededError(q.reason ?? "monthly cap reached");
    }
    const c = isOverTokenCeiling(usage, ceiling);
    if (c.over) throw new QuotaExceededError(c.reason ?? "token ceiling reached");
  }

  // Prepaid credits (no-op when billing disabled).
  await reserve(userId, jobId, cost);
}
