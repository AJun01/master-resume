import type { QaFinding } from "../qa/types";
import type { ResolvedResume, ResolvedBulletDecision } from "../resume/resolve";
import { RESUME_BASELINE } from "../resume/baseline";

export interface DiffStats {
  total: number;
  kept: number;
  reordered: number;
  reworded: number;
  excluded: number;
  changeRatio: number;
}

export function computeDiffStats(resume: ResolvedResume): DiffStats {
  // The change budget is measured against the VERIFIED BASELINE only.
  // Extended-pool bullets (default_include=false) are excluded by default and
  // pulling them in is an improvement — neither should inflate the change ratio.
  const baseline = resume.allDecisions.filter((d) => d.defaultInclude !== false);
  const denom = baseline.length || 1;
  const reworded = baseline.filter((d) => d.action === "reword").length;
  const excluded = baseline.filter((d) => d.action === "exclude").length;
  const reordered = baseline.filter((d) => d.action === "reorder").length;
  const kept = baseline.filter((d) => d.action === "keep").length;
  return {
    total: baseline.length,
    kept,
    reordered,
    reworded,
    excluded,
    changeRatio: (reworded + excluded) / denom,
  };
}

/** word-level diff for UI (returns simple token ops). */
export interface WordDiff {
  sourceId: string;
  before: string;
  after: string;
}

export function rewordDiffs(resume: ResolvedResume): WordDiff[] {
  return resume.allDecisions
    .filter((d) => d.action === "reword")
    .map((d) => ({ sourceId: d.sourceId, before: d.originalText, after: d.text }));
}

function avgLen(bullets: ResolvedBulletDecision[]): number {
  const included = bullets.filter((b) => b.included);
  if (!included.length) return 0;
  return (
    included.reduce((sum, b) => sum + b.text.length, 0) / included.length
  );
}

/**
 * The core conservative-tuning gate. Over-tuning (changing too much of a
 * verified resume) is a blocker; subtle voice drift is a warning.
 */
export function diffCheck(resume: ResolvedResume): {
  findings: QaFinding[];
  stats: DiffStats;
} {
  const findings: QaFinding[] = [];
  const stats = computeDiffStats(resume);
  const budget = RESUME_BASELINE.changeBudgetRatio;

  if (stats.changeRatio > budget) {
    findings.push({
      check: "diff.over-budget",
      severity: "blocker",
      message: `Change budget exceeded: ${(stats.changeRatio * 100).toFixed(
        0,
      )}% of bullets reworded/excluded (limit ${(budget * 100).toFixed(
        0,
      )}%). This risks degrading a verified resume — review or reduce changes.`,
    });
  }

  // Every reword needs a justification.
  for (const d of resume.allDecisions) {
    if (d.action === "reword" && !d.changeReason.trim()) {
      findings.push({
        check: "diff.unjustified-reword",
        severity: "warning",
        message: `Bullet ${d.sourceId} was reworded without a change_reason.`,
      });
    }
  }

  // Voice drift: average bullet length should stay near baseline.
  const avgChars =
    resume.allDecisions.filter((d) => d.included).reduce(
      (s, d) => s + d.text.length,
      0,
    ) / Math.max(1, resume.allDecisions.filter((d) => d.included).length);
  const baselineAvg =
    RESUME_BASELINE.approxBodyChars / RESUME_BASELINE.totalBullets;
  if (avgChars > baselineAvg * 1.2 || avgChars < baselineAvg * 0.8) {
    findings.push({
      check: "diff.voice-drift",
      severity: "warning",
      message: `Average bullet length (${avgChars.toFixed(
        0,
      )} chars) drifted >20% from baseline (~${baselineAvg.toFixed(
        0,
      )}); keep the candidate's original voice.`,
    });
  }

  return { findings, stats };
}
