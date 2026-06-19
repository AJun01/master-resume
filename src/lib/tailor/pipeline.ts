import { promises as fs } from "node:fs";
import { and, desc, eq } from "drizzle-orm";
import { db } from "../db";
import {
  applications,
  jdAnalyses,
  resumeVersions,
  statusEvents,
} from "../db/schema";
import { loadMaster } from "../master/validate";
import { analyzeJd, type JdAnalysis } from "../ats/jd-analyzer";
import { tailorResume, type TailorResult } from "../claude/tailor";
import { resolveTailor, type ResolvedResume } from "../resume/resolve";
import { renderResumeHtml, renderResumeText } from "../resume/render";
import { runQaGate } from "../ats/validate";
import { rewordDiffs, type WordDiff } from "../quality/diff-check";
import { buildResumePaths } from "../resume/naming";
import { estimateCostUSD } from "../claude/client";
import { newId, normalize } from "../util/id";
import type { QaReport } from "../qa/types";

export interface TailorPipelineInput {
  jdText: string;
  company?: string;
  roleTitle?: string;
  referralSource?: string;
  jdUrl?: string;
  jdPostedAt?: string;
}

export interface TailorProgress {
  key: "analyze" | "tailor" | "render" | "qa" | "save";
  label: string;
  index: number;
  total: number;
}

export type ProgressFn = (p: TailorProgress) => void;

const PROGRESS_STEPS: { key: TailorProgress["key"]; label: string }[] = [
  { key: "analyze", label: "Analyzing the job description" },
  { key: "tailor", label: "Selecting & aligning bullets to the JD" },
  { key: "render", label: "Rendering the resume" },
  { key: "qa", label: "Running QA & ATS checks" },
  { key: "save", label: "Saving the tailored version" },
];

function makeReporter(onProgress?: ProgressFn) {
  const total = PROGRESS_STEPS.length;
  return (key: TailorProgress["key"]) => {
    if (!onProgress) return;
    const index = PROGRESS_STEPS.findIndex((s) => s.key === key) + 1;
    const step = PROGRESS_STEPS[index - 1];
    onProgress({ key, label: step.label, index, total });
  };
}

export interface TailorPipelineResult {
  applicationId: string;
  resumeVersionId: string;
  version: number;
  company: string;
  roleTitle: string;
  analysis: JdAnalysis;
  tailor: TailorResult;
  resume: ResolvedResume;
  html: string;
  qa: QaReport;
  diffs: WordDiff[];
  paths: { dir: string; html: string; pdf: string; txt: string };
  costUSD: number;
}

/**
 * Full three-pass conservative tailoring pipeline + persistence.
 * Writes HTML/TXT/JSON artifacts to disk and records the application and
 * resume version in the DB. PDF is generated lazily (export step) and is
 * gated on QA passing.
 */
export async function runTailorPipeline(
  input: TailorPipelineInput,
  onProgress?: ProgressFn,
): Promise<TailorPipelineResult> {
  const report = makeReporter(onProgress);
  const master = await loadMaster();

  // ---- Pass 1: JD analysis ----
  report("analyze");
  const { analysis, promptVersion: jdPromptVer, usage: u1 } = await analyzeJd(
    input.jdText,
  );

  const company = (input.company || analysis.company || "Unknown").trim();
  const roleTitle = (
    input.roleTitle ||
    analysis.role_title ||
    analysis.title_suggestion ||
    "Software Engineer"
  ).trim();

  // ---- Pass 2: conservative tailor ----
  report("tailor");
  const { result: tailor, promptVersion: tailorPromptVer, usage: u2 } =
    await tailorResume(master, input.jdText, analysis);

  // ---- Resolve + render ----
  report("render");
  const resume = resolveTailor(master, tailor);
  const html = await renderResumeHtml(resume);
  const txt = renderResumeText(resume);

  // ---- Pass 3: QA gate ----
  report("qa");
  const qa = runQaGate({ master, resume, html, analysis });
  const diffs = rewordDiffs(resume);

  const costUSD = estimateCostUSD({
    input: u1.input + u2.input,
    output: u1.output + u2.output,
  });

  // ---- Upsert application (company+role unique → version bump) ----
  report("save");
  const companyNorm = normalize(company);
  const roleNorm = normalize(roleTitle);

  const existing = await db
    .select()
    .from(applications)
    .where(
      and(
        eq(applications.companyNormalized, companyNorm),
        eq(applications.roleNormalized, roleNorm),
      ),
    )
    .limit(1);

  let applicationId: string;
  let version = 1;

  if (existing.length) {
    applicationId = existing[0].id;
    const prior = await db
      .select({ v: resumeVersions.version })
      .from(resumeVersions)
      .where(eq(resumeVersions.applicationId, applicationId))
      .orderBy(desc(resumeVersions.version))
      .limit(1);
    version = (prior[0]?.v ?? 0) + 1;

    await db
      .update(applications)
      .set({
        jdText: input.jdText,
        jdUrl: input.jdUrl ?? existing[0].jdUrl,
        atsScore: qa.atsScore,
        keywordCoverage: qa.keywordCoverage,
        changeRatio: qa.changeRatio,
        updatedAt: new Date(),
      })
      .where(eq(applications.id, applicationId));
  } else {
    applicationId = newId("app");
    await db.insert(applications).values({
      id: applicationId,
      company,
      companyNormalized: companyNorm,
      roleTitle,
      roleNormalized: roleNorm,
      jdText: input.jdText,
      jdUrl: input.jdUrl,
      jdPostedAt: parseDate(input.jdPostedAt ?? analysis.jd_posted_at),
      status: qa.passed ? "qa_passed" : "tailored",
      variant: "tailored",
      referralSource: input.referralSource ?? "direct",
      atsScore: qa.atsScore,
      keywordCoverage: qa.keywordCoverage,
      changeRatio: qa.changeRatio,
    });
    await db.insert(statusEvents).values({
      id: newId("se"),
      applicationId,
      fromStatus: null,
      toStatus: qa.passed ? "qa_passed" : "tailored",
      source: "system",
      note: "Created by tailor pipeline",
    });
  }

  // ---- JD analysis row ----
  await db.insert(jdAnalyses).values({
    id: newId("jda"),
    applicationId,
    mustHaveKeywords: analysis.must_have_keywords,
    niceToHaveKeywords: analysis.nice_to_have_keywords,
    seniority: analysis.seniority,
    roleArchetype: analysis.role_archetype,
    titleSuggestion: analysis.title_suggestion,
    companyOneLiner: analysis.company_one_liner,
    rawAnalysis: analysis,
  });

  // ---- Write artifacts to disk ----
  const paths = buildResumePaths({
    name: master.personal.name,
    company,
    roleTitle,
    version,
  });
  await fs.mkdir(paths.dir, { recursive: true });
  await Promise.all([
    fs.writeFile(paths.html, html, "utf8"),
    fs.writeFile(paths.txt, txt, "utf8"),
    fs.writeFile(paths.jdTxt, input.jdText, "utf8"),
    fs.writeFile(
      paths.tailorResultJson,
      JSON.stringify(tailor, null, 2),
      "utf8",
    ),
    fs.writeFile(
      paths.jdAnalysisJson,
      JSON.stringify(analysis, null, 2),
      "utf8",
    ),
    fs.writeFile(paths.qaReportJson, JSON.stringify(qa, null, 2), "utf8"),
  ]);

  // ---- Resume version row ----
  const resumeVersionId = newId("rv");
  await db.insert(resumeVersions).values({
    id: resumeVersionId,
    applicationId,
    version,
    dirPath: paths.dir,
    htmlPath: paths.html,
    txtPath: paths.txt,
    tailoredResult: tailor,
    qaReport: qa,
    atsScore: qa.atsScore,
    changeRatio: qa.changeRatio,
    qaWarnings: qa.warnings.map((w) => w.message),
    qaPassed: qa.passed,
    promptVersion: `${jdPromptVer}+${tailorPromptVer}`,
    isFinal: false,
  });

  return {
    applicationId,
    resumeVersionId,
    version,
    company,
    roleTitle,
    analysis,
    tailor,
    resume,
    html,
    qa,
    diffs,
    paths: { dir: paths.dir, html: paths.html, pdf: paths.pdf, txt: paths.txt },
    costUSD,
  };
}

function parseDate(s?: string | null): Date | undefined {
  if (!s) return undefined;
  const d = new Date(s);
  return isNaN(d.getTime()) ? undefined : d;
}
