/**
 * Multi-tenant seam (roadmap Phase 2 — Auth.js shipped).
 *
 * Auth disabled (no AUTH_SECRET): the app runs as the single bootstrap user,
 * exactly as before. Auth enabled: the id comes from the Auth.js JWT session
 * (our users.id, attached by the jwt/session callbacks in ./index.ts).
 */
import { authEnabled } from "./enabled";
import { auth } from "./index";

export const LOCAL_USER_ID = "user_local";

export async function currentUserId(): Promise<string> {
  if (!authEnabled()) return LOCAL_USER_ID;
  const session = await auth();
  const id = session?.user?.id;
  if (!id) throw new Error("Unauthorized");
  return id;
}
