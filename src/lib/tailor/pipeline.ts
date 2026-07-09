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
import type { TailorFeedback } from "../claude/prompts/tailor-v2";
import { resolveTailor, type ResolvedResume } from "../resume/resolve";
import { enforceDensityBudget } from "../resume/density";
import { renderResumeHtml, renderResumeText } from "../resume/render";
import { runQaGate } from "../ats/validate";
import { rewordDiffs, type WordDiff } from "../quality/diff-check";
import { buildResumePaths } from "../resume/naming";
import { writeArtifact } from "../storage/artifacts";
import { estimateCostUSD } from "../claude/client";
import { newId, normalize } from "../util/id";
import type { QaReport } from "../qa/types";
import { hasKeyword } from "../ats/score";
import { scoreWithCritic, type CriticResult } from "../ats/hiring-critic";
import { scoreFit, type FitResult } from "../ats/fit-critic";
import {
  combinedObjective,
  detectHeadroom,
  ENABLE_CRITIC,
  ENABLE_FIT_CRITIC,
  ENABLE_RETAILOR,
  OBJECTIVE_EPSILON,
  RETAILOR_FIT_CEILING,
  RETAILOR_STRUCTURAL_MISMATCH,
} from "./objective";
import { buildSuggestions, type Suggestion } from "./suggestions";
import { RESUME_BASELINE } from "../resume/baseline";
import { currentUserId } from "../auth/current-user";

export interface TailorPipelineInput {
  jdText: string;
  company?: string;
  roleTitle?: string;
  referralSource?: string;
  jdUrl?: string;
  jdPostedAt?: string;
}

export interface TailorProgress {
  key: "analyze" | "tailor" | "render" | "qa" | "refine" | "save";
  label: string;
  index: number;
  total: number;
}

export type ProgressFn = (p: TailorProgress) => void | Promise<void>;

const PROGRESS_STEPS: { key: TailorProgress["key"]; label: string }[] = [
  { key: "analyze", label: "Analyzing the job description" },
  { key: "tailor", label: "Tailoring your resume to the JD" },
  { key: "render", label: "Rendering the resume" },
  { key: "qa", label: "Running QA & ATS checks" },
  { key: "refine", label: "Scoring JD-fit" },
  { key: "save", label: "Saving" },
];

function makeReporter(onProgress?: ProgressFn) {
  const total = PROGRESS_STEPS.length;
  // labelOverride lets a long step show live sub-status (e.g. "Re-tailoring…")
  // so the UI doesn't look frozen on one step.
  // Awaited so a consumer (the queue worker) can reliably persist each step and
  // signal cancellation by throwing — a fire-and-forget call would drop both.
  return async (key: TailorProgress["key"], labelOverride?: string) => {
    if (!onProgress) return;
    const index = PROGRESS_STEPS.findIndex((s) => s.key === key) + 1;
    const step = PROGRESS_STEPS[index - 1];
    await onProgress({ key, label: labelOverride ?? step.label, index, total });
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
  /** total model token spend for the whole run (all passes + critics). */
  usage: { input: number; output: number };
  /** hiring-rubric critic result for the chosen attempt (null if disabled/failed). */
  critic: CriticResult | null;
  /** fit critic (JD-emphasis alignment) for the chosen attempt (null if off/failed). */
  fit: FitResult | null;
  /** combined ATS+rubric+fit objective of the chosen attempt (0..1). */
  objective: number;
  /** two-channel revision suggestions. */
  suggestions: Suggestion[];
  /** number of tailor passes run (1 = no re-tailor). */
  attempts: number;
}

type Usage = { input: number; output: number };

interface Attempt {
  tailor: TailorResult;
  tailorPromptVer: string;
  resume: ResolvedResume;
  html: string;
  txt: string;
  qa: QaReport;
  usage: Usage;
}

/** One tailor → resolve → render → QA pass (no critic). */
async function runAttempt(
  master: Awaited<ReturnType<typeof loadMaster>>,
  jdText: string,
  analysis: JdAnalysis,
  feedback?: TailorFeedback,
): Promise<Attempt> {
  const { result: tailor, promptVersion: tailorPromptVer, usage } =
    await tailorResume(master, jdText, analysis, feedback);
  let resume = resolveTailor(master, tailor);
  // Cap to the verified single-page bullet budget if the model over-included
  // from the (now large) extended pool — keeps the most JD-relevant bullets,
  // letting strongly-relevant extended ones displace weak baseline (bounded by
  // the change budget).
  resume = enforceDensityBudget(resume, analysis, jdText);
  const html = await renderResumeHtml(resume);
  const txt = renderResumeText(resume);
  const qa = await runQaGate({ master, resume, html, analysis });
  return { tailor, tailorPromptVer, resume, html, txt, qa, usage };
}

/** Score an attempt with the rubric critic; never throws (advisory only). */
async function scoreCriticSafe(txt: string): Promise<CriticResult | null> {
  if (!ENABLE_CRITIC) return null;
  try {
    return await scoreWithCritic({ resumeText: txt });
  } catch (e) {
    console.error("[tailor] critic scoring failed (advisory, ignored):", e);
    return null;
  }
}

/** Score JD-emphasis fit; never throws (advisory only). */
async function scoreFitSafe(
  txt: string,
  jdText: string,
): Promise<FitResult | null> {
  if (!ENABLE_FIT_CRITIC) return null;
  try {
    return await scoreFit({ resumeText: txt, jdText });
  } catch (e) {
    console.error("[tailor] fit critic failed (advisory, ignored):", e);
    return null;
  }
}

const addUsage = (a: Usage, b: Usage): Usage => ({
  input: a.input + b.input,
  output: a.output + b.output,
});

/**
 * Full three-pass conservative tailoring pipeline + persistence.
 * Writes HTML/TXT/JSON artifacts to disk and records the application and
 * resume version in the DB. PDF is generated lazily (export step) and is
 * gated on QA passing.
 */
export async function runTailorPipeline(
  input: TailorPipelineInput,
  onProgress?: ProgressFn,
  userId?: string,
  /** Queue job id — makes the resume-version write idempotent per job
   * (hardening §2): a pg-boss redelivery upserts instead of duplicating. */
  jobId?: string,
): Promise<TailorPipelineResult> {
  const report = makeReporter(onProgress);
  // The queue worker runs outside any request, so it passes the job's owner
  // explicitly; the inline/legacy path falls back to the session user.
  const uid = userId ?? (await currentUserId());
  const master = await loadMaster(uid);

  // ---- Pass 1: JD analysis ----
  await report("analyze");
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

  // ---- Pass 2 + resolve + render + QA (attempt 1) ----
  await report("tailor");
  let attempt = await runAttempt(master, input.jdText, analysis);
  await report("render");
  await report("qa");
  let totalUsage = addUsage(u1, attempt.usage);
  let attempts = 1;

  // ---- Critics (objective function) + bounded truth-guarded re-tailor ----
  await report("refine");
  // Batch the two independent judges (roadmap P3 item 6): the rubric critic and
  // the JD-fit critic take the same resume text and don't depend on each other,
  // so dispatch them concurrently. Drift-free by construction — identical
  // prompts and calls, only issued in parallel — so it needs no eval re-check.
  let [critic, fit] = await Promise.all([
    scoreCriticSafe(attempt.txt),
    scoreFitSafe(attempt.txt, input.jdText),
  ]);
  if (critic) totalUsage = addUsage(totalUsage, critic.usage);
  if (fit) totalUsage = addUsage(totalUsage, fit.usage);
  let objective = combinedObjective(
    attempt.qa.atsScore,
    critic?.score.normalized ?? null,
    fit?.fitNormalized ?? null,
  );
  let appliedKeywords: string[] = [];
  let retailored = false;

  const budget = RESUME_BASELINE.changeBudgetRatio;
  const headroom1 = detectHeadroom(
    attempt.qa.keywordCoverage.missingMustHave,
    master,
    attempt.txt,
  );
  // Re-tailor ONLY when a second pass can actually help — i.e. relevant
  // evidence exists in the master but wasn't surfaced (recoverable). We do NOT
  // re-tailor when the gap is structural (the role wants skills the candidate
  // genuinely lacks) — re-tailoring can't conjure them, so it just burns the
  // expensive pass. That case is for the Learning Project, not the loop.
  const totalMust = analysis.must_have_keywords.length || 1;
  const absentRatio = headroom1.absentKeywords.length / totalMust;
  const structuralMismatch = absentRatio >= RETAILOR_STRUCTURAL_MISMATCH;
  const fitAlreadyGood = !!fit && fit.fitNormalized >= RETAILOR_FIT_CEILING;
  const recoverable =
    headroom1.recoverableKeywords.length > 0 ||
    (!!fit &&
      !fit.evaluation.leads_with_relevant &&
      fit.evaluation.surfacing_suggestions.length > 0);
  const shouldRetailor = recoverable && !structuralMismatch && !fitAlreadyGood;

  // Only iterate when: re-tailor enabled, attempt 1 is QA-clean, there is a
  // genuine recoverable opportunity (not a structural mismatch, not already a
  // good fit), and there is budget room.
  if (
    ENABLE_RETAILOR &&
    attempt.qa.passed &&
    shouldRetailor &&
    attempt.qa.changeRatio < budget
  ) {
    await report("refine", "Re-tailoring for a stronger match");
    const feedback: TailorFeedback = {
      recoverableKeywords: headroom1.recoverableKeywords,
      rubricGaps: critic?.evaluation.areas_for_improvement ?? [],
      priorObjectivePct: objective * 100,
      jdPrimaryFocus: fit?.evaluation.jd_primary_focus,
      surfacingSuggestions: fit?.evaluation.surfacing_suggestions ?? [],
    };
    const attempt2 = await runAttempt(master, input.jdText, analysis, feedback);
    totalUsage = addUsage(totalUsage, attempt2.usage);
    const [critic2, fit2] = await Promise.all([
      scoreCriticSafe(attempt2.txt),
      scoreFitSafe(attempt2.txt, input.jdText),
    ]);
    if (critic2) totalUsage = addUsage(totalUsage, critic2.usage);
    if (fit2) totalUsage = addUsage(totalUsage, fit2.usage);
    const objective2 = combinedObjective(
      attempt2.qa.atsScore,
      critic2?.score.normalized ?? null,
      fit2?.fitNormalized ?? null,
    );
    attempts = 2;

    // Truth filter + tie-break toward attempt 1: adopt attempt 2 ONLY if it
    // still passes every QA blocker AND beats the objective by a margin (the
    // critics are noisy — don't churn a working resume for sub-noise gains).
    if (attempt2.qa.passed && objective2 > objective + OBJECTIVE_EPSILON) {
      appliedKeywords = headroom1.recoverableKeywords.filter((k) =>
        hasKeyword(attempt2.txt.toLowerCase(), k),
      );
      attempt = attempt2;
      critic = critic2;
      fit = fit2;
      objective = objective2;
      retailored = true;
    }
  }

  const { tailor, tailorPromptVer, resume, html, txt, qa } = attempt;
  const diffs = rewordDiffs(resume);

  const finalHeadroom = detectHeadroom(
    qa.keywordCoverage.missingMustHave,
    master,
    txt,
  );
  const suggestions = buildSuggestions({
    critic: critic?.evaluation ?? null,
    headroom: finalHeadroom,
    appliedKeywords,
    retailored,
    master,
    fitGaps: fit?.evaluation.gaps ?? [],
  });

  const costUSD = estimateCostUSD(totalUsage);

  // ---- Upsert application (company+role unique → version bump) ----
  await report("save");
  const companyNorm = normalize(company);
  const roleNorm = normalize(roleTitle);

  const existing = await db
    .select()
    .from(applications)
    .where(
      and(
        eq(applications.companyNormalized, companyNorm),
        eq(applications.roleNormalized, roleNorm),
        eq(applications.userId, uid),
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
      userId: uid,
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
    userId: uid,
    name: master.personal.name,
    company,
    roleTitle,
    version,
  });
  // Storage seam (hardening §2): local fs by default; S3 when
  // ARTIFACT_S3_BUCKET is set, so a separate web instance can read these.
  await Promise.all([
    writeArtifact(paths.html, html),
    writeArtifact(paths.txt, txt),
    writeArtifact(paths.jdTxt, input.jdText),
    writeArtifact(paths.tailorResultJson, JSON.stringify(tailor, null, 2)),
    writeArtifact(paths.jdAnalysisJson, JSON.stringify(analysis, null, 2)),
    writeArtifact(paths.qaReportJson, JSON.stringify(qa, null, 2)),
  ]);

  // ---- Resume version row ----
  // Keyed by jobId when run from the queue (hardening §2): a pg-boss
  // redelivery that somehow re-runs the pipeline UPDATES the same row (fresh
  // artifacts/paths) instead of inserting a duplicate version.
  let resumeVersionId = newId("rv");
  const rvValues = {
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
    criticScore: critic?.score.total ?? null,
    criticReport: critic
      ? { evaluation: critic.evaluation, score: critic.score, promptVersion: critic.promptVersion }
      : null,
    objective,
    suggestions,
    attempts,
    isFinal: false,
  };
  if (jobId) {
    await db
      .insert(resumeVersions)
      .values({ id: resumeVersionId, jobId, ...rvValues })
      .onConflictDoUpdate({ target: resumeVersions.jobId, set: rvValues });
    const [rv] = await db
      .select({ id: resumeVersions.id })
      .from(resumeVersions)
      .where(eq(resumeVersions.jobId, jobId))
      .limit(1);
    resumeVersionId = rv?.id ?? resumeVersionId;
  } else {
    await db.insert(resumeVersions).values({ id: resumeVersionId, ...rvValues });
  }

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
    usage: totalUsage,
    critic,
    fit,
    objective,
    suggestions,
    attempts,
  };
}

function parseDate(s?: string | null): Date | undefined {
  if (!s) return undefined;
  const d = new Date(s);
  return isNaN(d.getTime()) ? undefined : d;
}
