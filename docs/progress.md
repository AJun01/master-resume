# Production Roadmap — Progress Tracker

> Protocol: every dev run STARTS by reading this file and recording the current
> percentage, and ENDS by checking off completed items, recomputing the
> percentage, and appending a session-log row. Percentages come from the
> weighted checklist below — never estimated by feel.

## Overall progress: **77%** — P1–P4 CODE-COMPLETE + P5 mock mode done (88% once AJ live-verifies queue/quotas/Stripe + P2 login/invite; then P5 deploy + load-test, 12 pts, remain)

Weights: P1 25 · P2 20 · P3 25 · P4 15 · P5 15 (= 100)

## Phase 1 — Multi-tenant foundation (25 pts)

- [x] (3) `users` table + local-user bootstrap + `currentUserId()` helper (groundwork, non-breaking) — run #1
- [x] (2) `user_id` columns on top-level tables (applications, email_events), backfilled to local user — run #1: 32 apps + 88 emails owned by `user_local`, 0 orphans
- [x] (6) SQLite → Postgres port — run #2 code, VERIFIED by AJ (Neon live, data migrated, app reading from PG) (pg-core schema, gated pg Pool client, JSON-snapshot backup rework, idempotent `db:migrate-data` script, drizzle-kit → postgresql, docs). Final point on AJ's local verification: set Neon `DATABASE_URL` in .env → `npm run db:migrate-data` → `npm run dev`
- [x] (5) Profile → per-user storage — run #3: `user_profiles` table (jsonb master + html/css/character), `profile/store.ts` dual backend (local dir for bootstrap user = editing UX unchanged; DB row for everyone else & deployments), loadMaster/loadStyleCss/character rerouted with per-user caching, `npm run profile:push` seeds deployments from the dev machine
- [x] (3) Query scoping — run #4: scoped helpers (`ownedApplication`/`ownedResumeVersion`), all list/aggregate queries filtered by userId (~16 files), child tables via transitive ownership, per-user unique index `app_user_company_role_unique` replaces global company+role uniqueness, email-link route hardened against client-supplied foreign application ids
- [x] (3) Output artifacts per-user — run #5: `buildResumePaths` takes userId; local bootstrap user keeps legacy layout, other users isolated under `output/resumes/users/{userId}/…` (S3 keys mirror this in P5)
- [x] (3) Gmail per-user — run #5: settings namespaced `key:{userId}` via getUserSetting/setUserSetting/deleteUserSetting with legacy-global fallback for the local user (no re-auth needed); gmail token + ghost threshold rerouted. Consent-screen → production remains a console action for AJ (P5 checklist)

## Phase 2 — Auth + invite codes (20 pts)

- [~] (8, counting 7) Auth.js — run #6: Google OAuth + JWT sessions, edge-safe split config, middleware gate (pass-through without AUTH_SECRET = zero impact on solo dev), currentUserId() from session, signin page, header sign-out. Final point on live login verification
- [~] (5, counting 4) Invites — run #6: invites table, atomic redemption in signIn callback (cookie-carried code, decrement guarded by uses_left>0), `npm run invite:create -- N` issuance script. Final point on live redemption test
- [x] (4) Per-IP rate limiting — run #7: edge-safe fixed-window limiter (20 req/10min/IP, capped memory, globalThis-persistent) as middleware layer 1 over /api/auth/* + /signin, always on even in solo-dev mode; behavior unit-verified (20/10 split). Beta-grade in-memory; P5 revisits with shared store if instances multiply
- [x] (3) Account page — run #8: /account with four-section editor (master.json Zod-validated at the API before save; readable issue list on failure), GET/PUT /api/account/profile, store gains saveProfileContent with the same dual-backend rule as reads (local user → writes profile/ files; others → user_profiles upsert), Account nav link

## Phase 3 — LLM job queue (25 pts)

- [~] (7, counting 6) pg-boss queue — run #9: `src/lib/queue/*` (boss singleton, config, idempotency, jobs, worker) + standalone `npm run worker`; `POST /api/tailor` now enqueues → returns `{jobId, deduped}`; `GET /api/tailor/stream?jobId` is a reconnect-safe SSE that tails the authoritative `tailor_jobs` row (survives reload via sessionStorage); job id doubles as the pg-boss uuid + SSE key. tsc ✓, audited (fixed the pg-boss-v10 non-uuid-id blocker). Final point on AJ's live enqueue→worker→SSE smoke test.
- [~] (5, counting 4) Retry + exponential backoff — run #9: queue policy `retryLimit`/`retryDelay`/`retryBackoff` (env-tunable, `queue/config.ts`) layered over the SDK's own per-call retries; `isRetryableError` only spends attempts on 429/529/5xx/timeout, terminal (4xx/schema/config/cancel) fails fast. Classifier unit-tested (`scripts/queue-selftest.mts`). Final point on observing a live backoff+retry.
- [~] (4, counting 3) Dead-letter table + admin view + manual retry — run #9: exhausted retryable jobs routed by pg-boss to the `tailor_dead_letter` queue → recorded in `job_dead_letter`; `/jobs` admin page (user-scoped) lists jobs + DLQ with one-click retry; `POST /api/jobs/[id]/retry` re-enqueues from the stored input snapshot and resolves the DLQ row. tsc ✓. Final point on a live forced-failure → DLQ → retry.
- [x] (4) Idempotency key = hash(user + normalized JD + master version) — run #9: `computeIdempotencyKey` = sha256(userId · whitespace/case-normalized JD · master **content** hash); `enqueueTailor` returns the existing live/completed job on a duplicate (`deduped:true`) and excludes failed/dead/cancelled so retries aren't blocked. Determinism + normalization + version-busting unit-tested.
- [~] (3, counting 2) Per-user quotas + `usage_ledger` — run #10: append-only `usage_ledger` (userId · job/app/version · tokens · costUsd · attempts) written by the worker after each completed run; `queue/quota.ts` sums the current UTC month and `enqueueTailor` calls `assertWithinQuota` before creating a job (deduped hits are free) → `QuotaExceededError` maps to HTTP 429. Limits `USER_MONTHLY_RUN_LIMIT` / `USER_MONTHLY_COST_LIMIT_USD` default 0 = unlimited (zero impact on solo dev). `/jobs` shows month-to-date runs/cost/tokens. Pure `isOverQuota`/`periodStart` unit-tested. Final point on a live ledger-write + quota-block.
- [~] (2, counting 1) Batch judge/critic calls — run #10: the rubric critic + JD-fit critic (independent, same resume text) now dispatch **concurrently** (`Promise.all`) in both attempt passes — a latency batch that is drift-free by construction (identical prompts/calls), so no eval re-check is needed. Held point = the deeper single-request token-merge (real token savings, but it changes outputs → needs an `npm run eval` A/B before shipping).

## Phase 4 — Billing (15 pts)

- [~] (7, counting 5) Stripe subscriptions + webhook → `subscriptions` table — run #11: `src/lib/billing/*` (plans catalog, Stripe singleton, subscription mirror) + `subscriptions` table; `/api/billing/checkout` (Checkout Session), `/api/billing/webhook` (signature-verified against raw body, mirrors checkout.session.completed + customer.subscription.* → upsert), `/api/billing/portal`, `/billing` pricing page. Billing OFF unless `STRIPE_SECRET_KEY` set (everyone → `local`/unlimited, zero solo-dev impact). Webhook made public in middleware by **exact** path match. Audited (ship, no blockers); fixed W2 (cancel-at-period-end kept paid access). tsc ✓. Held 2 pts pending live Stripe (test keys + `stripe listen` webhook + a real checkout).
- [~] (4, counting 3) Quota middleware by plan — run #11: `billing/enforce.ts` `resolveLimits` = plan limits when billing on, env limits when off; `assertCanEnqueue` gates both `enqueueTailor` and manual `retryJob` (audit W1 fix); `/jobs` + `/billing` show the resolved plan limits. Plan-limit math unit-tested. Final point on a live plan switch changing the enforced cap.
- [~] (4, counting 3) Hard per-user monthly token ceiling — run #11: `USER_MONTHLY_TOKEN_CEILING` (input+output tokens/month) applied in `assertCanEnqueue` **independently of plan** — caps even `local`/unlimited/Pro so a runaway loop can't rack up cost. `isOverTokenCeiling` unit-tested (0 = disabled). Final point on a live ceiling block.

## Phase 5 — Deploy + load test (15 pts)

- [ ] (5) Staging + prod deploy (Vercel/Fly + Neon/Supabase + S3), migrations, health, Sentry
- [x] (3) `ANTHROPIC_MOCK=1` mode — run #12: the four model-backed steps (analyze/tailor/critic/fit) short-circuit to canned typed outputs with realistic canned token usage (so the ledger + quotas still accrue); needs no API key + no network. resolve/render/QA/DB/queue/billing all run for real — an empty canned tailor result makes `resolve` restore the full verified baseline. **Smoke-verified end-to-end** against the real master (`scripts/mock-pipeline-smoke.mts`): 14 bullets, ATS 100, QA passed, changeRatio 0. Unblocks free/safe live verification of the whole system + the load test.
- [ ] (5) k6/Locust suite: 20 concurrent, duplicate-JD, mid-run disconnect, forced 429 — findings fixed
- [ ] (2) Measured results recorded in production-roadmap.md §A, then proj9 bullets updated

## Session log

| # | Date | Start % | End % | Did |
|---|---|---|---|---|
| 1 | 2026-07-05 | 0% | 5% | Tracker created. P1 groundwork: `users` table + local-user bootstrap in ensureSchema (idempotent), `user_id` on applications/email_events + backfill (32/88 rows), `currentUserId()` seam in `src/lib/auth/current-user.ts`, new inserts tagged (pipeline + gmail sync ×2). tsc ✓, migration verified on live DB. |
| 2 | 2026-07-05 | 5% | 10% | PG port code-complete: schema → pg-core (same table/column names; jsonb/boolean/timestamptz), db client → pg Pool with schema-readiness latch on every query, backups → JSON snapshots only (Neon PITR owns physical durability), `scripts/migrate-to-postgres.mts` (idempotent, count-verified, sqlite kept as rollback), scripts get .env loader, drizzle.config → postgresql, deps pg/@types/pg, CLAUDE.md updated. tsc ✓. **Blocked on AJ**: Neon `DATABASE_URL` into `.env`, then `npm run db:migrate-data` + `npm run dev`. |
| 3 | 2026-07-05 | 11% | 16% | Profile per-user storage: store abstraction with dual backend, user_profiles table + DDL, loadMaster(userId?)/loadStyleCss(userId?) per-user caches, draft route character via store, profile-push script. tsc ✓. Local behavior byte-identical (dir backend). |
| 4 | 2026-07-05 | 16% | 19% | user_id scoping sweep across routes/pages/libs (subagent-executed, independently audited: 10/10 applications sites + 6/6 emailEvents sites clean), per-user unique index migration in ensureSchema. tsc ✓. |
| 5 | 2026-07-05 | 19% | 25% | Phase 1 closed: per-user artifact paths (legacy layout preserved for local user) + per-user settings namespace with legacy fallback (gmail token survives without re-auth). tsc ✓. |
| 6 | 2026-07-05 | 25% | 36% | P2 core via fresh-context subagent, audited: Auth.js v5 (Google-only, JWT, edge-safe split config, disabled-by-default until AUTH_SECRET set), invites with atomic redemption, signin page, sign-out header, invite:create script. tsc ✓, security spot-checks ✓. |
| 7 | 2026-07-05 | 36% | 40% | Auth-surface rate limiting: three-layer middleware (rate limit → solo-dev pass-through → session gate), matcher widened to cover /api/auth + /signin. tsc ✓, limiter behavior verified via compiled unit test. |
| 8 | 2026-07-05 | 40% | 43% | Account page via subagent, audited (currentUserId scoping + masterSchema gate confirmed): profile editor UI, dual-backend saves, cache invalidation. tsc ✓. P2 code-complete. |
| 9 | 2026-07-08 | 43% | 60% | P3 reliability core (items 1–4) code-complete: pg-boss v10 queue (`src/lib/queue/*`) + standalone `npm run worker`; tailor flow moved off the inline request onto enqueue→worker→reconnect-safe SSE tailing the `tailor_jobs` row; new `tailor_jobs` + `job_dead_letter` tables (schema + ensureSchema DDL); pipeline threads explicit `userId`; retry/backoff with a retryable-vs-terminal classifier; dead-letter routing + `/jobs` admin view + manual retry; content-hash idempotency dedupe. Fresh-context audit found+fixed a blocker (pg-boss requires a uuid job id) and a warning (fire-and-forget progress reporter → made the reporter awaited). tsc ✓, queue self-test 9/9 ✓. Held 3 pts pending AJ's live worker smoke test. |
| 12 | 2026-07-08 | 74% | 77% | P5 `ANTHROPIC_MOCK=1` mode: the 4 model calls (analyze/tailor/critic/fit) return canned typed outputs + realistic canned token usage when `ANTHROPIC_MOCK=1` — no API key, no network — while resolve/render/QA/DB/queue/billing run for real (empty canned tailor → resolve restores the verified baseline). Smoke-verified end-to-end vs the real master (`scripts/mock-pipeline-smoke.mts`): 14 bullets, ATS 100, QA pass, changeRatio 0. Lets AJ verify the queue/quota/billing chain (and run the P5 load test) for free. tsc ✓. |
| 11 | 2026-07-08 | 63% | 74% | P4 billing code-complete: `src/lib/billing/*` (env-gated Stripe, plan catalog, subscription mirror) + `subscriptions` table; checkout/webhook/portal routes + `/billing` pricing page; webhook signature-verified on the raw body and made public via an exact-match middleware passthrough; plan-based quotas (`resolveLimits`/`assertCanEnqueue`, gating both enqueue and manual retry) + a plan-independent hard token ceiling. Billing OFF by default = zero solo-dev impact. Fresh-context audit → ship, no blockers; fixed W1 (retry bypassed the quota gate) + W2 (cancel-at-period-end downgraded a still-paid user). tsc ✓, self-test 16/16 ✓. Held 4 P4 pts pending live Stripe + quota verification. |
| 10 | 2026-07-08 | 60% | 63% | P3 finished (items 5–6): append-only `usage_ledger` + per-user monthly quotas (`queue/quota.ts`, enforced at enqueue → 429, limits default unlimited for solo dev), worker writes the ledger on completion, `/jobs` shows month-to-date usage; judge/critic calls batched concurrently (drift-free, held the token-merge for an eval run). Also fixed the pg `sslmode=require` deprecation warning via a shared `db/conn.ts` sanitizer (→ `no-verify`, matching the existing rejectUnauthorized:false). tsc ✓, queue self-test 13/13 ✓. Held 5 P3 pts total pending AJ's live worker+quota smoke test. |

## AJ verification steps for run #6 (flips the 36% → 38%)

1. Google console: add redirect URI `http://localhost:3000/api/auth/callback/google`
2. `.env`: add `AUTH_SECRET=$(openssl rand -base64 32)`
3. `npm run invite:create -- 2` → get codes
4. `npm run dev` → incognito → should land on /signin → invite code + Google → in
5. Solo-dev mode anytime: set `AUTH_DISABLED=1` (or remove AUTH_SECRET)

## AJ verification steps for run #9 (flips 60% → 63%)

1. `npm install` (adds `pg-boss` ^10.4.2 — already in package.json).
2. Two terminals against the same `.env` (needs `DATABASE_URL` + `ANTHROPIC_API_KEY`):
   `npm run dev` and `npm run worker`. The worker logs `ready — waiting for jobs`
   and pg-boss creates its own `pgboss` schema on first start.
3. Tailor a JD → the page should show a stable stepper; **reload mid-run** → it
   resumes the same job (reconnect-safe). Confirm the application + resume
   version land exactly as before.
4. Idempotency: submit the *same* JD again unchanged → should return instantly
   with the "already tailored — showing the existing run" notice (`deduped`).
5. Dead-letter/retry: temporarily break it (e.g. bad `ANTHROPIC_API_KEY` is
   *terminal* → `failed`; to see the DLQ, force a retryable failure such as
   pointing at an overloaded/invalid model endpoint) → the job lands on `/jobs`;
   click **Retry** → a fresh job is enqueued from the stored input.
6. Optional knobs: `QUEUE_RETRY_LIMIT`, `QUEUE_RETRY_DELAY_SEC`,
   `QUEUE_RETRY_BACKOFF`, `QUEUE_JOB_EXPIRE_SEC` (see `src/lib/queue/config.ts`).
7. **Usage ledger** (run #10): after a run completes, `/jobs` header shows
   "This month: N runs · $X · T tokens". Confirm a row lands in `usage_ledger`.
8. **Quota block** (run #10): set e.g. `USER_MONTHLY_RUN_LIMIT=1` in `.env`,
   restart, tailor twice → the second (non-deduped) enqueue should return **429**
   with the quota message. Unset it to go back to unlimited. (Default = no quota,
   so your normal local use is unaffected.)
9. The pg `sslmode` deprecation warning should be gone (Neon URLs with
   `sslmode=require` are normalized to `no-verify` in `src/lib/db/conn.ts`).

Known beta limitations (revisit later): a job in retry-backoff still shows
`active` (error text is populated); the idempotency index is non-unique
(single-user race window — P5 can add a unique partial index); worker
concurrency is 1 by design (the pipeline's abort signal is process-global).

## AJ verification steps for run #11 — billing (flips 74% → higher)

Billing stays OFF (and the app unchanged) until you set Stripe env. To verify:

1. `npm install` (adds `stripe`).
2. `.env`: `STRIPE_SECRET_KEY=sk_test_…`, `STRIPE_WEBHOOK_SECRET=whsec_…`
   (from `stripe listen`), `STRIPE_PRICE_PRO=price_…` (a test recurring price),
   optional `APP_URL=http://localhost:3000`.
3. `stripe listen --forward-to localhost:3000/api/billing/webhook` in a terminal.
4. `/billing` → shows current plan (`free`) + the Pro card → **Upgrade** →
   Stripe test checkout (card `4242…`) → back to `/billing?checkout=success`;
   the webhook should flip you to `pro`. Confirm a `subscriptions` row.
5. **Quota block**: with `pro`, or set `USER_MONTHLY_TOKEN_CEILING=1` (or a low
   `USER_MONTHLY_COST_LIMIT_USD`), tailor until the next enqueue returns **429**.
   The ceiling applies even on unlimited plans.
6. **Manage/cancel**: `/billing` → Manage billing → cancel → confirm you keep
   Pro until period end (status stays active), then downgrade after the final
   `customer.subscription.deleted` event.

The hard token ceiling (`USER_MONTHLY_TOKEN_CEILING`) works **without** Stripe —
it reads the `usage_ledger`, so you can verify item 3 in solo-dev mode too.

## Decisions

- **Job queue: pg-boss v10** (run #9). Postgres-native (no Redis), reuses
  `DATABASE_URL`, owns its `pgboss` schema. Our `tailor_jobs` row is the
  authoritative, user-facing state the SSE stream tails; pg-boss owns
  scheduling/retry/backoff/dead-letter. Worker is a standalone `npm run worker`
  process (decouples the multi-minute pipeline from any request/serverless
  timeout). The row id **is** the pg-boss job id, so it must be a real uuid.
- **Quotas default to unlimited** (run #10). `USER_MONTHLY_RUN_LIMIT` /
  `USER_MONTHLY_COST_LIMIT_USD` are 0 unless set, so solo dev is never blocked;
  they exist so a beta deployment can cap cost per user. The `usage_ledger` is
  append-only and per-run — it's the seam P4 billing reads from. (P4's "hard
  monthly token ceiling" is a separate, plan-independent guard.)
- **pg SSL warning** (run #10): both connections already used
  `ssl:{rejectUnauthorized:false}` (encrypt, no verify); the connection string is
  normalized to the equivalent `sslmode=no-verify` in `src/lib/db/conn.ts` — no
  behavior/security change, just silences the pg-connection-string deprecation.
- **Billing: Stripe, off by default** (run #11). `src/lib/billing/*`; enabled
  only when `STRIPE_SECRET_KEY` is set (mirrors the auth gate) → solo dev stays
  on the unlimited `local` plan. **Entitlement is server-truth only**: `plan` is
  set exclusively from Stripe's price id inside the signature-verified webhook —
  never from client input; a user can't grant themselves Pro. The webhook is the
  only public billing route (exact-match middleware passthrough). The
  `usage_ledger` is the billing source of truth. Plan → quota via
  `resolveLimits`; a separate `USER_MONTHLY_TOKEN_CEILING` is a hard, plan-
  independent cost backstop that also works without Stripe.
- **Batch judges = concurrency, not prompt-merge** (run #10). Item 6 shipped the
  safe half (parallel dispatch, provably no drift). A single-request merge would
  save tokens but change model outputs, so it's gated on an `npm run eval` A/B —
  don't merge the critic prompts without that check (project rule: never loosen
  a quality gate to make output look better).

- **Postgres hosting: Neon** (run #1). DONE — live since run #2.
- **Auth (run #5 pre-decisions for P2)**: Auth.js (next-auth v5) with
  **Google OAuth only** for beta (reuse the existing Google Cloud project —
  add `http://localhost:3000/api/auth/callback/google` + the prod URL to the
  OAuth client's redirect URIs) and **JWT sessions** (no adapter tables; a
  signIn callback upserts into OUR `users` table keyed by Google email; the
  JWT carries our user id; `currentUserId()` reads the session and keeps the
  local-user fallback behind `AUTH_DISABLED=1` for solo dev).
- **Run #6 plan (fresh session)**: implement the above + `invites` table
  (registration gate: no valid invite code → signIn callback rejects),
  middleware protecting all routes except /api/auth + landing, then per-IP
  rate limiting on auth endpoints (P2 item 3).

## Prep needed from AJ before run #6

1. Google Cloud console → the existing OAuth client → add redirect URI
   `http://localhost:3000/api/auth/callback/google`.
2. Generate `AUTH_SECRET` (`npx auth secret` or `openssl rand -base64 32`)
   into `.env`.
