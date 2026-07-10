/**
 * Shared Postgres connection-string + pool-sizing resolution for the app pool
 * (db/index.ts) and the pg-boss queue (queue/boss.ts).
 *
 * Process roles (pre-beta hardening §1): the web tier may be serverless — many
 * short-lived instances that each open a pool — so it should connect through
 * Neon's POOLED endpoint (`-pooler`, PgBouncer) with a LOW pool max. The
 * standalone worker is one long-lived process and prefers a DIRECT connection.
 * Wiring:
 *   - `DATABASE_URL`         → used by the web tier. In a deployment, point it
 *                              at the pooled (`-pooler`) endpoint.
 *   - `DATABASE_URL_DIRECT`  → optional; the worker uses it when set (direct
 *                              endpoint). Unset → worker shares DATABASE_URL.
 *   - `PROCESS_ROLE=worker`  → set by scripts/worker.mts before any db import.
 *   - `DB_POOL_MAX` / `DB_POOL_MAX_WORKER` → pool sizes (defaults 3 / 5).
 * Solo dev needs none of these: one URL, same behavior as before.
 *
 * Both connect to Neon with `ssl: { rejectUnauthorized: false }` (encrypt, do
 * not verify the server cert). Neon's copy-paste URL carries `?sslmode=require`,
 * which pg-connection-string currently treats as the strict `verify-full` and
 * warns will change semantics in pg v9. Since our explicit `ssl` option already
 * pins the weaker "no verify" behavior, normalize the string to the equivalent,
 * non-deprecated `sslmode=no-verify` — same behavior, no security regression,
 * no deprecation warning.
 */

const num = (v: string | undefined, d: number) => {
  const n = v ? Number(v) : NaN;
  return Number.isFinite(n) ? n : d;
};

/** True in the standalone worker process (set by scripts/worker.mts). */
export function isWorkerProcess(): boolean {
  return process.env.PROCESS_ROLE === "worker";
}

export function sanitizeSslMode(url: string): string {
  return url.replace(
    /([?&]sslmode=)(require|prefer|verify-ca)\b/gi,
    "$1no-verify",
  );
}

export function pgConnectionString(): string {
  const direct = process.env.DATABASE_URL_DIRECT;
  const url =
    isWorkerProcess() && direct ? direct : process.env.DATABASE_URL;
  if (!url || url.startsWith("file:")) {
    throw new Error(
      "DATABASE_URL must be a postgres:// connection string (Neon). " +
        "The sqlite era ended with roadmap Phase 1 — see docs/production-roadmap.md. " +
        "Old data migrates via `npm run db:migrate-data`.",
    );
  }
  return sanitizeSslMode(url);
}

/**
 * App-pool sizing per role. Web default is LOW (3) — behind Neon's PgBouncer a
 * small pool per instance is plenty, and serverless multiplies instances. The
 * worker is a single process and gets a bit more headroom.
 */
export function appPoolMax(): number {
  return isWorkerProcess()
    ? num(process.env.DB_POOL_MAX_WORKER, 5)
    : num(process.env.DB_POOL_MAX, 3);
}

/** Drop idle clients so serverless instances don't pin connections. */
export function poolIdleTimeoutMs(): number {
  return num(process.env.DB_IDLE_TIMEOUT_MS, 30_000);
}

/** Fail fast when the DB is unreachable instead of hanging a request. */
export function poolConnectTimeoutMs(): number {
  return num(process.env.DB_CONNECT_TIMEOUT_MS, 10_000);
}

/** TLS for the DB connection. Default: encrypt without cert verification
 * (Neon). `DB_SSL=0` disables TLS entirely — local/test Postgres. */
export function poolSsl(): false | { rejectUnauthorized: false } {
  return process.env.DB_SSL === "0" ? false : { rejectUnauthorized: false };
}

/**
 * Should THIS process run schema DDL (ensureSchema + pg-boss migrations)?
 * The worker always may (it owns migrations in a deployment); the web tier
 * runs DDL by default for solo dev but a deployment sets `DB_AUTO_MIGRATE=0`
 * on the web tier so serverless cold starts never race migrations.
 */
export function shouldRunMigrations(): boolean {
  if (isWorkerProcess()) return true;
  return process.env.DB_AUTO_MIGRATE !== "0";
}
