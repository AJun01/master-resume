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

console.log(`\nqueue self-test: ${n} groups passed ✓`);
