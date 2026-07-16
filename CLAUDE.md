# CLAUDE.md

Guidance for working in this repo. The project is **Resume Tailor** (`resume-tailor`, v1.0.0): a single-user, local-first Next.js app that does **conservative micro-tuning** of a resume against a job description (JD), with ATS/HR quality gates, application tracking, and Gmail-driven status automation.

## Core principle (read this first)

The baseline resume (`resume.html`) already earns interviews **without** tailoring, so its wording, metrics, density, and layout are **verified assets**. The system makes minimal, surgical edits — it never rewrites a working resume into generic AI prose.

- Baseline is the default; every bullet defaults to its master text. Changes require a JD-cited reason.
- Change budget: at most ~30% of bullets may be reworded/excluded. Exceeding it is a QA **blocker**.
- Diff-first: output is a reviewable change-set, not a fresh document.
- Facts are protected: numbers/metrics must survive verbatim; fabrication is a blocker.
- The `resolve` step **enforces** these guarantees even if the model drifts (keep/reorder forced back to verbatim master text; skills forced to a permutation of master items).

When editing tailoring logic, preserve this conservatism — don't loosen the gates to make output "look better."

## Source-of-truth files

- `profile/master.json` — **content SOT**: bullets, facts, metrics, keywords, bold terms. Text stays in sync with `profile/resume.html`. Validated by Zod (`src/lib/master/schema.ts`) on every load; a malformed edit fails fast.
- `profile/resume.html` + `profile/style.css` — **visual SOT**: DOM structure, layout, print rules. The renderer injects content into this exact structure.

All personal content (the files above plus `profile/character.md`, used by referral drafts) lives in the **git-ignored `profile/` directory** (`src/lib/profile/paths.ts`, overridable via `PROFILE_DIR`) so app code stays mergeable across users. `profile.example/` holds committed templates; `npm run profile:init` scaffolds/migrates. Never hardcode personal data (names, resume text, character traits) in `src/`.

## Architecture: three-pass pipeline

Orchestrated in `src/lib/tailor/pipeline.ts` (`runTailorPipeline`):

1. **Pass 1 — JD Analyzer** (`src/lib/ats/jd-analyzer.ts`, Claude): keywords (must/nice), seniority, role archetype, title suggestion.
2. **Pass 2 — Conservative Tailor** (`src/lib/claude/tailor.ts`, Claude): produces a keep/reorder/reword/exclude diff.
3. **Resolve** (`src/lib/resume/resolve.ts`): enforces verbatim-keep and skills-permutation guarantees.
4. **Render** (`src/lib/resume/render.ts`): SSOT HTML + ATS-debug plain text.
5. **Pass 3 — QA Gate** (`src/lib/ats/validate.ts`, `runQaGate`): aggregates findings from sub-gates; **one blocker fails the gate and blocks PDF export**. Sub-gates:
   - `ats/score.ts` + `ats/format-lint.ts` — keyword coverage / format safety
   - `quality/fact-check.ts` — metric grounding (fabrication = blocker)
   - `quality/diff-check.ts` — change budget / over-tuning
   - `quality/hr-lint.ts` — passive voice, cliché, keyword stuffing
   - `resume/visual-lint.ts` — structure, density, bold fidelity
6. **Persist** to SQLite + write artifacts to `output/resumes/`. **PDF is generated lazily on export** (`src/lib/resume/pdf.ts`, puppeteer) and gated on QA passing.

QA findings use `src/lib/qa/types.ts` — severities `blocker | warning | info`. Only blockers fail the gate.

## Tech stack

- **Next.js 15** App Router (`src/app/`) — pages + API routes. TypeScript + Tailwind.
- **Postgres (Neon)** via **Drizzle ORM** (`src/lib/db/`, node-postgres). Schema in `src/lib/db/schema.ts`; tables auto-create on boot behind a readiness latch (or `npm run db:push`). `DATABASE_URL` must be a postgres:// string. Legacy sqlite data migrates via `npm run db:migrate-data`. **Process roles** (`src/lib/db/conn.ts`): `PROCESS_ROLE=worker` (set by `scripts/worker.mts`) gives the worker its own pool sizing (`DB_POOL_MAX_WORKER`, default 5) and `DATABASE_URL_DIRECT` when set; the web tier defaults to a low pool (`DB_POOL_MAX`, default 3) and should use Neon's `-pooler` URL in deployments. `DB_AUTO_MIGRATE=0` makes the web tier skip ALL DDL (the worker always migrates) so serverless cold starts never race migrations. Solo dev sets none of these.
- **@anthropic-ai/sdk** — **server-side only**; the API key must never reach the browser. Client wrapper: `src/lib/claude/client.ts`. Default model from `ANTHROPIC_MODEL` env, falls back to `claude-sonnet-4-20250514`. `temperature` is intentionally omitted (newer models reject it).
- **googleapis** — Gmail OAuth + read-only polling (`src/lib/gmail/`).
- **puppeteer** — text-based PDF generation from SSOT HTML.
- **pg-boss** (Postgres job queue, roadmap P3) — `src/lib/queue/`. `POST /api/tailor` no longer runs the pipeline inline; it **enqueues** and returns `{jobId, deduped}`. The standalone `npm run worker` process consumes jobs and runs `runTailorPipeline(input, onProgress, userId)` (userId is now explicit — the worker has no request/session). The `tailor_jobs` row is the authoritative job state; `GET /api/tailor/stream?jobId` is a reconnect-safe SSE that tails it. pg-boss owns retry/backoff/dead-letter; `src/lib/queue/config.ts` holds the knobs + the retryable-vs-terminal error classifier. The web tier's pg-boss instance is **send-only** (no supervision/scheduling; migrations only when `DB_AUTO_MIGRATE≠0`) — the worker runs the sole supervised instance. Job writes are idempotent per jobId (worker skips redelivered completed jobs; `resume_versions.job_id` + `usage_ledger.job_id` are unique), aborts are per-job via `runWithAbortSignal` (AsyncLocalStorage in `claude/client.ts`), and one SSE connection is bounded (`QUEUE_SSE_MAX_MS`, default 55s — the client reconnects). **Per-user fairness**: `claimActive` allows one active job per user (advisory-locked; losers re-delivered after `QUEUE_FAIRNESS_DEFER_SEC`), so `QUEUE_WORKER_CONCURRENCY>1` is per-user serial / cross-user parallel (default 1). Run `npm run dev` and `npm run worker` together in dev.
- **stripe** (billing, roadmap P4 — **prepaid credits**, pay-per-use) — `src/lib/billing/*`, **server-only**, OFF unless `STRIPE_SECRET_KEY` is set (billing off → every credit op is a no-op = unlimited solo dev). `packs.ts` is the client-safe credit-pack catalog (one-time `mode:"payment"` checkouts). Wallet in `credits.ts`: available = settled `credit_ledger` − active `credit_holds`; lifecycle per run is `reserve(jobId)` at enqueue (atomic per user via advisory lock; holds `CREDITS_MAX_PER_RUN`) → `settle(jobId, creditsForRun(actualCost))` on completion (capped at the hold; `CREDIT_UNIT_USD` enables variable pricing, default flat) / `release(jobId)` on terminal-fail/cancel/dead-letter, all idempotent per jobId. `enqueueTailor`/`retryJob` call `billing/enforce.assertCanEnqueue(userId, jobId)` = env quotas + `USER_MONTHLY_TOKEN_CEILING` + the credit reservation (broke wallet → HTTP 402). **Credits are granted only inside the signature-verified `/api/billing/webhook`** (raw body; the sole public billing route via an exact-match middleware passthrough), idempotent per Checkout session — never from client input.

## Job Leads module (`src/lib/leads/`)

Button-triggered daily batch (design: `docs/job-feed-research.md`): fetch fresh postings from ATS public APIs (Greenhouse/Lever/Ashby via `lead_sources` registry; `scripts/leads-sources.mts add` verifies tokens) + env-gated aggregators (JSearch full-text, Adzuna snippets → `jd_complete=false`, no one-click tailor). "New" = OUR first-seen, never upstream timestamps; every fetched posting is archived to `job_leads` (tomorrow's dedupe memory) — three dedupe layers: (source, external_id) vs history, `canonical_hash` cross-source (ATS wins), vs the user's `applications`. Scoring: free lexical prefilter (master keywords) → LLM top-N (`lead-score-v1` prompt, mock-aware, usage → ledger) → top-20 ranked picks in `lead_scores` (global leads, per-user scores). Runs on its own pg-boss queue (`leads_refresh`, no retries) so it never blocks tailor jobs; batch is idempotent per user/day (`lead_batches`), `force` re-ranks the day's cumulative pool. `/leads` UI → `/tailor?lead=` prefill closes the loop.

## Data model (`src/lib/db/schema.ts`)

- `applications` — one row per company+role (unique on normalized company+role; re-tailoring bumps a version). Tracks status, `variant` (`baseline` vs `tailored`, for measuring lift), `referralSource`, ATS score, `changeRatio`.
- `resumeVersions` — each tailor run; stores `tailoredResult`, `qaReport`, paths, `qaPassed`, `isFinal`.
- `jdAnalyses` — Pass 1 output per application.
- `statusEvents` — full status-transition timeline; `source` = `manual | gmail | system`.
- `emailEvents` — parsed recruiting emails; `matchState` = `unmatched | matched | auto_applied | needs_review | ignored`.
- `settings` — key/value (e.g. Gmail tokens).
- `tailorJobs` — one row per queued tailor run (roadmap P3): `status` (queued/active/completed/failed/dead/cancelled), `input` snapshot, live `progress`, `result`, `idempotencyKey`, `attempts`, `cancelRequested`. Its `id` is also the pg-boss job id + SSE stream key (a uuid).
- `jobDeadLetter` — retry-exhausted jobs, surfaced in the `/jobs` admin view with manual retry.
- `usageLedger` — append-only per-run token/cost log (roadmap P3). The worker writes one row per completed run; `src/lib/queue/quota.ts` sums the current month for per-user quotas (`USER_MONTHLY_RUN_LIMIT` / `USER_MONTHLY_COST_LIMIT_USD`, both default 0 = unlimited) enforced at enqueue (→ HTTP 429). It's also the source of truth P4 billing reads from.
- `credit_ledger` — append-only signed credit entries (roadmap P4, credit model): `signup_grant`/`purchase`/`adjustment` add, `debit` spends. A `debit` is unique per jobId and a `purchase` unique per Stripe Checkout session id, so retries/redeliveries can't double-charge or double-grant.
- `credit_holds` — active reservations keyed by jobId (placed at enqueue, settled into a debit or released by the worker). Available balance = settled ledger − holds.

Status constants live in the client-safe `src/lib/applications/status-meta.ts` (re-exported from schema). Use those — don't hardcode status strings.

## Conventions

- **Prompts are versioned** under `src/lib/claude/prompts/*-v1.ts`; the pipeline records `promptVersion` on each resume version. Add a new `-vN` file rather than mutating an existing prompt.
- IDs via `newId(prefix)` and normalization via `normalize()` in `src/lib/util/id.ts`.
- Keep client/server boundaries strict: anything touching the Anthropic key, Drizzle, or `node:fs` is server-only.
- `src/lib/` is the logic core (organized by domain: `ats`, `claude`, `quality`, `resume`, `gmail`, `db`, `applications`); `src/components/` and `src/app/` are the UI.

## Commands

```
npm run dev          # dev server → http://localhost:3000
npm run build        # production build
npm run lint
npm run db:push      # sync Drizzle schema (optional; tables auto-create)
npm run db:backup    # WAL-safe binary backup → data/backups/ (keeps last 20)
npm run db:snapshot  # portable JSON snapshot → data/snapshots/
npm run db:checkpoint# fold WAL into app.db
npm run db:restore -- <file>   # restore JSON or binary backup (takes safety backup first)
```

## Data & durability (local-only)

App data lives in Postgres (Neon, `DATABASE_URL`). The legacy `data/app.db` sqlite file is kept only as a migration source/rollback. Generated resumes live in `output/resumes/{YYYY-MM}/{YYYY-MM-DD}/{YYYY-MM-DD}_{Company}_{Role}/` (grouped by month, then day). **All artifact I/O goes through `src/lib/storage/artifacts.ts`** (`writeArtifact`/`readArtifactText`) — local fs by default, S3 when `ARTIFACT_S3_BUCKET` is set (R2/MinIO via `ARTIFACT_S3_ENDPOINT`); never call raw `fs` for artifacts. Both are **git-ignored** — they're local runtime state and must never be committed (`.gitignore` excludes all of `/data/` and `/output/`). Durability: Neon PITR owns physical durability; `npm run db:snapshot` writes portable JSON exports (restore via `npm run db:restore -- <snapshot.json>`).

## Setup notes

Set `ANTHROPIC_MOCK=1` to run the pipeline with canned outputs — no API key, no tokens, no network (the four model calls short-circuit; resolve/render/QA/DB/queue/billing still run for real). Used for free end-to-end smoke + load testing (`scripts/mock-pipeline-smoke.mts`).

Requires `ANTHROPIC_API_KEY` in `.env` (Gmail vars optional until used — `GOOGLE_CLIENT_ID/SECRET`, redirect `http://localhost:3000/api/gmail/callback`). Never commit `.env`.
