import { z } from "zod";
import { callStructured } from "../claude/client";
import {
  COVERAGE_JUDGE_PROMPT_VERSION,
  COVERAGE_JUDGE_SYSTEM,
  buildCoverageJudgeUser,
} from "../claude/prompts/coverage-judge-v2";
import type { JdAnalysis } from "./jd-analyzer";
import {
  atsScoreFrom,
  countedKeywords,
  scoreCoverage,
  type CoverageResult,
} from "./score";

const judgeSchema = z.object({
  judgments: z
    .array(
      z.object({
        keyword: z.string(),
        verdict: z.enum(["covered", "missing"]).catch("missing"),
        evidence: z.string().nullable().default(null),
      }),
    )
    .default([]),
});

export interface SemanticMatch {
  keyword: string;
  evidence: string;
}

export interface JudgedCoverage extends CoverageResult {
  /** Keywords the judge credited (with verified resume evidence). */
  semanticMatches: SemanticMatch[];
  /** True when the Claude call failed and we fell back to lexical-only. */
  judgeFailed: boolean;
  promptVersion: string;
}

/** Whitespace/case/quote-insensitive normalization for evidence verification. */
function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/–|—/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Semantic keyword coverage. Lexical matching (fast, free) is the pre-pass;
 * only the residual "missing" keywords are sent to Claude, which may credit
 * them as covered — but ONLY with a verbatim resume quote as evidence. The
 * quote is verified against the resume text in code: no real evidence, no
 * credit. On API failure the lexical result is returned unchanged.
 */
export async function judgeCoverage(
  resumeText: string,
  analysis: JdAnalysis,
): Promise<JudgedCoverage> {
  const lexical = scoreCoverage(resumeText, analysis);

  const residual = [
    ...lexical.missingMustHave,
    ...lexical.missingNiceToHave,
  ];
  if (residual.length === 0) {
    return {
      ...lexical,
      semanticMatches: [],
      judgeFailed: false,
      promptVersion: COVERAGE_JUDGE_PROMPT_VERSION,
    };
  }

  let credited: Map<string, string>;
  try {
    const { data } = await callStructured({
      system: COVERAGE_JUDGE_SYSTEM,
      user: buildCoverageJudgeUser(resumeText, residual),
      schema: judgeSchema,
      maxTokens: 2000,
    });

    const hay = norm(resumeText);
    credited = new Map();
    for (const j of data.judgments) {
      if (j.verdict !== "covered") continue;
      const evidence = j.evidence?.trim();
      // Enforce the guarantee in code: a "covered" verdict only counts when
      // the evidence is a real, verbatim fragment of the resume.
      if (!evidence || !hay.includes(norm(evidence))) continue;
      // Only credit keywords we actually asked about.
      const asked = residual.find((k) => norm(k) === norm(j.keyword));
      if (asked) credited.set(asked, evidence);
    }
  } catch {
    return {
      ...lexical,
      semanticMatches: [],
      judgeFailed: true,
      promptVersion: COVERAGE_JUDGE_PROMPT_VERSION,
    };
  }

  const missingMustHave = lexical.missingMustHave.filter((k) => !credited.has(k));
  const missingNiceToHave = lexical.missingNiceToHave.filter((k) => !credited.has(k));

  const { must, nice } = countedKeywords(analysis);
  const mustCov = must.length
    ? (must.length - missingMustHave.length) / must.length
    : 1;
  const niceCov = nice.length
    ? (nice.length - missingNiceToHave.length) / nice.length
    : 1;

  return {
    mustHave: Math.round(mustCov * 100) / 100,
    niceToHave: Math.round(niceCov * 100) / 100,
    missingMustHave,
    missingNiceToHave,
    atsScore: atsScoreFrom(mustCov, niceCov),
    semanticMatches: [...credited.entries()].map(([keyword, evidence]) => ({
      keyword,
      evidence,
    })),
    judgeFailed: false,
    promptVersion: COVERAGE_JUDGE_PROMPT_VERSION,
  };
}
