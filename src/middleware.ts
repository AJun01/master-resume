import { NextResponse } from "next/server";
import NextAuth from "next-auth";
import { authConfig } from "@/lib/auth/config";
import { authEnabled } from "@/lib/auth/enabled";

/**
 * Runs on edge, so it only uses the edge-safe config (no db). The gate:
 * - auth disabled (no AUTH_SECRET, or AUTH_DISABLED=1) → pure pass-through,
 *   the app behaves exactly as the pre-auth single-user setup.
 * - auth enabled → every matched request needs a session token
 *   (`authorized` callback in config.ts); otherwise redirect to /signin.
 *
 * NOTE: lives in src/ (not repo root) because Next.js only picks up
 * middleware from the same level as app/ when using a src directory.
 */
const passThrough = () => NextResponse.next();

export default authEnabled() ? NextAuth(authConfig).auth : passThrough;

export const config = {
  // Everything (pages AND api routes) except: Auth.js's own endpoints, the
  // sign-in page, Next internals, favicon, and any path with a file extension.
  matcher: ["/((?!api/auth|signin|_next|favicon\\.ico|.*\\..*).*)"],
};
