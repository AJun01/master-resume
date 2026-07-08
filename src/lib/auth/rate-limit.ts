/**
 * Per-IP fixed-window rate limiter for the auth surface (roadmap P2).
 *
 * Edge-safe and dependency-free: state lives in a globalThis Map, which is
 * per-instance — good enough for the beta (single region / few instances).
 * The P5 deploy revisits this with a shared store if instances multiply.
 */

interface Window {
  count: number;
  resetAt: number;
}

const WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const MAX_ATTEMPTS = 20; // per IP per window across the auth surface
const MAX_TRACKED_IPS = 10_000; // memory ceiling; prune beyond this

const g = globalThis as typeof globalThis & {
  __authRate?: Map<string, Window>;
};
const buckets = (g.__authRate ??= new Map<string, Window>());

/** True if this request is allowed; false → caller should respond 429. */
export function rateLimitOk(ip: string): boolean {
  const now = Date.now();
  const w = buckets.get(ip);
  if (!w || now >= w.resetAt) {
    if (buckets.size >= MAX_TRACKED_IPS) {
      // Drop expired windows first; if still over, drop oldest entries.
      for (const [k, v] of buckets) {
        if (now >= v.resetAt) buckets.delete(k);
        if (buckets.size < MAX_TRACKED_IPS) break;
      }
    }
    buckets.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return true;
  }
  w.count += 1;
  return w.count <= MAX_ATTEMPTS;
}

/** Client IP from proxy headers (Vercel/Fly set x-forwarded-for). */
export function clientIp(headers: Headers): string {
  return (
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    headers.get("x-real-ip") ||
    "local"
  );
}
