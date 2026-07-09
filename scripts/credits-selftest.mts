/**
 * Self-test for the prepaid-credit wallet (roadmap P4, credit model).
 *
 *   npx tsx scripts/credits-selftest.mts          # pure math only (no DB)
 *   npx tsx scripts/credits-selftest.mts --db     # + live reserve→settle /
 *                                                 #   reserve→release ledger walk
 *
 * The --db walk needs DATABASE_URL (uses a throwaway selftest user, cleans up
 * after itself) and forces billing on for the duration via a dummy
 * STRIPE_SECRET_KEY — Stripe itself is never called.
 */
import assert from "node:assert/strict";
import "./env.mts";

let n = 0;
const ok = (label: string) => {
  n++;
  console.log(`  ✓ ${label}`);
};

// The dummy key must be set BEFORE importing credits so creditsEnabled() is on
// for the optional DB walk; the pure functions don't care either way.
const withDb = process.argv.includes("--db");
if (withDb && !process.env.STRIPE_SECRET_KEY) {
  process.env.STRIPE_SECRET_KEY = "sk_test_credits_selftest_dummy";
}

const {
  availableFrom,
  hasEnough,
  creditsForRun,
  CREDITS_PER_RUN,
  reserve,
  settle,
  release,
  getBalance,
  grantPurchase,
  InsufficientCreditsError,
} = await import("../src/lib/billing/credits.ts");

// ---- pure math ----
assert.equal(availableFrom(10, 0), 10);
assert.equal(availableFrom(10, 3), 7);
assert.equal(availableFrom(0, 2), -2);
ok("availableFrom = settled − held");

assert.equal(hasEnough(5, 1), true);
assert.equal(hasEnough(1, 1), true);
assert.equal(hasEnough(0, 1), false);
assert.equal(hasEnough(-1, 1), false);
assert.equal(hasEnough(0, 0), true); // zero-cost runs always afford
ok("hasEnough boundary conditions (incl. cost 0)");

// Variable pricing (hardening §3): unit 0 = flat; otherwise ceil, min 1.
assert.equal(creditsForRun(0.37, 0), CREDITS_PER_RUN);
assert.equal(creditsForRun(99, 0), CREDITS_PER_RUN);
assert.equal(creditsForRun(0.37, 0.1), 4); // ceil(3.7)
assert.equal(creditsForRun(0.3, 0.1), 3); // exact
assert.equal(creditsForRun(0, 0.1), 1); // even a ~free run costs 1
assert.equal(creditsForRun(0.001, 0.1), 1);
ok("creditsForRun: flat when unit=0, ceil(cost/unit) min 1 otherwise");

// ---- optional live ledger walk ----
if (!withDb) {
  console.log(`\ncredits self-test: ${n} groups passed ✓ (run with --db for the ledger walk)`);
  process.exit(0);
}

const { db } = await import("../src/lib/db/index.ts");
const { creditHolds, creditLedger } = await import("../src/lib/db/schema.ts");
const { eq } = await import("drizzle-orm");

const uid = `user_selftest_${Date.now()}`;
const cleanup = async () => {
  await db.delete(creditHolds).where(eq(creditHolds.userId, uid));
  await db.delete(creditLedger).where(eq(creditLedger.userId, uid));
};

try {
  // Fresh user: signup grant materializes on first balance read.
  const b0 = await getBalance(uid);
  assert.ok(b0.available > 0, "signup grant should give a positive balance");
  ok(`signup grant on first touch (available=${b0.available})`);

  // reserve → hold visible → settle → debit, hold gone.
  const jobA = `selftest-job-a-${Date.now()}`;
  await reserve(uid, jobA, 2);
  const b1 = await getBalance(uid);
  assert.equal(b1.held, 2);
  assert.equal(b1.available, b0.available - 2);
  ok("reserve places a hold that reduces available");

  await settle(jobA, 2);
  const b2 = await getBalance(uid);
  assert.equal(b2.held, 0);
  assert.equal(b2.settled, b0.settled - 2);
  ok("settle converts the hold into a permanent debit");

  await settle(jobA, 2); // idempotent — no hold left, nothing charged
  const b2b = await getBalance(uid);
  assert.equal(b2b.settled, b2.settled);
  ok("double settle is a no-op (no double charge)");

  // reserve → release: no charge.
  const jobB = `selftest-job-b-${Date.now()}`;
  await reserve(uid, jobB, 1);
  await release(jobB);
  const b3 = await getBalance(uid);
  assert.equal(b3.held, 0);
  assert.equal(b3.settled, b2.settled);
  ok("reserve→release drops the hold without charging");

  // Settle is capped at the reserved amount (variable-pricing safety).
  const jobD = `selftest-job-d-${Date.now()}`;
  await reserve(uid, jobD, 1);
  const beforeCap = await getBalance(uid);
  await settle(jobD, 5); // actual "cost" exceeds the hold → charge only 1
  const afterCap = await getBalance(uid);
  assert.equal(afterCap.settled, beforeCap.settled - 1);
  assert.equal(afterCap.held, 0);
  ok("settle charges min(actual, reserved) — never past the hold");

  // Broke user is refused, and the failed reserve leaves no hold behind.
  await assert.rejects(
    () => reserve(uid, `selftest-job-c-${Date.now()}`, b3.available + 1),
    (e: unknown) => e instanceof InsufficientCreditsError,
  );
  const b4 = await getBalance(uid);
  assert.equal(b4.held, 0);
  ok("over-balance reserve throws InsufficientCreditsError, rolls back its hold");

  // Purchase grant is idempotent per Stripe session.
  await grantPurchase(uid, "cs_selftest_session", 50);
  await grantPurchase(uid, "cs_selftest_session", 50); // redelivered webhook
  const b5 = await getBalance(uid);
  assert.equal(b5.settled, b4.settled + 50);
  ok("grantPurchase is idempotent per checkout session");
} finally {
  await cleanup();
}

console.log(`\ncredits self-test: ${n} groups passed ✓ (incl. live ledger walk; selftest rows cleaned)`);
process.exit(0);
