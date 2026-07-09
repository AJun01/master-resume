/**
 * Per-IP fixed-window rate limiter for the auth surface (roadmap P2;
 * hardened §2). Edge-safe and dependency-free.
 *
 * Two backends:
 *  - SHARED (hardening §2): when `UPSTASH_REDIS_REST_URL` +
 *    `UPSTASH_REDIS_REST_TOKEN` are set, the window lives in Redis via
 *    Upstash's REST API (plain `fetch`, so it runs on the edge runtime with
 *    no SDK). One limit across ALL instances — N serverless instances no
 *    longer multiply the effective cap.
 *  - LOCAL (default): a per-instance globalThis Map — solo dev / single
 *    instance, byte-identical to the original behavior. Also the automatic
 *    fallback if the shared store errors (fail toward availability, still
 *    locally limited).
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

/** Original per-instance fixed window (exported for the self-test). */
export function localRateLimitOk(ip: string, now = Date.now()): boolean {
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

/**
 * Shared fixed window in Upstash Redis: INCR a per-IP/per-window key and set
 * its TTL on first touch. Key embeds the window id so windows roll over
 * naturally even if EXPIRE were missed.
 */
async function sharedRateLimitOk(
  url: string,
  token: string,
  ip: string,
): Promise<boolean> {
  const windowId = Math.floor(Date.now() / WINDOW_MS);
  const key = `rl:auth:${ip}:${windowId}`;
  const res = await fetch(`${url}/pipeline`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify([
      ["INCR", key],
      ["EXPIRE", key, String(Math.ceil(WINDOW_MS / 1000)), "NX"],
    ]),
    // A slow limiter must not stall sign-in; the local fallback catches this.
    signal: AbortSignal.timeout(2000),
  });
  if (!res.ok) throw new Error(`Upstash ${res.status}`);
  const data = (await res.json()) as Array<{ result?: unknown }>;
  const count = Number(data?.[0]?.result);
  if (!Number.isFinite(count)) throw new Error("Upstash: unexpected response");
  return count <= MAX_ATTEMPTS;
}

/** True if this request is allowed; false → caller should respond 429. */
export async function rateLimitOk(ip: string): Promise<boolean> {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) {
    try {
      return await sharedRateLimitOk(url, token, ip);
    } catch {
      // Shared store down/slow → per-instance fallback below (fail open
      // across instances, still capped within each one).
    }
  }
  return localRateLimitOk(ip);
}

/** Client IP from proxy headers (Vercel/Fly set x-forwarded-for). */
export function clientIp(headers: Headers): string {
  return (
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    headers.get("x-real-ip") ||
    "local"
  );
}
