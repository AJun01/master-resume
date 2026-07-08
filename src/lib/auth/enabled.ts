/**
 * Auth gate switch (roadmap Phase 2).
 *
 * Auth is ON only when AUTH_SECRET is configured and not explicitly disabled.
 * When OFF (the local single-user setup), middleware passes all traffic and
 * `currentUserId()` returns LOCAL_USER_ID — the app behaves exactly as it did
 * pre-auth. Edge-safe: reads env only, no node/db imports.
 */
export function authEnabled(): boolean {
  return Boolean(process.env.AUTH_SECRET) && process.env.AUTH_DISABLED !== "1";
}
