import { NextResponse } from "next/server";
import type { NextFetchEvent, NextRequest } from "next/server";
import NextAuth from "next-auth";
import { authConfig } from "@/lib/auth/config";
import { authEnabled } from "@/lib/auth/enabled";
import { clientIp, rateLimitOk } from "@/lib/auth/rate-limit";

/**
 * Runs on edge, so it only uses the edge-safe config (no db). Three layers:
 *
 * 1. RATE LIMIT (always on, even in solo-dev mode): the auth surface
 *    (/api/auth/*, /signin) is capped per IP — brute-forcing invite codes or
 *    hammering the OAuth callback gets a 429.
 * 2. Auth disabled (no AUTH_SECRET, or AUTH_DISABLED=1) → pass-through;
 *    the app behaves exactly like the pre-auth single-user setup.
 * 3. Auth enabled → every other matched request needs a session token
 *    (`authorized` callback in config.ts); otherwise redirect to /signin.
 *
 * NOTE: lives in src/ (not repo root) because Next.js only picks up
 * middleware from the same level as app/ when using a src directory.
 */
const sessionGate = NextAuth(authConfig).auth;

export default async function middleware(
  req: NextRequest,
  event: NextFetchEvent,
) {
  const { pathname } = req.nextUrl;

  // Layer 1: rate-limit the auth surface, then let it through (Auth.js
  // handles these routes itself; the sign-in page must stay reachable).
  // Async since hardening §2: the window may live in a shared Redis store
  // (UPSTASH_REDIS_REST_*) so multiple instances enforce ONE limit.
  if (pathname.startsWith("/api/auth") || pathname === "/signin") {
    if (!(await rateLimitOk(clientIp(req.headers)))) {
      return new NextResponse("Too many requests — try again later.", {
        status: 429,
      });
    }
    return NextResponse.next();
  }

  // Stripe webhook authenticates via its signature (not a session), and is
  // called by Stripe's servers — it must stay public even when auth is on.
  if (pathname === "/api/billing/webhook") return NextResponse.next();

  // Load-balancer probe (roadmap P5): public, information-poor by design.
  if (pathname === "/api/health") return NextResponse.next();

  // Layer 2: solo-dev pass-through.
  if (!authEnabled()) return NextResponse.next();

  // Layer 3: session gate for everything else.
  return (sessionGate as unknown as (r: NextRequest, e: NextFetchEvent) => Response)(
    req,
    event,
  );
}

export const config = {
  // Everything (pages AND api routes) except Next internals, favicon, and
  // any path with a file extension. /api/auth and /signin ARE matched now —
  // they hit the rate-limit layer and bypass the session gate.
  matcher: ["/((?!_next|favicon\\.ico|.*\\..*).*)"],
};
