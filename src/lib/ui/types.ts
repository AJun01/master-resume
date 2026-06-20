/** Client-facing types mirroring the /api/tailor response. */

export interface QaFinding {
  check: string;
  severity: "blocker" | "warning" | "info";
  message: string;
}

export interface QaReport {
  passed: boolean;
  blockers: QaFinding[];
  warnings: QaFinding[];
  info: QaFinding[];
  atsScore: number;
  keywordCoverage: {
    mustHave: number;
    niceToHave: number;
    missingMustHave: string[];
    missingNiceToHave: string[];
  };
  changeRatio: number;
}

export interface JdAnalysis {
  company: string;
  role_title: string;
  must_have_keywords: string[];
  nice_to_have_keywords: string[];
  seniority: string;
  role_archetype: string;
  title_suggestion: string;
  company_one_liner: string;
  jd_posted_at: string | null;
}

export interface WordDiff {
  sourceId: string;
  before: string;
  after: string;
}

/** Mirror of hiring-critic CriticCategory scores for the UI. */
export interface CriticReport {
  evaluation: {
    scores: Record<
      "open_source" | "self_projects" | "production" | "technical_skills",
      { score: number; max: number; evidence: string }
    >;
    bonus_points: { total: number; breakdown: string };
    deductions: { total: number; reasons: string };
    key_strengths: string[];
    areas_for_improvement: string[];
  };
  score: {
    categories: Record<
      "open_source" | "self_projects" | "production" | "technical_skills",
      number
    >;
    categoryTotal: number;
    bonus: number;
    deductions: number;
    total: number;
    normalized: number;
  };
  promptVersion: string;
}

export interface Suggestion {
  kind: "applied" | "tailorable" | "structural";
  text: string;
}

export interface TailorResponse {
  applicationId: string;
  resumeVersionId: string;
  version: number;
  company: string;
  roleTitle: string;
  analysis: JdAnalysis;
  tailor: {
    overall_strategy: string;
    omissions: { source_id: string; section: string; reason: string }[];
  };
  html: string;
  qa: QaReport;
  diffs: WordDiff[];
  paths: { dir: string; html: string; pdf: string; txt: string };
  costUSD: number;
}
