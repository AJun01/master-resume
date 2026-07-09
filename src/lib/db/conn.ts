/**
 * Shared Postgres connection-string resolution for both the app pool
 * (db/index.ts) and the pg-boss queue (queue/boss.ts).
 *
 * Both connect to Neon with `ssl: { rejectUnauthorized: false }` (encrypt, do
 * not verify the server cert). Neon's copy-paste URL carries `?sslmode=require`,
 * which pg-connection-string currently treats as the strict `verify-full` and
 * warns will change semantics in pg v9. Since our explicit `ssl` option already
 * pins the weaker "no verify" behavior, normalize the string to the equivalent,
 * non-deprecated `sslmode=no-verify` — same behavior, no security regression,
 * no deprecation warning.
 */

export function sanitizeSslMode(url: string): string {
  return url.replace(
    /([?&]sslmode=)(require|prefer|verify-ca)\b/gi,
    "$1no-verify",
  );
}

export function pgConnectionString(): string {
  const url = process.env.DATABASE_URL;
  if (!url || url.startsWith("file:")) {
    throw new Error(
      "DATABASE_URL must be a postgres:// connection string (Neon). " +
        "The sqlite era ended with roadmap Phase 1 — see docs/production-roadmap.md. " +
        "Old data migrates via `npm run db:migrate-data`.",
    );
  }
  return sanitizeSslMode(url);
}
