import type { JdAnalysis } from "./jd-analyzer";

/** Does the keyword appear in the resume text? Token-aware, case-insensitive. */
export function hasKeyword(haystackLower: string, keyword: string): boolean {
  const k = keyword.trim().toLowerCase();
  if (!k) return false;
  // For multi-word or symbol-containing keywords, do a substring check.
  if (/[^a-z0-9]/.test(k)) return haystackLower.includes(k);
  // For single tokens, require a word boundary to avoid false positives.
  const re = new RegExp(`\\b${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`);
  return re.test(haystackLower);
}

export interface CoverageResult {
  mustHave: number;
  niceToHave: number;
  missingMustHave: string[];
  missingNiceToHave: string[];
  atsScore: number;
}

/**
 * Compute keyword coverage of the resume text against the JD analysis.
 * ATS score weights must-have coverage at 80%, nice-to-have at 20%.
 */
export function scoreCoverage(
  resumeText: string,
  analysis: JdAnalysis,
): CoverageResult {
  const hay = resumeText.toLowerCase();

  const must = dedupe(analysis.must_have_keywords);
  const nice = dedupe(analysis.nice_to_have_keywords);

  const missingMust = must.filter((k) => !hasKeyword(hay, k));
  const missingNice = nice.filter((k) => !hasKeyword(hay, k));

  const mustCov = must.length ? (must.length - missingMust.length) / must.length : 1;
  const niceCov = nice.length ? (nice.length - missingNice.length) / nice.length : 1;

  const atsScore = Math.round((mustCov * 0.8 + niceCov * 0.2) * 100);

  return {
    mustHave: round2(mustCov),
    niceToHave: round2(niceCov),
    missingMustHave: missingMust,
    missingNiceToHave: missingNice,
    atsScore,
  };
}

function dedupe(arr: string[]): string[] {
  return [...new Set(arr.map((s) => s.trim()).filter(Boolean))];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
