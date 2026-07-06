/**
 * Multi-tenant groundwork (roadmap Phase 1).
 *
 * Until Auth.js ships (Phase 2), the app runs as a single bootstrap user.
 * EVERY new code path that needs an owner must call `currentUserId()` instead
 * of hardcoding — when sessions arrive, this is the single seam that changes
 * (read the user from the session instead of returning the local constant).
 */
export const LOCAL_USER_ID = "user_local";

export async function currentUserId(): Promise<string> {
  // Phase 2: derive from the Auth.js session; throw if unauthenticated.
  return LOCAL_USER_ID;
}
