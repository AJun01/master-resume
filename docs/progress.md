# Production Roadmap — Progress Tracker

> Protocol: every dev run STARTS by reading this file and recording the current
> percentage, and ENDS by checking off completed items, recomputing the
> percentage, and appending a session-log row. Percentages come from the
> weighted checklist below — never estimated by feel.

## Overall progress: **43%** — PHASE 2 CODE-COMPLETE (45% once AJ live-verifies login + invite)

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

- [ ] (7) pg-boss queue: enqueue → job_id → worker consumes; SSE keyed by job id, reconnect-safe
- [ ] (5) Retry + exponential backoff on 429/529/5xx, capped attempts
- [ ] (4) Dead-letter table + admin view + manual retry
- [ ] (4) Idempotency key = hash(user + normalized JD + master version); duplicate returns existing
- [ ] (3) Per-user quotas + `usage_ledger` (aggregate the per-call cost log)
- [ ] (2) Batch judge/critic calls (eval-verified no quality drift)

## Phase 4 — Billing (15 pts)

- [ ] (7) Stripe subscriptions + webhook → `subscriptions` table
- [ ] (4) Quota middleware by plan
- [ ] (4) Hard per-user monthly token ceiling (independent of plan)

## Phase 5 — Deploy + load test (15 pts)

- [ ] (5) Staging + prod deploy (Vercel/Fly + Neon/Supabase + S3), migrations, health, Sentry
- [ ] (3) `ANTHROPIC_MOCK=1` mode (canned pipeline outputs)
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

## AJ verification steps for run #6 (flips the 36% → 38%)

1. Google console: add redirect URI `http://localhost:3000/api/auth/callback/google`
2. `.env`: add `AUTH_SECRET=$(openssl rand -base64 32)`
3. `npm run invite:create -- 2` → get codes
4. `npm run dev` → incognito → should land on /signin → invite code + Google → in
5. Solo-dev mode anytime: set `AUTH_DISABLED=1` (or remove AUTH_SECRET)

## Decisions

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
