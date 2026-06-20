# Tailor Optimization Plan — pass hiring-agent + ATS, truth-first

Use `hiring-agent`'s evaluation mechanism as a **target/objective function** so that, after tailoring, the resume scores higher on **both** (a) a hiring-agent-style rubric critic and (b) ATS keyword coverage — going beyond keyword hits — and the system emits actionable revision suggestions. **Proposal for review — nothing implemented yet.**

## Goal & non-negotiables

- **Real objective:** maximize interview rate. The hiring-agent rubric and ATS score are *proxies*; we optimize them but must not overfit them.
- **Truth-first (hard rule):** every gain comes from **re-selecting and re-framing VERIFIED master content**. Zero fabrication. The existing `fact-check` (metric preservation / no invented numbers) and change-budget (~30%) **blockers remain and gate every loop iteration**, including any re-tailor. The critic is *advisory* and can never override a fact violation.
- Preserve the conservative-tuning core: baseline is the default; `resolve` still forces keep/reorder to verbatim master and skills to a permutation.
- Client/server boundary stays strict (Anthropic key, GitHub token, `node:fs`, Drizzle = server-only). Prompts stay versioned; add `-vN`, never mutate.

## The honest ceiling (must internalize before building)

hiring-agent's score is **dominated by real background**, which tailoring cannot change without lying:

| Category | Max | Tailorable? |
|---|---|---|
| open_source | 35 | **No** — "personal repos ≠ OSS contribution." Can't invent contributions. |
| self_projects | 30 | **Partly** — project *complexity* is fixed, but *selection & framing* (surface architecture/scale/impact, add links) is tailorable. |
| production | 25 | **No** — work/internship history is fixed. |
| technical_skills | 10 | **Partly** — surface breadth that exists in master. |
| bonus / deductions | ±20 | **Partly** — avoid deductions (generic names, missing links, tutorial framing). |

**Conclusion:** tailoring's real levers are **selection** (include the rubric-valued bullets/projects the tailor currently might drop), **framing** (surface complexity/scale/impact/links *within truth*), and **deduction avoidance**. The single biggest interview-rate gain is the **user-facing suggestions channel** — telling AJ which structural gaps to fix in reality (real OSS contributions, live demo links, deeper projects) so the *next* version clears hiring-agent. We are **not** chasing raw score inflation.

Concrete, already in `master.json`: it has an open-source project (Layer5 Meshery) and complex projects (Agentic Film Workflow, BU capstone). If the tailor drops or under-frames these to chase a keyword, it loses rubric points it didn't need to. That's the kind of mistake this plan catches.

## Target architecture (new pipeline)

```
JD ─▶ Pass1 analyze ─▶ Pass2 tailor ─▶ resolve ─▶ render
                                                   │
                          ┌────────────────────────┘
                          ▼
              ┌─ Critic (hiring-agent rubric, LLM)  ─┐
              │  + ATS keyword coverage             │ = combined objective
              └─────────────────────────────────────┘
                          │
          headroom AND within conservatism (budget not maxed)?
                          │ yes
                          ▼
         bounded re-tailor (≤1, truth-guarded feedback) ─▶ resolve ─▶ render ─▶ critic+ATS again
                          │
                          ▼
        QA gate (UNCHANGED blockers: fact-check, budget, format, visual) ── filters every attempt
                          │
                          ▼
        pick best attempt that PASSES QA  ─▶ persist + two-channel output
                                                  ├─ auto-applied tailored resume
                                                  └─ user-facing improvement suggestions
```

The critic is the **objective function**. The loop only **reselects/reframes** verified content. QA blockers are an absolute filter on top of the objective — a higher critic score never survives a fact/budget violation.

## Verified integration facts (read before coding)

- **`runQaGate` is synchronous** (`src/lib/ats/validate.ts`). The critic and the loop live in `pipeline.ts`, **not inside `runQaGate`** — keep it sync, no async ripple.
- **Replay is free & deterministic:** every run saves `tailor_result.json` (`tailorResultSchema`) + `jd_analysis.json` (`jdAnalysisSchema`). Chain: `loadMaster()`→`tailorResultSchema.parse(...)`→`resolveTailor`(sync)→`renderResumeHtml`(async)→`runQaGate`(sync). The critic also runs on the rendered text — so the eval harness can score saved runs with one extra LLM call and no re-tailor.
- **`resolveTailor` matches bullets by `source_id`** against the loaded master → eval cases must **pin a frozen master snapshot** (live `master.json` drifts).
- **`QaFinding`/`QaReport` are duplicated by hand** in `src/lib/qa/types.ts` (server) and `src/lib/ui/types.ts` (client mirror) → any field change edits **both**.
- **Export gating** (`src/app/api/export/route.ts`) keys only on `qaPassed` → advisory critic/GitHub/suggestion output can never accidentally block export.
- **`callStructured<S>({ system, user, schema, model?, maxTokens? }) → { data, usage }`** (`src/lib/claude/client.ts`) — already does Zod-validated structured output with its own 1-retry on invalid JSON. Use it for the critic and the re-tailor. `temperature` is intentionally not forwarded.
- **`tailorResume(master, jdText, analysis)`** builds the prompt via `buildTailorUser({ masterJson, jdText, jdAnalysisJson, priorityHints })`. Feedback injection = add an optional field to `BuildArgs` in a new `tailor-v2` prompt; the existing call path is otherwise unchanged.
- **`_meta.target_roles` = `SDE, SWE, AI Engineer, FDE, FSE`** → adapt the critic rubric to these roles. Do **not** copy hiring-agent's "Software Intern @ HackerRank / GSoC / Hacktoberfest" specifics.
- **Cost:** `pipeline.ts` sums `u1+u2` into `estimateCostUSD`. Critic + re-tailor add token usage → must be added to the sum and surfaced in the result.

---

## W1 — Eval harness (foundation — do first)

Measure the **objective** before changing behavior, and guarantee the loop never cheats.

**New files**
- `eval/fixtures/master/<hash>.json` — frozen copy of current `master.json` (`_meta.last_updated` 2026-06-18, same era as the saved runs → faithful replay).
- `eval/cases/*.json` — per case: `{ name, masterRef, tailorResult, jdAnalysis, expected: { qaPassed, maxBlockers, minAtsScore, mustFindChecks, mustNotFindChecks, minCriticTotal? } }`. Seed: the 4 real `output/resumes/` runs (passing baselines) + adversarial mutations of `tailor_result.json` that trip each blocker (drop a metric → `fact.metric-dropped`; inject a number → `fact.number-fabricated`; reword/exclude >30% → budget blocker).
- `eval/run.mts` (tsx, mirrors `scripts/*.mts` import style) — replays each case, runs `runQaGate` + the W2 critic, writes `eval/results/<ts>.csv` with `case, ats_before, ats_after, critic_before, critic_after, blockers, fabrication_caught, objective_delta`. Exit non-zero on regression. **Determinism note:** deterministic gates (ATS, fact-check, budget) are asserted exactly; the LLM critic is noisy → assert it against a **floor/tolerance** (`minCriticTotal`, ±band), and optionally average N samples, rather than an exact match.

**Edits:** `package.json` → `"eval": "tsx eval/run.mts"`; `.gitignore` → `/eval/results/` (commit `cases/` + `fixtures/`).

**Why first:** it's the regression guard for W4, and the only way to *prove* the loop raises the objective without fabricating. **Effort ~1d. Risk low.**

## W2 — hiring-agent-style critic (the objective function · CORE)

**New files**
- `src/lib/claude/prompts/hiring-critic-v1.ts` — rubric prompt **ported and adapted** from `resume_evaluation_criteria.jinja`. Keep: project-complexity bands, real-world-impact, production/leadership credit, **OSS-verified** rule (personal repos score low), deductions (generic names, missing links, tutorial framing), evidence-required per category, fairness constraints. Drop/replace: intern framing, GSoC/Hacktoberfest/Girl-Script specifics → generalize to `target_roles`.
- `src/lib/ats/hiring-critic.ts` — `scoreWithCritic(resumeText, opts?) → { data, usage }` via `callStructured`. Zod schema mirrors hiring-agent's `EvaluationData`: `scores{ open_source, self_projects, production, technical_skills }` each `{ score, max, evidence (min length 1) }`, `bonus_points`, `deductions`, `key_strengths[1..5]`, `areas_for_improvement[1..5]`.
- **Clamp scores in code** (`min(score, max)`, bonus ≤ 20, total ∈ [-20,120]) exactly like `score.py:print_evaluation_results` — never trust the model's arithmetic.

**Input:** `renderResumeText(resume)` (+ optional GitHub data from W3). **Output:** structured score + evidence + `areas_for_improvement` (feeds W5). **Advisory only — never a blocker.** Versioned (`criticVersion`).

**Borrowed from:** `evaluator.py`, `resume_evaluation_criteria.jinja`, `models.py:EvaluationData`. **Effort ~1–1.5d. Risk medium (LLM drift) → advisory + clamped + eval-tracked.**

## W3 — GitHub claim verification (ground-truth for the critic + suggestions)

Sharpened purpose: give the critic real `open_source` vs `self_project` signal and power "add a link / no verified OSS" suggestions.

**New files**
- `src/lib/github/client.ts` (server-only) — REST wrapper, PAT via `.env` `GITHUB_TOKEN` (read-only; unauth fallback rate-limited 60/hr; **no token → gate skipped, returns `[]`**).
- `src/lib/github/parse-url.ts` — robust `owner/repo` from `github.com/{o}/{r}`, `.git`, `/tree/<branch>/<path>`, `/blob/...`, `null` → skip (don't throw). (`master.json` has a deep-tree URL and a `null`.)
- `src/lib/quality/github-verify.ts` — per project: repo meta + contributors → candidate commit count + `project_type` (≥2 contributors = `open_source`, else `self_project`, per `github.py:225`). Emit `warning` for unverifiable "open-source" claims / missing links; `info` for verified positive signal. **No blockers.**

**Edits:** `pipeline.ts` runs it after the critic (async, try/catch → degrade to skipped); `mergeFindings(report, findings[])` helper in `qa/types.ts` (appends warnings/info, never touches `passed`/`blockers`). Cache under `data/github-cache/<o>_<r>.json` (TTL 7d). Document `GITHUB_TOKEN` in `.env` + README.

**Effort ~1–2d. Risk medium → advisory + graceful skip + cache.**

## W4 — Truth-guarded closed-loop re-tailor (CORE)

This is what actually raises **tailor** quality (vs just measuring it).

**New files**
- `src/lib/claude/prompts/tailor-v2.ts` — **supersedes v1** with an *optional* `feedback` in `BuildArgs` (attempt 1 omits it → byte-for-byte same behavior as v1, so there's one prompt path, not a fork). Same conservative system prompt; when `feedback` is present it adds a "REVISION pass" block: *"Previous attempt scored ATS=X, rubric=Y. Specific gaps: [re-select OSS project P; project Q is missing its live-demo link; bullet B can surface scale/architecture — only if literally true in master]. Improve by RE-SELECTING and RE-FRAMING verified master content ONLY. Do not introduce any fact, number, or claim absent from the master."* `tailorResume` gains an optional `feedback` param and routes through v2.

**Edits to `pipeline.ts`**
1. After attempt-1 tailor → resolve → render → critic + ATS.
2. Compute `objective = wAts*atsScoreNorm + wRubric*criticTotalNorm` (weights in `rubric.ts`).
3. **If** headroom exists (missing must-haves that ARE in master but unselected, or rubric gaps that are reselect/reframe-fixable) **AND** change-budget isn't already near cap → run **one** re-tailor with `feedback` → resolve → render → critic + ATS + `runQaGate` again.
4. **Pick the attempt with the higher objective that ALSO passes QA.** If the re-tailor introduces any blocker (fabrication/budget), **discard it and keep attempt 1.** **Tie-break toward attempt 1** (fewer changes) unless attempt 2 improves the objective by a margin `> ε` — the critic is noisy, so don't churn the resume for sub-noise gains; this also stays true to conservatism. Hard cap: 1 retry.
5. Add both extra calls' usage to `estimateCostUSD`.

`runQaGate` runs unchanged on each attempt — fact/budget/format/visual blockers filter the loop absolutely.

**Cost/latency tradeoff (decision needed):** worst case is now 5 LLM calls (analyze + tailor + critic + re-tailor + critic) vs today's 2 — ~2.5× cost & latency per run. Mitigations: only re-tailor when headroom is detected (step 3 short-circuits), cache the critic on identical rendered text, and keep the `ENABLE_RETAILOR` flag. **Effort ~1.5–2d. Risk medium-high → bounded retry, QA-filtered, eval-guarded.**

## W5 — Two-channel output (the "修改建议")

**Auto-applied:** the better tailored attempt (already persisted via the resume version).

**User-facing suggestions:** structured list = `critic.areas_for_improvement` + W3 GitHub gaps + ATS `missingMustHave` that are **genuinely absent from master** (so they're honest "go change reality" items, not tailor bugs). Each suggestion tagged `kind: "applied" | "tailorable_not_done" | "structural"` and `tailorable: boolean`. This is where most interview-rate value lands — it tells AJ what to actually fix (real OSS, links, project depth) to clear hiring-agent next time.

**Persist:** new nullable JSON column `suggestions` on `resumeVersions` (`src/lib/db/schema.ts`). **UI:** new `SuggestionsPanel` (or a section in `QaPanel.tsx`) grouping by `kind`. **Effort ~1d. Risk low (additive).**

## W6 — Evidence-backed findings + externalized rubric (supporting)

- Add `evidence?: { sourceId?; keyword?; expected?; actual? }` to `QaFinding` in **both** `qa/types.ts` and `ui/types.ts`; backfill emitters (`fact-check`, `diff-check`, `hr-lint`, coverage). `QaPanel` renders a chip when present.
- `src/lib/qa/rubric.ts` — single source for: coverage floor (0.7), ATS weights (0.8/0.2), change budget (0.30), **objective weights `wAts/wRubric`**, critic score caps, hr/visual thresholds. Carries `rubricVersion` + `criticVersion`.
- **DB:** nullable `rubric_version`, `critic_version` columns on `resumeVersions`; `npm run db:backup` then `npm run db:push`. Record them in `pipeline.ts` next to `promptVersion`.

**Verification:** P0 eval before/after must be **identical for the deterministic parts** (pure relocation of thresholds). **Effort ~1d. Risk low.**

---

## Truth-first enforcement (how overfitting/fabrication is prevented)

1. `fact-check` (metric preservation + no invented numbers) stays a **blocker on every attempt**, including re-tailor.
2. Change-budget 30% stays a **blocker** — caps how aggressively the loop reshapes the resume.
3. `resolve` still forces keep/reorder → verbatim master, skills → permutation.
4. The re-tailor prompt explicitly forbids adding non-master facts; the eval harness includes adversarial cases asserting the loop never raises the objective by fabricating (`mustNotFindChecks: ["fact.number-fabricated", ...]` while objective rises).
5. The critic is **advisory** — a high rubric score can never override a fact/budget blocker when picking the best attempt.

## Sequencing (one PR each)

`W1` (harness) → `W2` (critic = objective) → `W3` (GitHub ground-truth) → `W4` (closed loop) → `W5` (suggestions) → `W6` (evidence + rubric polish). W2 and W1 must precede W4 (need a scorer and a regression guard before closing the loop); W3 sharpens W2; W5 consumes W2+W3.

## Cross-cutting rework-avoidance checklist

- Edit `QaFinding`/`QaReport` in **both** type files (W6).
- Never make `runQaGate` async — critic/loop live in `pipeline.ts` (W2/W4).
- Pin a frozen master snapshot per eval case (W1).
- All critic/GitHub/suggestion output is **advisory** — `qaPassed`/export untouched.
- Clamp critic scores in code; don't trust model arithmetic (W2).
- Bound the loop to **1** retry; discard any re-tailor that adds a blocker (W4).
- Add every extra LLM call's usage to `estimateCostUSD` (W2/W4).
- `db:backup` before `db:push` for new columns (W5/W6).
- After each PR: `npm run lint && npm run build && npm run eval`, and assert (a) zero fabrication on the corpus, (b) objective **non-decreasing** vs baseline.

## Review checklist (please confirm before I implement)

- [ ] Objective weights to start with — **50/50** ATS vs rubric, or weight ATS higher initially?
- [ ] Critic model — reuse `DEFAULT_MODEL`, or a stronger model for judging (more cost, steadier scores)?
- [ ] Re-tailor — always-on, or behind a flag (`ENABLE_RETAILOR`, default on) for the first release?
- [ ] `GITHUB_TOKEN` (PAT, read-only) in `.env` acceptable? (W3 skips cleanly without it.)
- [ ] Scope for the first milestone — all of W1–W5, or land W1–W2 (measure + scorer) first to validate the ceiling is worth the loop?
