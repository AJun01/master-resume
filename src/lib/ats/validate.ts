import type { Master } from "../master/schema";
import type { ResolvedResume } from "../resume/resolve";
import type { JdAnalysis } from "./jd-analyzer";
import { renderResumeText } from "../resume/render";
import { scoreCoverage } from "./score";
import { formatLint } from "./format-lint";
import { visualLint } from "../resume/visual-lint";
import { factCheck } from "../quality/fact-check";
import { diffCheck } from "../quality/diff-check";
import { hrLint } from "../quality/hr-lint";
import { emptyFindings, pushFinding, type QaReport } from "../qa/types";

/**
 * Pass 3 — QA Gate orchestrator. Runs every gate, aggregates findings, and
 * decides pass/fail. A single blocker fails the gate (and blocks PDF export).
 */
export function runQaGate(args: {
  master: Master;
  resume: ResolvedResume;
  html: string;
  analysis: JdAnalysis;
}): QaReport {
  const { master, resume, html, analysis } = args;
  const acc = emptyFindings();

  // Keyword coverage / ATS score (informational; low score warns, not blocks).
  const resumeText = renderResumeText(resume);
  const coverage = scoreCoverage(resumeText, analysis);
  if (coverage.mustHave < 0.7) {
    pushFinding(acc, {
      check: "ats.coverage-low",
      severity: "warning",
      message: `Must-have keyword coverage is ${(coverage.mustHave * 100).toFixed(
        0,
      )}% (<70%). Missing: ${coverage.missingMustHave.join(", ") || "none"}.`,
    });
  }

  // ATS format safety.
  for (const f of formatLint(html, resume)) pushFinding(acc, f);

  // Fact integrity (metric preservation / no fabrication).
  for (const f of factCheck(master, resume)) pushFinding(acc, f);

  // Conservative-tuning gate.
  const { findings: diffFindings, stats } = diffCheck(resume);
  for (const f of diffFindings) pushFinding(acc, f);

  // HR anti-patterns.
  for (const f of hrLint(resume, analysis)) pushFinding(acc, f);

  // Visual / structural fidelity.
  for (const f of visualLint(resume, html)) pushFinding(acc, f);

  return {
    passed: acc.blockers.length === 0,
    blockers: acc.blockers,
    warnings: acc.warnings,
    info: acc.info,
    atsScore: coverage.atsScore,
    keywordCoverage: {
      mustHave: coverage.mustHave,
      niceToHave: coverage.niceToHave,
      missingMustHave: coverage.missingMustHave,
      missingNiceToHave: coverage.missingNiceToHave,
    },
    changeRatio: stats.changeRatio,
  };
}
