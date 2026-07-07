import { and, eq } from "drizzle-orm";
import { db } from "../db";
import { applications } from "../db/schema";
import { currentUserId } from "../auth/current-user";
import { getUserSetting, SETTING_KEYS } from "../db/settings";
import { transitionStatus } from "./status";

export const DEFAULT_GHOST_THRESHOLD_DAYS = 21;

/** Configurable via settings key `ghosted_threshold_days`; defaults to 21. */
export async function getGhostThresholdDays(): Promise<number> {
  const raw = await getUserSetting(SETTING_KEYS.ghostedThresholdDays);
  const n = raw ? parseInt(raw, 10) : NaN;
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_GHOST_THRESHOLD_DAYS;
}

/**
 * Lazy ghost sweep — this local app has no cron, so callers run it on natural
 * entry points (board load). Applications sitting in "applied" with no
 * response for the threshold number of days are auto-transitioned to
 * "ghosted" with a `source: "system"` status event, so the timeline shows the
 * transition was automatic. A later Gmail-driven (or manual) transition can
 * always move the application back out of "ghosted".
 *
 * Only the "applied" status is swept: silence after an interview stage means
 * something different and stays a human call.
 */
export async function sweepGhosted(): Promise<number> {
  const days = await getGhostThresholdDays();
  const cutoff = Date.now() - days * 86_400_000;

  const uid = await currentUserId();
  const rows = await db
    .select()
    .from(applications)
    .where(and(eq(applications.status, "applied"), eq(applications.userId, uid)));

  let flipped = 0;
  for (const app of rows) {
    const appliedAt = app.appliedAt ? new Date(app.appliedAt).getTime() : null;
    if (appliedAt == null || appliedAt > cutoff) continue;
    await transitionStatus({
      applicationId: app.id,
      toStatus: "ghosted",
      source: "system",
      note: `Auto-marked ghosted: no response ${days}+ days after applying.`,
    });
    flipped++;
  }
  return flipped;
}
