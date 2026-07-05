import { promises as fs } from "node:fs";
import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { applications, jdAnalyses, resumeVersions } from "@/lib/db/schema";
import { jdAnalysisSchema, type JdAnalysis } from "@/lib/ats/jd-analyzer";
import { judgeCoverage } from "@/lib/ats/coverage-judge";
import { htmlToPlainText } from "@/lib/resume/html-text";
import type { QaReport } from "@/lib/qa/types";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Re-run ONLY the scoring part of the pipeline (lexical + semantic keyword
 * coverage) against the currently SAVED resume of this application — no
 * re-tailoring, no new resume version. Scores exactly what's on disk,
 * including manual edits. Updates the stored ATS score + coverage.
 */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  const appRows = await db
    .select()
    .from(applications)
    .where(eq(applications.id, id))
    .limit(1);
  if (!appRows.length) {
    return NextResponse.json({ error: "Application not found" }, { status: 404 });
  }
  const app = appRows[0];

  const [version] = await db
    .select()
    .from(resumeVersions)
    .where(eq(resumeVersions.applicationId, id))
    .orderBy(desc(resumeVersions.version))
    .limit(1);
  if (!version) {
    return NextResponse.json(
      { error: "No saved resume version to score" },
      { status: 400 },
    );
  }

  const [analysisRow] = await db
    .select()
    .from(jdAnalyses)
    .where(eq(jdAnalyses.applicationId, id))
    .orderBy(desc(jdAnalyses.createdAt))
    .limit(1);
  if (!analysisRow) {
    return NextResponse.json(
      { error: "No JD analysis for this application" },
      { status: 400 },
    );
  }

  // Prefer the full stored Pass-1 output; fall back to the flat columns.
  const parsed = jdAnalysisSchema.safeParse(analysisRow.rawAnalysis);
  const analysis: JdAnalysis = parsed.success
    ? parsed.data
    : jdAnalysisSchema.parse({
        company: app.company,
        role_title: app.roleTitle,
        must_have_keywords: analysisRow.mustHaveKeywords,
        nice_to_have_keywords: analysisRow.niceToHaveKeywords,
        seniority: analysisRow.seniority,
        role_archetype: analysisRow.roleArchetype,
      });

  let html: string;
  try {
    html = await fs.readFile(version.htmlPath, "utf8");
  } catch {
    return NextResponse.json(
      { error: `Saved resume file missing: ${version.htmlPath}` },
      { status: 500 },
    );
  }

  try {
    const coverage = await judgeCoverage(htmlToPlainText(html), analysis);

    // Merge the re-scored fields into the stored QA report; everything the
    // scorer doesn't participate in (fact-check, diff budget, lint findings)
    // is left untouched.
    const prevReport = (version.qaReport ?? null) as QaReport | null;
    const qaReport = prevReport
      ? {
          ...prevReport,
          atsScore: coverage.atsScore,
          keywordCoverage: {
            mustHave: coverage.mustHave,
            niceToHave: coverage.niceToHave,
            missingMustHave: coverage.missingMustHave,
            missingNiceToHave: coverage.missingNiceToHave,
          },
        }
      : prevReport;

    await db
      .update(resumeVersions)
      .set({ atsScore: coverage.atsScore, ...(qaReport ? { qaReport } : {}) })
      .where(eq(resumeVersions.id, version.id));
    await db
      .update(applications)
      .set({ atsScore: coverage.atsScore, updatedAt: new Date() })
      .where(eq(applications.id, id));

    return NextResponse.json({
      atsScore: coverage.atsScore,
      mustHave: coverage.mustHave,
      niceToHave: coverage.niceToHave,
      missingMustHave: coverage.missingMustHave,
      semanticMatches: coverage.semanticMatches,
      judgeFailed: coverage.judgeFailed,
      version: version.version,
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Rescore failed" },
      { status: 500 },
    );
  }
}
