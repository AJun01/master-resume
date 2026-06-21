import type { Master } from "../master/schema";
import { allBullets } from "../master/validate";
import { hasKeyword } from "../ats/score";

/**
 * The combined optimization objective for tailoring: ATS keyword coverage
 * blended with the hiring-agent-style rubric critic. Both terms are normalized
 * to 0..1 so the weighted sum is comparable across runs.
 *
 * Weights are tunable via env (default 50/50). This is a thin standalone module
 * now; the full rubric/threshold externalization is W6.
 */
export const OBJECTIVE_WEIGHTS = {
  ats: clamp01(numEnv("OBJECTIVE_W_ATS", 0.35)),
  rubric: clamp01(numEnv("OBJECTIVE_W_RUBRIC", 0.2)),
  // Fit (emphasis alignment to THIS JD) carries the most weight — it's the
  // signal that catches "right keywords, wrong emphasis".
  fit: clamp01(numEnv("OBJECTIVE_W_FIT", 0.45)),
};

/** Minimum objective gain (0..1) required to prefer a re-tailored attempt. */
export const OBJECTIVE_EPSILON = numEnv("OBJECTIVE_EPSILON", 0.01);

/**
 * Re-tailor gating. We only pay for a second (expensive) tailor pass when it can
 * actually help — i.e. relevant evidence exists in the master but wasn't
 * surfaced. We skip it when:
 *  - too many core must-haves are genuinely ABSENT from the master (structural
 *    mismatch — the role just isn't a fit; re-tailoring can't conjure skills);
 *  - fit is already high enough (good enough; don't churn).
 */
export const RETAILOR_STRUCTURAL_MISMATCH = numEnv(
  "RETAILOR_STRUCTURAL_MISMATCH",
  0.4,
);
export const RETAILOR_FIT_CEILING = numEnv("RETAILOR_FIT_CEILING", 0.85);

/** Feature flags (default ON; set to "0" to disable). */
export const ENABLE_CRITIC = process.env.ENABLE_CRITIC !== "0";
export const ENABLE_FIT_CRITIC = process.env.ENABLE_FIT_CRITIC !== "0";
export const ENABLE_RETAILOR = process.env.ENABLE_RETAILOR !== "0";

/**
 * Combined objective in 0..1, blending ATS coverage, the rubric critic, and the
 * fit critic. Any term whose input is null (disabled/failed) is dropped and the
 * remaining weights renormalize, so the objective degrades gracefully.
 *  - `atsScore`: 0..100
 *  - `criticNormalized`: 0..1 or null (generic rubric strength)
 *  - `fitNormalized`: 0..1 or null (emphasis alignment to this JD)
 */
export function combinedObjective(
  atsScore: number,
  criticNormalized: number | null,
  fitNormalized: number | null = null,
): number {
  const terms: Array<[number, number]> = [
    [OBJECTIVE_WEIGHTS.ats, clamp01(atsScore / 100)],
  ];
  if (criticNormalized != null)
    terms.push([OBJECTIVE_WEIGHTS.rubric, clamp01(criticNormalized)]);
  if (fitNormalized != null)
    terms.push([OBJECTIVE_WEIGHTS.fit, clamp01(fitNormalized)]);

  const wSum = terms.reduce((s, [w]) => s + w, 0) || 1;
  return terms.reduce((s, [w, v]) => s + w * v, 0) / wSum;
}

export interface Headroom {
  /**
   * Must-have keywords that are genuinely present somewhere in the master
   * (so they can be surfaced truthfully) but are NOT in the current resume
   * text — i.e. recoverable by re-selecting/re-framing verified content.
   */
  recoverableKeywords: string[];
  /** Must-haves absent from the master entirely — only the user can fix these. */
  absentKeywords: string[];
}

/**
 * Classify missing must-have keywords into recoverable (exist in master, just
 * not surfaced) vs absent (not in master at all). Only the recoverable set is a
 * legitimate, truth-preserving target for a re-tailor pass.
 */
export function detectHeadroom(
  missingMustHave: string[],
  master: Master,
  resumeText: string,
): Headroom {
  const masterBlob = masterKeywordBlob(master);
  const resumeBlob = resumeText.toLowerCase();

  const recoverableKeywords: string[] = [];
  const absentKeywords: string[] = [];
  for (const kw of missingMustHave) {
    const inMaster = hasKeyword(masterBlob, kw);
    const inResume = hasKeyword(resumeBlob, kw);
    if (inMaster && !inResume) recoverableKeywords.push(kw);
    else if (!inMaster) absentKeywords.push(kw);
    // (inMaster && inResume) shouldn't appear in a "missing" list; ignore.
  }
  return { recoverableKeywords, absentKeywords };
}

/** Lowercase blob of every master bullet's text + keywords + skills + education
 *  (so credential/degree requirements like "Computer Science degree" match). */
function masterKeywordBlob(master: Master): string {
  const parts: string[] = [];
  for (const { bullet } of allBullets(master)) {
    parts.push(bullet.text);
    parts.push(...bullet.keywords);
  }
  for (const group of Object.values(master.skills)) parts.push(...group.items);
  for (const e of master.education) {
    parts.push(e.credential);
    if (e.institution) parts.push(e.institution);
  }
  return parts.join(" \n ").toLowerCase();
}

function numEnv(key: string, fallback: number): number {
  const v = Number(process.env[key]);
  return Number.isFinite(v) ? v : fallback;
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}
