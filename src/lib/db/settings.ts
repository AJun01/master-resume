import { eq } from "drizzle-orm";
import { db } from "./index";
import { settings } from "./schema";

/** Tiny key/value store for tokens + sync cursors. */
export async function getSetting(key: string): Promise<string | null> {
  const rows = await db
    .select()
    .from(settings)
    .where(eq(settings.key, key))
    .limit(1);
  return rows[0]?.value ?? null;
}

export async function setSetting(key: string, value: string): Promise<void> {
  await db
    .insert(settings)
    .values({ key, value, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: settings.key,
      set: { value, updatedAt: new Date() },
    });
}

export async function deleteSetting(key: string): Promise<void> {
  await db.delete(settings).where(eq(settings.key, key));
}

export const SETTING_KEYS = {
  gmailRefreshToken: "gmail_refresh_token",
  gmailLastHistoryId: "gmail_last_history_id",
  ghostedThresholdDays: "ghosted_threshold_days",
} as const;
