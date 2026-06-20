import type { JdAnalysis } from "./jd-analyzer";

// Generic "head nouns" JDs tack onto a concept that rarely appear verbatim in a
// resume ("streaming technologies", "scalable systems"). We match on the
// meaningful token(s) instead of requiring the filler word.
const GENERIC_HEADS = new Set([
  "technology", "technologies", "system", "systems", "tool", "tools",
  "framework", "frameworks", "solution", "solutions", "service", "services",
  "platform", "platforms", "practice", "practices", "principle", "principles",
  "concept", "concepts", "application", "applications", "environment",
  "environments", "stack", "experience", "knowledge", "ability", "abilities",
  "capability", "capabilities", "skill", "skills",
]);

const STOP = new Set(["and", "or", "of", "the", "a", "an", "for", "with", "in",
  "to", "on", "like", "etc", "using", "based"]);

/** Crude plural stemmer — enough for coverage matching (raw includes() backs it up). */
function stem(t: string): string {
  return t.replace(/ies$/, "y").replace(/s$/, "");
}

function contentTokens(s: string): string[] {
  // keep + # . inside tokens (c++, c#, node.js, ci/cd handled by substring path)
  return s.split(/[^a-z0-9+#.]+/).filter(Boolean);
}

/**
 * Does the keyword appear in the resume text? Case-insensitive.
 *  1) exact substring wins (handles "ci/cd", "node.js", exact phrases);
 *  2) otherwise token-subset: every meaningful (non-generic, non-stop) token of
 *     the keyword must be present in the resume, compared by stem so plural /
 *     singular and simple inflections match ("relational databases" ↔
 *     "relational database", "streaming technologies" → "streaming").
 */
export function hasKeyword(haystackLower: string, keyword: string): boolean {
  const k = keyword.trim().toLowerCase();
  if (!k) return false;
  if (haystackLower.includes(k)) return true;

  const tokens = contentTokens(k).filter((t) => !STOP.has(t));
  if (!tokens.length) return false;
  const meaningful = tokens.filter((t) => !GENERIC_HEADS.has(t));
  // Don't strip everything away (e.g. keyword is literally "systems").
  const target = meaningful.length ? meaningful : tokens;

  const haySet = new Set(contentTokens(haystackLower).map(stem));
  return target.every((t) => {
    const st = stem(t);
    return haySet.has(st) || haystackLower.includes(t);
  });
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
