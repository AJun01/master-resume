/**
 * Pure-logic self-test for the P3 queue (no DB / no pg-boss). Run:
 *   npx tsx scripts/queue-selftest.mts
 * Verifies the idempotency key and the retry/terminal error taxonomy — the
 * two pieces of correctness that don't need live infrastructure to check.
 */
import assert from "node:assert/strict";
import {
  computeIdempotencyKey,
  masterVersionHash,
  normalizeJdForKey,
} from "../src/lib/queue/idempotency.ts";
import { isCancellation, isRetryableError } from "../src/lib/queue/config.ts";
import {
  isOverQuota,
  isOverTokenCeiling,
  periodStart,
  quotasDisabled,
} from "../src/lib/queue/quota.ts";
import { sanitizeSslMode } from "../src/lib/db/conn.ts";
import {
  DEFAULT_PLAN,
  isPlanId,
  planForPriceId,
  planLimits,
} from "../src/lib/billing/plans.ts";

let n = 0;
const ok = (label: string) => {
  n++;
  console.log(`  ✓ ${label}`);
};

// ---- idempotency key ----
const mv = masterVersionHash('{"name":"AJ"}');

// Deterministic.
assert.equal(
  computeIdempotencyKey("u1", "Senior Engineer", mv),
  computeIdempotencyKey("u1", "Senior Engineer", mv),
);
ok("key is deterministic for identical inputs");

// Whitespace-insensitive (trivial paste diffs dedupe).
assert.equal(
  computeIdempotencyKey("u1", "Senior   Engineer\n", mv),
  computeIdempotencyKey("u1", "senior engineer", mv),
);
ok("key collapses whitespace + case");

// Different user → different key.
assert.notEqual(
  computeIdempotencyKey("u1", "Senior Engineer", mv),
  computeIdempotencyKey("u2", "Senior Engineer", mv),
);
ok("different user → different key");

// Different JD → different key.
assert.notEqual(
  computeIdempotencyKey("u1", "Senior Engineer", mv),
  computeIdempotencyKey("u1", "Staff Engineer", mv),
);
ok("different JD → different key");

// Editing the master (new version) invalidates dedupe.
assert.notEqual(
  computeIdempotencyKey("u1", "Senior Engineer", mv),
  computeIdempotencyKey("u1", "Senior Engineer", masterVersionHash('{"name":"AJ2"}')),
);
ok("changed master version → different key");

assert.equal(normalizeJdForKey("  A  B \n C "), "a b c");
ok("normalizeJdForKey collapses + lowercases");

// ---- error taxonomy ----
const retryable = [
  Object.assign(new Error("overloaded"), { status: 529 }),
  Object.assign(new Error("rate limited"), { status: 429 }),
  Object.assign(new Error("bad gateway"), { status: 503 }),
  new Error("Anthropic's API is busy right now (temporary overload)."),
  new Error("request timed out"),
  new Error("fetch failed: ECONNRESET"),
];
for (const e of retryable) {
  assert.equal(isRetryableError(e), true, `retryable: ${(e as Error).message}`);
}
ok("transient/capacity/5xx errors are retryable");

const terminal = [
  new Error("Schema validation failed: role: invalid enum"),
  new Error("master.json failed schema validation"),
  new Error("Unauthorized"),
  Object.assign(new Error("bad request"), { status: 400 }),
  Object.assign(new Error("forbidden"), { status: 403 }),
  new Error("JSON parse failed: Unexpected token"),
];
for (const e of terminal) {
  assert.equal(isRetryableError(e), false, `terminal: ${(e as Error).message}`);
}
ok("deterministic (4xx/schema/config) errors are terminal");

// Cancellation is never retryable and is recognised.
const cancel = new Error("Job cancelled by user");
assert.equal(isCancellation(cancel), true);
assert.equal(isRetryableError(cancel), false);
const abort = Object.assign(new Error("aborted"), { name: "AbortError" });
assert.equal(isCancellation(abort), true);
ok("cancellation/abort recognised, never retryable");

// ---- quotas (pure) ----
const psRuns = { runs: 5, costUsd: 2 };
assert.equal(isOverQuota({ runs: 4, inputTokens: 0, outputTokens: 0, costUsd: 1 }, psRuns).over, false);
assert.equal(isOverQuota({ runs: 5, inputTokens: 0, outputTokens: 0, costUsd: 1 }, psRuns).over, true);
assert.equal(isOverQuota({ runs: 1, inputTokens: 0, outputTokens: 0, costUsd: 2 }, psRuns).over, true);
ok("isOverQuota flags at/over run or cost limit, allows under");

// 0 = unlimited on either axis.
assert.equal(isOverQuota({ runs: 9999, inputTokens: 0, outputTokens: 0, costUsd: 9999 }, { runs: 0, costUsd: 0 }).over, false);
assert.equal(quotasDisabled({ runs: 0, costUsd: 0 }), true);
assert.equal(quotasDisabled({ runs: 10, costUsd: 0 }), false);
ok("zero limits = unlimited (solo-dev default)");

const ps = periodStart(new Date("2026-07-08T12:34:56Z"));
assert.equal(ps.toISOString(), "2026-07-01T00:00:00.000Z");
ok("periodStart = first of the UTC month");

// ---- ssl sanitizer ----
assert.equal(
  sanitizeSslMode("postgres://h/db?sslmode=require"),
  "postgres://h/db?sslmode=no-verify",
);
assert.equal(
  sanitizeSslMode("postgres://h/db?x=1&sslmode=verify-ca&y=2"),
  "postgres://h/db?x=1&sslmode=no-verify&y=2",
);
assert.equal(
  sanitizeSslMode("postgres://h/db?sslmode=verify-full"),
  "postgres://h/db?sslmode=verify-full",
);
assert.equal(sanitizeSslMode("postgres://h/db"), "postgres://h/db");
ok("sanitizeSslMode maps require/prefer/verify-ca → no-verify, leaves others");

// ---- hard token ceiling (pure) ----
const u = (t: number) => ({ runs: 0, inputTokens: t, outputTokens: 0, costUsd: 0 });
assert.equal(isOverTokenCeiling(u(500), 0).over, false); // 0 = disabled
assert.equal(isOverTokenCeiling(u(999), 1000).over, false);
assert.equal(isOverTokenCeiling(u(1000), 1000).over, true);
assert.equal(isOverTokenCeiling({ runs: 0, inputTokens: 600, outputTokens: 600, costUsd: 0 }, 1000).over, true);
ok("token ceiling caps input+output, 0 disables");

// ---- billing plans (pure) ----
assert.deepEqual(planLimits("pro"), { runs: 300, costUsd: 60 });
assert.deepEqual(planLimits("free"), { runs: 10, costUsd: 3 });
assert.deepEqual(planLimits("local"), { runs: 0, costUsd: 0 });
assert.deepEqual(planLimits("bogus" as never), planLimits(DEFAULT_PLAN));
ok("planLimits per plan, unknown → default");

assert.equal(isPlanId("pro"), true);
assert.equal(isPlanId("enterprise"), false);
assert.equal(planForPriceId(null), null);
assert.equal(planForPriceId("price_not_configured"), null);
ok("isPlanId + planForPriceId guard unknowns");

console.log(`\nqueue self-test: ${n} groups passed ✓`);
