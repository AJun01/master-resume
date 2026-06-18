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
