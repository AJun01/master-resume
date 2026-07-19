# Production Roadmap — Progress Tracker

> Protocol: every dev run STARTS by reading this file and recording the current
> percentage, and ENDS by checking off completed items, recomputing the
> percentage, and appending a session-log row. Percentages come from the
> weighted checklist below — never estimated by feel.

## Overall progress: **83%** — **STAGING 已上线**(ECS Fargate + ALB,health 实测通过)。剩:域名+HTTPS → runbook §4 首启验收(顺带翻正 P2/P3 held 分)→ §6 Stripe → §7 压测记录(→ ~95%)

> ✅ Run #18: **ALL pre-beta hardening (§0–§3) is DONE.** Weighted work
> remaining: P5 staging/prod deploy (5 pts) + running the k6 suite at scale
> (3 pts) + recording results (2 pts), plus AJ's held live-verification
> points (P2 login/invite, P3 queue smoke, P4 Stripe checkout, and the run
> #17-fixed `--db` credits walk — expect 11/11). `npm install` needed since
> run #16 (@aws-sdk/client-s3).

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

> Run #14 replaced the subscription-plan model below with **prepaid credits**
> (see hardening §0 for what shipped). The three items still carry the phase's
> points; their held points now verify against the credit flow (run #14 steps)
> instead of the old plan flow.

- [~] (7, counting 5) Stripe subscriptions + webhook → `subscriptions` table — run #11: `src/lib/billing/*` (plans catalog, Stripe singleton, subscription mirror) + `subscriptions` table; `/api/billing/checkout` (Checkout Session), `/api/billing/webhook` (signature-verified against raw body, mirrors checkout.session.completed + customer.subscription.* → upsert), `/api/billing/portal`, `/billing` pricing page. Billing OFF unless `STRIPE_SECRET_KEY` set (everyone → `local`/unlimited, zero solo-dev impact). Webhook made public in middleware by **exact** path match. Audited (ship, no blockers); fixed W2 (cancel-at-period-end kept paid access). tsc ✓. Held 2 pts pending live Stripe (test keys + `stripe listen` webhook + a real checkout).
- [~] (4, counting 3) Quota middleware by plan — run #11: `billing/enforce.ts` `resolveLimits` = plan limits when billing on, env limits when off; `assertCanEnqueue` gates both `enqueueTailor` and manual `retryJob` (audit W1 fix); `/jobs` + `/billing` show the resolved plan limits. Plan-limit math unit-tested. Final point on a live plan switch changing the enforced cap.
- [~] (4, counting 3) Hard per-user monthly token ceiling — run #11: `USER_MONTHLY_TOKEN_CEILING` (input+output tokens/month) applied in `assertCanEnqueue` **independently of plan** — caps even `local`/unlimited/Pro so a runaway loop can't rack up cost. `isOverTokenCeiling` unit-tested (0 = disabled). Final point on a live ceiling block.

## Phase 5 — Deploy + load test (15 pts)

- [~] (5, counting 4) Staging + prod deploy — **AWS ECS Fargate,CDK 化,STAGING 已上线**(2026-07-10):AJ 执行 `cdk deploy` 成功,ALB `/api/health` 实测 `{ok:true,db:true,queueDepth:0,latencyMs:3}`(与 Neon 同区)。途中修了两个真实问题:`Dockerfile.web` 假设存在 `public/`(仓库没有 → COPY 失败);`Dockerfile.worker` root-COPY 保留宿主 600 权限 + `NODE_ENV=production` 早于 `npm ci` 剪掉 tsx → worker EACCES 秒退触发熔断(修复:全程 node 用户 + `--chown` + `--include=dev`)。剩 1 pt:域名 + HTTPS 后完成 §4 首启验收(OAuth/邀请码/端到端)。
- [x] (3) `ANTHROPIC_MOCK=1` mode — run #12: the four model-backed steps (analyze/tailor/critic/fit) short-circuit to canned typed outputs with realistic canned token usage (so the ledger + quotas still accrue); needs no API key + no network. resolve/render/QA/DB/queue/billing all run for real — an empty canned tailor result makes `resolve` restore the full verified baseline. **Smoke-verified end-to-end** against the real master (`scripts/mock-pipeline-smoke.mts`): 14 bullets, ATS 100, QA passed, changeRatio 0. Unblocks free/safe live verification of the whole system + the load test.
- [~] (5, counting 2) k6/Locust suite: 20 concurrent, duplicate-JD, mid-run disconnect, forced 429 — findings fixed. Run #18 wrote the suite (`scripts/load/k6-tailor.js`: burst/duplicates/disconnect scenarios + 429 counter, thresholds, summary line; runs against `ANTHROPIC_MOCK=1`) and the `/api/health` probe (public exact-match, db ping + queue depth, 200/503). Remaining 3 pts: actually RUN it at scale + fix findings (deploy-time).
- [ ] (2) Measured results recorded in production-roadmap.md §A, then proj9 bullets updated

## Pre-beta architecture hardening (must-fix before launch)

> Added run #13 (planning). Surfaced by moving from subscription-plans to a
> **prepaid credit / pay-per-use** model and by thinking through a stateless AWS
> deploy: connection-pool limits, statelessness across instances, and billing
> correctness. Sequencing: **0 first (tree is red)** → 1 & 2 in parallel → 3.
> None of this changes solo-dev behavior (all guards are default-off).
> Update run #16: §0–§2 DONE; §3 done except per-user queue fairness (needs a
> design pass — pg-boss has no native per-user group concurrency; candidates:
> per-user singleton re-enqueue, or a claim-based dispatcher). Next dev run:
> that, or start P5 deploy.

### 0. Finish the credit-model migration — DONE run #14 (tree green)

The pivot to prepaid credits (`src/lib/billing/credits.ts`, `credit_ledger` +
`credit_holds`, `enforce.assertCanEnqueue(userId, jobId, cost)`) is complete:

- [x] `queue/jobs.ts` `enqueueTailor`: `jobId` generated BEFORE the gate,
  `assertCanEnqueue(userId, jobId)`; insert/send wrapped so any failure after
  `reserve` → `release(jobId)`. Same for `retryJob`. Extra: `requestCancel` of a
  still-**queued** job releases its hold (boss.cancel means the worker never
  sees it); an active job's hold is released by the worker's cancel path. —
  run #14
- [x] `queue/worker.ts`: completion → `settle(jobId)` (best-effort like the
  usage-ledger write — a settle hiccup keeps the hold, never overcharges);
  terminal-fail / cancel (both pre-start and mid-run) → `release(jobId)`;
  dead-letter → `release` inside `moveToDeadLetter`. Retryable failures keep
  the hold on purpose (same jobId re-runs). — run #14
- [x] Subscription-plan layer removed: `billing/subscription.ts`, `plans.ts`,
  and the `/api/billing/portal` route deleted (payment-mode packs have no
  portal); `api/jobs/route.ts` + `api/billing/route.ts` rewritten around
  credit balance (+ env `quotaLimits` for the /jobs header). — run #14
- [x] `api/billing/webhook`: `checkout.session.completed` (payment_status
  `paid`) → `grantPurchase(userId, session.id, credits)` — idempotent per
  session; credits read from server-set session metadata with pack-catalog
  fallback. `checkout` route → `mode:"payment"` packs from `packs.ts`. —
  run #14
- [x] `/billing` UI → balance (available/held) + buy-packs grid + recent
  ledger; tailor page: advisory `canAfford` preflight banner on mount + 402
  handling on submit, both linking to /billing. Routes map
  `InsufficientCreditsError` → **402** (enqueue + manual retry). /jobs header
  shows credits left. — run #14
- [x] `scripts/credits-selftest.mts`: pure math (`availableFrom`, `hasEnough`)
  always; `--db` runs a live reserve→settle / reserve→release / broke-402 /
  double-settle / double-grant ledger walk against DATABASE_URL (throwaway
  user, self-cleaning). Pure part verified ✓; run the `--db` walk locally
  (sandbox has no Neon network). `queue-selftest` re-pointed from plans →
  packs (15/15 ✓). — run #14

### 1. DB pool / connection limits (deploy) — DONE run #15

- [x] Role-aware pools (`db/conn.ts`): `PROCESS_ROLE=worker` set by
  `scripts/worker.mts` before any db import; web pool `DB_POOL_MAX` default 3
  + `idleTimeoutMillis`/`connectionTimeoutMillis` (30s/10s, env-tunable),
  worker `DB_POOL_MAX_WORKER` default 5 and prefers `DATABASE_URL_DIRECT`
  when set (deploy: point web `DATABASE_URL` at the `-pooler` endpoint). —
  run #15
- [x] Web-side pg-boss is now **send-only**: `supervise:false, schedule:false`
  always (no maintenance timers per serverless instance), pool max 2 (worker
  4), `migrate:false` when `DB_AUTO_MIGRATE=0`. The worker runs the full
  supervised instance and always owns migrations. Solo dev unchanged (web
  migrate stays on by default so `npm run dev` alone still bootstraps). —
  run #15
- [x] `ensureSchema` gated by `shouldRunMigrations()`: web tier skips ALL DDL
  when `DB_AUTO_MIGRATE=0` (readiness latch resolves immediately); the worker
  always runs it at boot. One migration owner per deployment, no cold-start
  races. — run #15

### 2. Statelessness across instances (stateless AWS)

- [x] **Artifacts → object storage (S3).** `src/lib/storage/artifacts.ts`
  seam: `ARTIFACT_S3_BUCKET` unset (default) → local fs, byte-identical;
  set → S3 (or R2/MinIO via `ARTIFACT_S3_ENDPOINT`; creds from standard AWS
  env). All 3 write sites (pipeline, save-version, PDF export) + 4 read sites
  (preview, editor GET, rescore, export) rerouted. DB keeps its path strings;
  the S3 key is the path tail under `output/` (cwd-independent, unit-tested).
  New dep `@aws-sdk/client-s3` (lazy-imported; only touched when enabled). —
  run #16
- [x] **Per-job abort, not process-global.** `client.ts` `activeSignal` →
  `AsyncLocalStorage`: the worker wraps each job in
  `runWithAbortSignal(signal, …)` so every model call sees only its own job's
  signal (no signature threading through the pipeline). Unblocks worker
  concurrency > 1 (still gated on §3 per-user fairness before raising it). —
  run #15
- [x] **Idempotent pipeline writes keyed by jobId** — (1) worker `runOne`
  skips redelivered already-`completed` jobs before spending tokens; (2)
  `resume_versions.job_id` (new column, unique) + pipeline upsert-per-jobId
  (redelivery updates the same row, no duplicate version); (3) `usage_ledger`
  unique per jobId (`recordUsage` → conflict no-op; DDL dedupes pre-fix rows
  before creating the index). (Credits already idempotent via `settle`.) —
  run #15
- [x] **Shared rate-limit store.** When `UPSTASH_REDIS_REST_URL/TOKEN` are
  set, the auth-surface window lives in Redis via Upstash's REST API (plain
  fetch → edge-safe, no SDK): INCR + EXPIRE on a per-IP/per-window key, 2s
  timeout, automatic fallback to the per-instance Map on store errors (fail
  open across instances, still capped within each). Default (unset) = the
  original local limiter, now unit-tested (20 pass / 21st blocked). — run #16
- [x] **SSE on serverless.** One connection is now BOUNDED
  (`QUEUE_SSE_MAX_MS`, default 55s; 0 = unbounded for long-lived containers):
  the stream closes cleanly and the EventSource reconnects with the same
  jobId (row = source of truth). Client hardened: any server message resets
  the give-up counter, and a still-queued job now gets an initial `status`
  event so silent connections are impossible. LISTEN/NOTIFY push stays a
  later option. — run #15

### 3. Pay-per-use correctness & fairness

- [x] **Settlement basis: variable, flat by default.** `CREDIT_UNIT_USD` set →
  a run settles at `creditsForRun(actualCostUsd)` = ceil(cost/unit), min 1;
  reserve holds `CREDITS_MAX_PER_RUN` (the max estimate; defaults to
  `CREDITS_PER_RUN` = flat pricing unchanged) and the difference is released
  with the hold at settle. Settle is CAPPED at the reserved amount (the 402
  gate promised no more) — over-cap runs log a warning to raise the estimate.
  Preflight/UI check against the reservation amount. Pure math + cap
  unit-tested. — run #16
- [x] **Atomic reserve.** `reserve()` now runs place-hold-then-check inside a
  transaction holding `pg_advisory_xact_lock(hashtext(userId))` — concurrent
  enqueues for one user serialize across instances/workers, so two can't both
  pass the balance check; an insufficient balance throws and the hold rolls
  back with the transaction. Cross-user reserves stay parallel. — run #16
- [x] **Per-user fairness in the queue.** NOT via pg-boss singleton policy —
  its active-state unique index makes a cross-fetch conflict abort the whole
  fetch batch (23505, unhandled) and starve other users. Instead an app-level
  **claim gate**: `claimActive(jobId, userId)` atomically activates a job only
  if the user has no other active job (per-user advisory lock, same pattern as
  the credit reserve; self re-claim allowed for pg-boss retries); losers are
  re-delivered after a jittered `QUEUE_FAIRNESS_DEFER_SEC` (15s) while the row
  stays `queued`. Worker batch now runs `Promise.allSettled` with per-job
  `boss.fail` (one bad job can't fail batch-mates); `QUEUE_WORKER_CONCURRENCY`
  default stays 1. Verified against a real local Postgres: 7/7 incl. the
  concurrent-claim race. — run #18

## Session log

| # | Date | Start % | End % | Did |
|---|---|---|---|---|
| 29 | 2026-07-16 | 83% | 83% | Sandbox Print 改两段式(传统打印对话框流):POST /api/sandbox/print 只渲染返回 PDF 字节(带 X-Page-Count/X-File-Name 头,不落盘)→ 右侧 blob 预览 + 琥珀色确认栏(显示目标文件名与页数,>1 页带 ⚠)→ **PUT 回传预览的同一份字节**落盘当日命名文件(魔数校验 %PDF;所见即所得,零二次渲染漂移)。编辑内容会自动作废未确认的预览(防陈旧预览误导);blob URL 全路径 revoke 防泄漏。tsc ✓,sandbox 自测 7/7 ✓。 |
| 28 | 2026-07-16 | 83% | 83% | 内容运维:Backlot 战伤入库(AJ 口述原料)。master.json `proj1_b3` 重写为架构叙事(串行 ReAct 状态机 → Redis pub/sub roundtable 的起源、单发 task agent、场控受用户关键词管理、canonical JSON bible 作 SSOT),文本收紧至 271 字符并**同步 profile/resume.html**(SOT 同步规则);新增 `proj1_b7` HITL 事故 bullet(agents 集体决定毁灭性重写、一条 operator 指令经共享总线全体刹停 + ToolGate 硬门)——`default_include:false` + 登记 `extended_bullet_ids`,baseline 密度零扰动,agentic JD 时由 tailor 流程按需调用。zod 校验 ✓(7 bullets,b7 extended)。决策:手改简历项目区维持 Resume Tailor 不换(战伤密度 + 与 iOffer 工作区互补 + 活系统),Backlot 定位为 agentic JD 的条件替换。 |
| 27 | 2026-07-16 | 83% | 83% | **手动 application 板块**(roadmap 外,配合 /sandbox 手改流程):`/applications/new` 传统表单(公司/职位/状态/投递日期/渠道/URL/备注/可选 JD,无 tailor 无分数),POST `/api/applications` 落同一张 applications 表,`variant='manual'`(status-meta 新增 APPLICATION_VARIANTS + VARIANT_META,client-safe);撞 per-user company+role 唯一约束返回 409 并附 existingId(UI 直接给"打开已有申请"链接);statusEvents 记 source=manual;状态下拉排除 pipeline 专属的 pre 阶段。UI 打标:新 VariantBadge 组件(Manual=琥珀色),applications 列表 variant 列由裸文本改 badge + "Add Manual" 入口按钮,详情页标题旁加 badge。**lift 分析零污染**:board 的 vstat 按 variant 精确过滤,manual 既非实验组也非对照组,天然排除在 tailored-vs-baseline 对比外(这正是当初设 variant 字段留下的缝)。tsc ✓,全部自测 ✓(queue 17/17、leads 7/7、sandbox 7/7)。 |
| 26 | 2026-07-16 | 83% | 83% | **新页面(roadmap 外):/sandbox 手动 tailor 工作台**(本地专属功能,部署环境自动降级为提示页)。编辑真实的 `~/Desktop/Resume/Resume_Yujun Liu/resume.html`(保存留 .bak),右侧 300ms debounce 实时预览(style.css 内联进 srcdoc);顶部版本条列出 `Resume_Yujun_Liu_<M.D[.YY]>.pdf` 全部手动版本(解析容忍 `10:7` 冒号变体与无年份后缀→mtime 推年;非同名简历忽略),点击即在右侧预览该 PDF;**Print 按钮**用现有 puppeteer htmlToPdf 渲染当前编辑内容,按惯例自动命名 `Resume_Yujun_Liu_7.16.26.pdf` 落盘 Resume 文件夹(当日重打覆盖)并立即预览。文件伺服路由带 allow-list 防穿越。新纯函数自测 sandbox-selftest 7/7;**真实 Resume 文件夹只读验证**列出 13 个版本并抓出一个年份推断 bug(冒号变体走了当前年)当场修复。tsc ✓。 |
| 25 | 2026-07-15 | 83% | 83% | **新模块(roadmap 外):Job Leads MVP 代码完成**(设计=docs/job-feed-research.md)。四张表(lead_sources/job_leads/lead_scores/lead_batches,job_leads 为全局去重记忆、打分 per-user);适配器 ×5(GH 列表/详情分离+selective fetch、Lever、Ashby 官方公开 API;JSearch/Adzuna env 门控,Adzuna 强制 jd_complete=false);词法预筛(masterKeywords ∪,免费全量)→ LLM top-50(lead-score-v1 prompt,profileSummary 走 prompt cache,mock 支持,usage 入 ledger)→ comparePicks(llm 降序、epsilon 平手取最新)→ 精选 20;三层去重(source+external_id 撞历史 / canonical_hash 跨源合并 ATS 优先 / 撞 applications);独立 pg-boss 队列 leads_refresh(retryLimit 0,不挡 tailor);批次按 user+day 幂等,force 重跑在当日累积池上重排名;API ×2 + /leads UI(轮询进度、卡片、dismiss)+ /tailor?lead= 预填闭环(enqueue 成功回写 tailored);scripts/leads-sources.mts(add 先验证 token)。新自测 scripts/leads-selftest.mts 7/7(mock fetch 固定 fixture 回归适配器解析)。tsc ✓,全部旧自测 ✓。待 AJ:加公司源 + 首次真实批次。 |
| 24 | 2026-07-10 | 83% | 83% | 开关机闭环实测 + 一个 CDK 修复。`cdk destroy` 两次撞 aws-cdk#19275(CFN 并行删除时 CapacityProviderAssociations 早于排水中的服务 → in use);根因:该关联资源由 CDK 内部 Aspect 在 synth 期创建,构造期 find 不到——修复为自建 Aspect(priority 40000,晚于内部 mutating aspect 的两种优先级制度)给两个 service 的 L1 挂 DependsOn,synth 验证 DependsOn 已落模板。旧栈用 CLI 补刀删净(delete-stack 重试即成),`elbv2`/`ecs list-clusters` 双确认空,账单归零。另:staging 期间发现 stack 输出 AppUrl 占位符误导(AJ 打开 PENDING-ALB-DNS)→ 无域名时改为 addEnvironment 注入 ALB 真实 DNS。runbook 排查表补 DELETE_FAILED 处方。题外:帮 AJ 从 master.json 提取 iOffer 22 条 bullets 按 Amazon LP 归类成 BQ 挖矿底稿(profile/bq-amazon-lp.md,git-ignored)。下次:注册域名 → `cdk deploy -c domain -c zone` → runbook §4 验收。 |
| 23 | 2026-07-10 | 81% | 83% | **STAGING 上线**。AJ 全程执行:aws CLI(cdk-deployer/AdminAccess/us-east-1)→ bootstrap → 6 条 SSM → 制品桶 → `cdk deploy` 成功(444s)。ALB health 实测 `{ok:true,db:true,queueDepth:0,latencyMs:3}`。部署途中修复三个实际问题:①`Dockerfile.web` COPY 不存在的 `public/`;②`Dockerfile.worker` root-COPY 保留宿主 600 权限位 → node 用户 EACCES 秒退 → 熔断触发(全程 node 用户 + `--chown=node:node` 修复);③同文件 `NODE_ENV=production` 置于 `npm ci` 前剪掉了 devDeps 的 tsx(改 `--include=dev` + 后置 ENV);另:CFN 回滚一度卡 capacity-provider-in-use,destroy 重来即净。AJ 本地 .env 误改(DATABASE_URL 改名 POOLED)也已复原。下一步:域名+HTTPS → §4 验收。**记住不用时 `cdk destroy`(~$0.9/天在走表)**。 |
| 22 | 2026-07-10 | 81% | 81% | 运维小补:worker **队列深度心跳**(`[worker] depth queued=N active=M` 每 60s 一行,`QUEUE_DEPTH_LOG_SEC` 可调/关,unref 不阻塞 drain,首行兼作 boot 存活信号)——`logs tail` 肉眼可见积压,同时是 CloudWatch metric filter 的稳定锚点(runbook §8 补挂法)。顺手修复:根 tsconfig 未排除 `infra/` 导致 tsc 扫 aws-cdk-lib 类型直接 OOM(exclude 加 infra)。tsc ✓,自测 17/17 ✓。AJ 侧:SSM 6 参数已灌、us-east-1 已 bootstrap,待建桶 + 首次 deploy。 |
| 21 | 2026-07-10 | 81% | 81% | 开关机模式(AJ 对固定月费敏感,用法是"朋友要用才上线"):**S3 桶移出 stack**(`fromBucketName`,固定名 `resume-tailor-artifacts-<账号>`,runbook §2a 手建一次)——此前桶在栈内自动命名,destroy→deploy 会换桶导致老制品失联,是个真 bug;现在常驻状态(Neon/S3/SSM/Route53)全部栈外,`cdk destroy`=$0 且无损,重新 deploy ~10 分钟可用。**Fargate Spot 默认开**(`-c ondemand=1` 退回):worker 天生抗中断(重投递+幂等+成功才结算),web 被回收几十秒自愈;开机月费 ~$44 → **~$25**(ALB $16.5 是地板)。synth 验证 ✓(栈内桶 0、双服务 CapacityProviderStrategy=FARGATE_SPOT)。runbook §5 增开关机命令表。AJ 侧进度:aws CLI 已通(cdk-deployer,AdministratorAccess,region 已切 us-east-1),us-east-1 待 bootstrap。 |
| 20 | 2026-07-10 | 81% | 81% | 部署改 **CDK**(AJ 要求,替代 run #19 的手工 CLI 流):新 `infra/` 独立 npm 包,单 stack(`infra/bin/app.ts`)= S3 桶 + VPC(纯 public 子网省 NAT ~$32/月)+ ECS 集群 + worker(先起、拥有迁移)+ web(ALB、`/api/health` 健康检查、零停机 min100/max200)+ `DockerImageAsset` 自动构建推送两镜像(ECR 免手建)。Secrets 全走 SSM SecureString 引用(memoize 防 construct 撞名),**Stripe 注入用 `-c stripe=1` 开关**(消灭了 run #19 的占位符陷阱);`-c domain/zone` 自动 ACM 证书 + Route53 记录,`-c mock=1` 一键压测模式,`-c concurrency` 调 worker 并发。`cdk synth` 沙盒验证 ✓(模板资源清点正确:2 服务/2 任务定义/ALB/S3;无域名时无证书资源)。删除 `deploy/ecs-task-*.json`;runbook 重写为 CDK 流(§0–§8);.gitignore/.dockerignore 补 infra。AJ 手上的命令从 ~30 条缩到:7 条 SSM + `cdk bootstrap` + `cdk deploy`。 |
| 19 | 2026-07-10 | 79% | 81% | P5 deploy artifacts(平台定为 AWS,AJ 选择):ECS Fargate 双服务架构(App Runner 因响应缓冲会废掉 SSE 而被否)。产出:`Dockerfile.web`(multi-stage standalone,运行时 apt chromium + `PUPPETEER_EXECUTABLE_PATH`,构建期用占位 DATABASE_URL 防误连)、`Dockerfile.worker`(tsx 常驻、跳过 chromium 下载)、`.dockerignore`、`deploy/ecs-task-*.json`(SSM SecureString 注入 secrets;S3 走 task role 免 AK/SK;web 带 `DB_AUTO_MIGRATE=0`+`DB_POOL_MAX=3`,worker 带 `DATABASE_URL_DIRECT`+并发 2)、`next.config` `output:"standalone"`、`docs/deploy-runbook.md`(§0 本地预检 → §11 上线开关,含 Stripe 占位符陷阱警告:非空即 billingEnabled)。生产构建沙盒实测通过(Compiled ✓ 18/18 pages ✓ standalone/server.js ✓;首次被沙盒内存杀掉,限 heap 2.5G 后过)。 |
| 18 | 2026-07-10 | 77% | 79% | Hardening §3 CLOSED + P5 prep. **Per-user queue fairness**: rejected pg-boss singleton policy (cross-fetch 23505 aborts whole fetch batches → starvation); app-level `claimActive` claim gate instead (advisory-locked one-active-per-user, self re-claim for retries, terminal states unblock) + jittered deferral re-delivery (`QUEUE_FAIRNESS_DEFER_SEC` 15s, row stays queued); worker batch → `Promise.allSettled` + per-job `boss.fail` so `QUEUE_WORKER_CONCURRENCY>1` is now fully safe (default still 1). Verified on a real embedded Postgres: claim-gate 7/7 incl. concurrent-claim race. **P5 prep**: `/api/health` probe (public exact-match, db ping + queue depth, 200/503) and the k6 suite (`scripts/load/k6-tailor.js`: burst/duplicates/disconnect + 429 counter + thresholds) ready to run against mock mode at deploy time (+2 pts of the 5-pt load-test item). tsc ✓, queue self-test 17/17 ✓. |
| 17 | 2026-07-10 | 77% | 77% | **Bugfix: drizzle transactions were not transactions.** AJ's `--db` walk failed at reserve→release (orphan hold). Root cause: the readiness-gated pool wrapper was a plain object literal cast to `Pool`, and drizzle's node-postgres driver picks its transaction strategy via `client instanceof Pool` — false → BEGIN/statements/COMMIT each went through `pool.query()` on potentially DIFFERENT connections (statements could escape, or never commit, their transaction; run #16's `Promise.all` inside `reserve()` surfaced it). This latently affected EVERY `db.transaction` (settle, reserve). Fix: the gate is now a Proxy over the real Pool instance (prototype chain intact → instanceof passes → drizzle checks out one dedicated client per tx and releases it in finally). Also added `DB_SSL=0` (local/test Postgres without TLS). Verified against a real local Postgres (embedded, in-sandbox): full `--db` walk 11/11 ×4 runs, incl. the previously failing step. tsc ✓, queue 17/17 ✓. |
| 16 | 2026-07-09 | 77% | 77% | Hardening §2 finished + §3 mostly: **S3 artifact seam** (`storage/artifacts.ts`, `ARTIFACT_S3_BUCKET` gated, R2/MinIO via endpoint override, 3 write + 4 read sites rerouted, cwd-independent keys, new dep `@aws-sdk/client-s3` → `npm install`); **shared rate limit** (Upstash REST fixed window, edge-safe fetch, local-Map fallback + unit test); **atomic reserve** (per-user `pg_advisory_xact_lock` around hold+check, rollback on insufficient); **variable settle** (`CREDIT_UNIT_USD` → ceil(cost/unit) min 1, reserve `CREDITS_MAX_PER_RUN`, settle capped at the hold; flat default unchanged). §3 remaining: per-user queue fairness. tsc ✓, queue self-test 17/17 ✓, credits self-test 3 pure groups ✓ (+ settle-cap step added to the `--db` walk). % unchanged (unweighted hardening). |
| 15 | 2026-07-09 | 77% | 77% | AJ verified run #14's `--db` ledger walk ✓ (Stripe/queue live checks still pending → held points unchanged). Hardening §1 DONE: role-aware pools (`PROCESS_ROLE=worker`, web max 3 + idle/connect timeouts, worker max 5 + `DATABASE_URL_DIRECT`), web pg-boss send-only (`supervise/schedule:false`, max 2, `migrate:false` under `DB_AUTO_MIGRATE=0`), `ensureSchema` skipped on the web tier under the same flag (worker always migrates). §2 mostly DONE: per-job abort via AsyncLocalStorage (`runWithAbortSignal`); idempotent writes keyed by jobId (worker skips redelivered completed jobs; `resume_versions.job_id` unique + upsert; `usage_ledger` unique per jobId with pre-index dedupe); SSE bounded (`QUEUE_SSE_MAX_MS` 55s default, clean close + auto-reconnect, client resets its give-up counter on any message, initial `status` event for queued jobs). Remaining §2: S3 artifacts, shared rate-limit store. Solo-dev behavior unchanged throughout (all knobs default to today's behavior). tsc ✓, queue self-test 15/15 ✓, credits self-test ✓. |
| 14 | 2026-07-09 | 77% | 77% | Hardening §0 DONE — credit-model migration finished, tree green. `enqueueTailor`/`retryJob` gate with jobId-keyed `assertCanEnqueue` + release-on-failure; worker settles on completion, releases on terminal-fail/cancel/DLQ (retryable keeps the hold — same jobId re-runs); queued-job cancel releases its hold. Deleted `billing/subscription.ts`/`plans.ts`/portal route; `/api/billing` + `/api/jobs` now serve credit balance; checkout → one-time `mode:"payment"` packs; webhook → idempotent `grantPurchase` per session (server-set metadata); `/billing` rebuilt (balance/packs/ledger); tailor page canAfford preflight + 402 top-up banner; routes map InsufficientCreditsError → 402. New `scripts/credits-selftest.mts` (pure ✓; `--db` ledger walk for AJ). queue-selftest re-pointed plans→packs (15/15 ✓). CLAUDE.md updated. tsc ✓. % unchanged (§0 is unweighted hardening); P4 held points now verify against the credit flow. |
| 1 | 2026-07-05 | 0% | 5% | Tracker created. P1 groundwork: `users` table + local-user bootstrap in ensureSchema (idempotent), `user_id` on applications/email_events + backfill (32/88 rows), `currentUserId()` seam in `src/lib/auth/current-user.ts`, new inserts tagged (pipeline + gmail sync ×2). tsc ✓, migration verified on live DB. |
| 2 | 2026-07-05 | 5% | 10% | PG port code-complete: schema → pg-core (same table/column names; jsonb/boolean/timestamptz), db client → pg Pool with schema-readiness latch on every query, backups → JSON snapshots only (Neon PITR owns physical durability), `scripts/migrate-to-postgres.mts` (idempotent, count-verified, sqlite kept as rollback), scripts get .env loader, drizzle.config → postgresql, deps pg/@types/pg, CLAUDE.md updated. tsc ✓. **Blocked on AJ**: Neon `DATABASE_URL` into `.env`, then `npm run db:migrate-data` + `npm run dev`. |
| 3 | 2026-07-05 | 11% | 16% | Profile per-user storage: store abstraction with dual backend, user_profiles table + DDL, loadMaster(userId?)/loadStyleCss(userId?) per-user caches, draft route character via store, profile-push script. tsc ✓. Local behavior byte-identical (dir backend). |
| 4 | 2026-07-05 | 16% | 19% | user_id scoping sweep across routes/pages/libs (subagent-executed, independently audited: 10/10 applications sites + 6/6 emailEvents sites clean), per-user unique index migration in ensureSchema. tsc ✓. |
| 5 | 2026-07-05 | 19% | 25% | Phase 1 closed: per-user artifact paths (legacy layout preserved for local user) + per-user settings namespace with legacy fallback (gmail token survives without re-auth). tsc ✓. |
| 6 | 2026-07-05 | 25% | 36% | P2 core via fresh-context subagent, audited: Auth.js v5 (Google-only, JWT, edge-safe split config, disabled-by-default until AUTH_SECRET set), invites with atomic redemption, signin page, sign-out header, invite:create script. tsc ✓, security spot-checks ✓. |
| 7 | 2026-07-05 | 36% | 40% | Auth-surface rate limiting: three-layer middleware (rate limit → solo-dev pass-through → session gate), matcher widened to cover /api/auth + /signin. tsc ✓, limiter behavior verified via compiled unit test. |
| 8 | 2026-07-05 | 40% | 43% | Account page via subagent, audited (currentUserId scoping + masterSchema gate confirmed): profile editor UI, dual-backend saves, cache invalidation. tsc ✓. P2 code-complete. |
| 9 | 2026-07-08 | 43% | 60% | P3 reliability core (items 1–4) code-complete: pg-boss v10 queue (`src/lib/queue/*`) + standalone `npm run worker`; tailor flow moved off the inline request onto enqueue→worker→reconnect-safe SSE tailing the `tailor_jobs` row; new `tailor_jobs` + `job_dead_letter` tables (schema + ensureSchema DDL); pipeline threads explicit `userId`; retry/backoff with a retryable-vs-terminal classifier; dead-letter routing + `/jobs` admin view + manual retry; content-hash idempotency dedupe. Fresh-context audit found+fixed a blocker (pg-boss requires a uuid job id) and a warning (fire-and-forget progress reporter → made the reporter awaited). tsc ✓, queue self-test 9/9 ✓. Held 3 pts pending AJ's live worker smoke test. |
| 13 | 2026-07-09 | 77% | 77% | Planning run (no score change). Architecture review for a stateless AWS deploy + the in-flight pivot from subscription plans → **prepaid credits** (`billing/credits.ts` + `credit_ledger`/`credit_holds` landed; enforce.ts rewritten). Wrote the "Pre-beta architecture hardening" plan: finish the credit migration (tree is currently red — 6 dangling refs), DB pool/connection limits (Neon pooler + send-only pg-boss in the web tier), statelessness across instances (S3 artifacts, per-job abort, idempotent writes, shared rate-limit store, bounded SSE), and pay-per-use correctness (variable settle, atomic reserve, per-user queue fairness). No code shipped this run. |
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

## AJ verification steps for run #18 — fairness + P5 prep

1. Normal single-user flow unchanged (concurrency default 1): tailor once,
   all as before. Worker log line to look for on a busy user:
   `deferred ~15s — user already has an active run`.
2. Optional fairness demo: set `QUEUE_WORKER_CONCURRENCY=3`, enqueue 2+ jobs
   quickly (different JDs) → they run one-at-a-time for you (deferral lines in
   the worker log), while a second signed-in user's job would interleave.
3. `curl localhost:3000/api/health` → `{ok:true, db:true, queueDepth:…}`.
4. Load test (when ready; free): `ANTHROPIC_MOCK=1` on dev+worker, then
   `k6 run scripts/load/k6-tailor.js` (install k6 via brew). For the 429
   scenario: restart dev with `USER_MONTHLY_RUN_LIMIT=5` and `-e FORCE_429=1`.

## AJ verification steps for run #16 — S3/limits/credits hardening

1. `npm install` (adds `@aws-sdk/client-s3`).
2. Everything defaults off — a normal tailor run + preview + PDF export should
   behave exactly as before (artifacts on local disk).
3. Credits walk (extended): `npx tsx scripts/credits-selftest.mts --db` —
   now 11 groups incl. the settle-cap step. (Your first run of this caught a
   real transaction bug — fixed in run #17; re-run should be 11/11.)
4. Optional S3 dry-run (needs an AWS/R2 bucket): set `ARTIFACT_S3_BUCKET` (+
   `AWS_REGION`/creds, or `ARTIFACT_S3_ENDPOINT` for R2/MinIO) in `.env` for
   BOTH `npm run dev` and `npm run worker` → tailor → preview/export should
   read from the bucket (local `output/` stays empty for that run).
5. Optional shared limiter: set `UPSTASH_REDIS_REST_URL/TOKEN` → hammer
   `/signin` 21× from one IP → 429; the count survives a dev-server restart
   (proof it's not the in-memory Map).

## AJ verification steps for run #15 — hardening §1/§2 (quick)

Everything defaults to today's behavior; the quickest confidence check:

1. `npm run dev` + `npm run worker` → tailor a JD (or `ANTHROPIC_MOCK=1`) →
   run completes exactly as before. The worker log should still say
   `ready — waiting for jobs`.
2. Watch the tailor page through a run longer than ~55s: the stepper should
   survive the (now routine) mid-run SSE reconnects without an error banner.
3. Mid-run **cancel** still stops the run (per-job abort path).
4. Optional deploy-mode dry-run: restart dev with `DB_AUTO_MIGRATE=0` → app
   still works (tables already exist; web tier just skips DDL).

## AJ verification steps for run #14 — prepaid credits (supersedes the run #11 steps)

Billing stays OFF (and the app unchanged) until you set Stripe env. To verify:

1. Ledger walk without Stripe: `npx tsx scripts/credits-selftest.mts --db`
   (needs `DATABASE_URL`; uses a dummy Stripe key + throwaway user, cleans up).
   Expect 8 groups ✓ incl. reserve→settle, reserve→release, broke-402,
   double-settle and double-grant idempotency.
2. `.env`: `STRIPE_SECRET_KEY=sk_test_…`, `STRIPE_WEBHOOK_SECRET=whsec_…`
   (from `stripe listen`), `STRIPE_PRICE_PACK_STARTER=price_…` and/or
   `STRIPE_PRICE_PACK_PLUS=price_…` (**one-time** test prices, not recurring),
   optional `APP_URL`, `SIGNUP_FREE_CREDITS` (default 10), `CREDITS_PER_RUN`
   (default 1).
3. `stripe listen --forward-to localhost:3000/api/billing/webhook` in a terminal.
4. `/billing` → shows balance (signup grant appears on first view) + pack
   cards → **Buy** → Stripe test checkout (card `4242…`, one-time payment) →
   back to `/billing?checkout=success`; the webhook grants the credits —
   confirm a `purchase` row in the ledger table and the higher balance.
5. Tailor a JD (with `npm run worker` running) → job completes → `/billing`
   shows a `Tailor run` debit; `/jobs` header shows credits left. Cancel or
   force-fail a run → **no** debit (hold released).
6. **402 path**: set `CREDITS_PER_RUN` above your balance (or spend it down) →
   the tailor page shows the top-up banner and a submit returns **402** with a
   Billing link. Cheap alternative: `ANTHROPIC_MOCK=1` runs the whole chain
   for free.
7. The hard token ceiling (`USER_MONTHLY_TOKEN_CEILING`) still works without
   Stripe — it reads `usage_ledger` and returns **429** (429 = quota/ceiling,
   402 = out of credits).

## Decisions

- **Queue fairness: app-level claim gate, not pg-boss singleton policy** (run
  #18). pg-boss v10 enforces singleton-per-key with a unique index on the
  active state, and its fetch UPDATE has no conflict handling — one user's
  active job makes any batch containing their next job abort wholesale
  (23505), starving other users in that batch. The claim gate keeps the queue
  `standard`, decides at OUR row level (advisory lock per user, the same
  pattern as credit reserve), and defers losers with jitter. Deferral sends a
  FRESH pg-boss delivery (row id ≠ pg-boss id for deferred hops) — boss.cancel
  may miss those, but cooperative cancel (the flag checked at claim time)
  still stops them.
- **Gated pool must stay `instanceof Pool`** (run #17). drizzle's node-postgres
  driver branches on `client instanceof Pool` to run a transaction on ONE
  dedicated client; any wrapper around the pool must preserve the prototype
  chain (we use a Proxy over the real instance). Rule going forward: never
  hand drizzle a hand-rolled object that merely *shape-matches* Pool.
- **Artifact storage: path-derived S3 keys, not a schema change** (run #16).
  The DB keeps its absolute path strings; the S3 key is the stable tail under
  `output/` — identical across instances regardless of cwd, zero migration,
  and the fs backend stays byte-identical for solo dev. `writeArtifact`/
  `readArtifactText` are the only artifact I/O primitives now; don't add raw
  `fs` calls for artifacts.
- **Settle cap = the reservation** (run #16). Under variable pricing a run
  charges min(actual, reserved): the 402 gate promised the user the hold was
  the worst case, so an under-estimated `CREDITS_MAX_PER_RUN` is the
  operator's loss (logged), never a surprise negative balance.
- **Atomic reserve via advisory lock, not a wallet row** (run #16). Balance is
  derived (SUM of ledger − holds), so there's no natural row to `FOR UPDATE`;
  `pg_advisory_xact_lock(hashtext(userId))` serializes per-user reserves with
  no schema change and transaction-scoped cleanup.
- **Process roles via `PROCESS_ROLE=worker`** (run #15). One env flag, set by
  `scripts/worker.mts` before any import, drives pool sizing, direct-vs-pooled
  URL choice, pg-boss supervision, and migration ownership. Deployment recipe:
  web tier gets the `-pooler` URL in `DATABASE_URL` + `DB_AUTO_MIGRATE=0`;
  worker gets `DATABASE_URL_DIRECT` and owns all DDL. Solo dev sets nothing.
- **Per-job abort: AsyncLocalStorage, not a jobId Map** (run #15). The signal
  rides the async context (`runWithAbortSignal`), so the pipeline and model
  calls need no jobId threading, and it's structurally impossible to abort a
  neighbor job. Worker concurrency stays 1 until §3's per-user fairness.
- **SSE: bounded connection + reconnect, not LISTEN/NOTIFY** (run #15). The
  row-tailing design was already reconnect-safe, so capping one connection at
  `QUEUE_SSE_MAX_MS` (55s) makes it serverless-compatible with ~10 lines; push
  can come later without changing the client contract.
- **Billing model: prepaid credits, not subscriptions** (runs #13–14). One-time
  Stripe `mode:"payment"` credit packs (`packs.ts`); wallet = append-only
  `credit_ledger` − active `credit_holds`. Per run: `reserve(jobId)` at enqueue
  → `settle(jobId)` on completion / `release(jobId)` otherwise — every step
  idempotent per jobId, so pg-boss retries can't double-charge and webhook
  redeliveries can't double-grant (unique indexes on `job_id` + Stripe session
  id enforce this in the DB, not just in code). Broke wallet → HTTP 402 (429
  stays quota/ceiling). Retryable failures deliberately KEEP the hold (the same
  jobId will re-run; DLQ releases it). Settle-on-completion is best-effort by
  design: a hiccup leaves a visible hold (conservative) rather than failing a
  finished job. Signup grant (`SIGNUP_FREE_CREDITS`, default 10) materializes
  idempotently on first wallet touch. Known §3 follow-ups unchanged: flat
  `CREDITS_PER_RUN` for now (variable settle later), optimistic reserve needs
  an atomic guard before multi-worker concurrency.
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
