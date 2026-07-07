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

/* ---- Per-user settings (roadmap P1) ------------------------------------ */

import { currentUserId, LOCAL_USER_ID } from "../auth/current-user";

const userKey = (key: string, uid: string) => `${key}:${uid}`;

/**
 * Per-user setting read with legacy fallback: pre-multi-tenant global keys
 * (e.g. the local user's existing Gmail token) belong to the bootstrap local
 * user, so it never has to re-authenticate after the namespacing change.
 */
export async function getUserSetting(key: string): Promise<string | null> {
  const uid = await currentUserId();
  const namespaced = await getSetting(userKey(key, uid));
  if (namespaced != null) return namespaced;
  return uid === LOCAL_USER_ID ? getSetting(key) : null;
}

export async function setUserSetting(key: string, value: string): Promise<void> {
  const uid = await currentUserId();
  await setSetting(userKey(key, uid), value);
}

export async function deleteUserSetting(key: string): Promise<void> {
  const uid = await currentUserId();
  await deleteSetting(userKey(key, uid));
  // Clear the legacy global key too for the local user, or the fallback
  // would resurrect a deleted value.
  if (uid === LOCAL_USER_ID) await deleteSetting(key);
}
