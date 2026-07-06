# Production Roadmap — Resume Tailor as a Multi-User Product

Status: planning · Owner: AJ · Last updated: 2026-07-05

The project graduates from a single-user local tool to a deployed, multi-user,
paid product. This doc records (A) the engineering already done and verified —
the foundation the roadmap builds on — and (B) the phased plan toward auth,
invites, billing, load testing, and full production deployment.

---

## A. Engineering baseline (done, verified, resume-grade)

Each item below happened in this repo, has code + logs behind it, and is now
recorded in `profile/master.json` as `proj9` (7 extended-pool bullets, baseline
resume unchanged).

| Problem observed | Root cause | Fix shipped | Evidence |
|---|---|---|---|
| Runs "stuck at step 2", $1+ burned, zero output | Non-streaming generations > SDK 120s timeout → auto-retry; Anthropic bills every attempt (observed 738s = 6 × 120s) | All calls moved to `messages.stream()` — one billed attempt, no dead-air timeout | server log: `POST /api/tailor 200 in 738081ms` before; single attempt after |
| Output truncated at 16-20K tokens, `JSON parse failed` | sonnet-5 **adaptive extended thinking on by default**; ~17K of 20K output budget consumed by invisible thinking | `thinking: disabled` by default; `TAILOR_THINKING_BUDGET` env knob for capped experiments | log: `blocks=thinking,text(8957ch)` + debug dump |
| Every retry re-paid the full 18K-token master prompt | No prompt caching | Stable prefix (rules + master JSON) as `cache_control` block; variable JD suffix after | log: `cacheWrite=21250` → `cacheRead=21250` (reads bill at 0.1×, −90%) |
| Interrupted runs kept billing in background | No abort propagation; no concurrency guard | `AbortSignal` threaded through every LLM call; single-run mutex (409 on concurrent POST) | code: `client.ts` / `api/tailor/route.ts` |
| Token burn was a black box | No per-call telemetry | Per-call log line: tokens, cache traffic, `stop_reason`, content-block anatomy, est. cost; failed attempts dump full raw response to `data/debug/` | `[claude] … stop=… blocks=… ~$…` |
| Dev rebuild loop killed SSE mid-run | Watcher watched `data/`/`output/`/`profile/` | Regex `watchOptions.ignored` | next.config.mjs |

Also in place and multi-tenant-relevant: personal content isolated in `profile/`
(per-user storage seam), semantic coverage judge with code-verified evidence,
SSE progress streaming, Gmail-driven status automation, WAL-backed SQLite with
backup/restore tooling.

## Known gaps (from the capability audit)

1. **Rate-limit resilience** — no explicit 429/529 handling story beyond SDK
   retries; no per-user throttling.
2. **Retry / backoff / idempotency / DLQ vocabulary** — timeout + circuit
   breaker exist (iOffer work); this codebase has schema-retry but no queue
   semantics: no idempotency keys, no dead-letter handling.
3. **Batching** — critics/judge calls fire individually.

The roadmap below closes all three *as a side effect* of going multi-user.

---

## B. Phased plan

### Phase 1 — Multi-tenant foundation (blocker for everything else)

The single-user assumptions to break, in dependency order:

1. **DB: SQLite → Postgres** (Drizzle makes this mostly config; keep schema).
   Add `users` table; add `user_id` FK to applications / resume_versions /
   jd_analyses / status_events / email_events / settings.
2. **Profile: directory → per-user rows.** `profile/` (master.json,
   resume.html, style.css, character.md) becomes `user_profiles` storage
   (Postgres JSONB + text columns; files in S3 if large). `src/lib/profile/paths.ts`
   is the only seam — swap its implementation, callers untouched.
3. **Secrets & config**: env-only (already true), plus per-env config split.
4. **Output artifacts → S3** (or keep on-disk per deployment volume initially);
   `resume_versions` paths become storage keys.
5. **Gmail OAuth per user** (tokens move from `settings` kv to per-user rows;
   consent screen → production status).

Definition of done: two users on one deployment cannot see each other's data;
all QA gates still pass; friend's instance migrates via script.

### Phase 2 — Auth + invite codes

- **Auth.js (NextAuth)** with email magic-link + Google OAuth. Middleware
  gates every route; API routes derive `user_id` from session, never from input.
- **Invite codes**: `invites` table (code, issuer, uses_left, expires_at).
  Registration requires a valid code → controlled beta, natural referral loop.
- Rate-limit auth endpoints (per-IP) from day one.

### Phase 3 — The LLM job queue (closes audit gaps 1-3)

Replace the in-process mutex with a real queue — **pg-boss** (Postgres-backed,
same pattern as the iOffer Procrastinate story, zero new infra):

- **Producer/consumer**: `POST /api/tailor` enqueues and returns `job_id`;
  workers consume; UI subscribes via SSE keyed by job id (progress events
  persisted so reconnects resume).
- **Retry + exponential backoff** on 429/529/5xx, capped attempts.
- **Dead-letter table** after N failures; surfaced in an admin view; retryable.
- **Idempotency**: job key = `hash(user_id + normalized JD + master version)`.
  Duplicate submission returns the existing job/version — also the cost win.
- **Per-user rate limits & quotas**: N runs/day on free tier, token budget
  tracking per user (the per-call cost log already measures it — aggregate to
  `usage_ledger`).
- **Batching**: coverage judge + critics evaluate one resume — merge into one
  call where prompt structure allows; measure quality drift via eval/ first.

### Phase 4 — Billing

- **Stripe** subscriptions (free tier: X runs/mo; pro: higher quota + PDF
  export + drafts). Webhook → `subscriptions` table → quota middleware.
- Usage-based guardrail: hard monthly token ceiling per user (from
  `usage_ledger`) independent of plan, so a bug can't burn unbounded spend —
  the lesson of the 738s incident, institutionalized.

### Phase 5 — Deploy + load test (the proof)

- **Deploy**: Vercel (app) + Neon/Supabase Postgres + S3, or Fly.io all-in-one.
  Staging + prod. Migrations via drizzle-kit. Health endpoint. Sentry.
- **Load test (k6 or Locust)** against staging with a mock-LLM mode
  (`ANTHROPIC_MOCK=1` returning canned pipeline outputs) so concurrency is
  tested without burning tokens, then a small real-token soak:
  - 20 concurrent users submitting tailor jobs
  - duplicate-JD submissions (assert idempotency: one job, N subscribers)
  - mid-run disconnects (assert abort + no orphaned billing)
  - forced 429s (assert backoff + DLQ, no cascade)
- Every failure found → issue → fix → re-run. Keep the numbers; they are the
  resume metrics.

### Sequencing note

1 → 2 → 3 are strictly ordered. 4 can start once 2 exists. 5 runs continuously
from Phase 3 onward (mock mode makes it cheap). Prompt/QA logic is untouched
throughout — the conservatism gates are product identity, not tech debt.

---

## C. Rules that don't change

- No fabricated resume content, ever — multi-user makes this a trust feature.
- Personal data never in git (per-user isolation extends `profile/`'s job).
- Numbers claimed in `master.json` must trace to logs/measurements in this doc
  or the repo. When a phase ships, add its measured results here first, then
  update `proj9` bullets.
