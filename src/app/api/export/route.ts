import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { resumeVersions } from "@/lib/db/schema";
import { ownedResumeVersion } from "@/lib/db/scoped";
import { htmlToPdf } from "@/lib/resume/pdf";
import { readArtifactText, writeArtifact } from "@/lib/storage/artifacts";

export const runtime = "nodejs";
export const maxDuration = 120;

const bodySchema = z.object({
  resumeVersionId: z.string(),
  /** possibly user-edited HTML; falls back to the stored html file. */
  html: z.string().optional(),
  /** allow export despite QA warnings/blockers (explicit user override). */
  force: z.boolean().optional(),
});

/**
 * Generate the text-based PDF for a resume version. Gated on QA passing
 * unless the caller explicitly forces it (the UI surfaces this as an
 * informed override after the checklist).
 */
export async function POST(req: Request) {
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues.map((i) => i.message).join("; ") },
      { status: 400 },
    );
  }

  const { resumeVersionId, html, force } = parsed.data;

  const owned = await ownedResumeVersion(resumeVersionId);
  if (!owned) {
    return NextResponse.json(
      { error: "Resume version not found" },
      { status: 404 },
    );
  }
  const rv = owned.version;

  if (!rv.qaPassed && !force) {
    return NextResponse.json(
      {
        error:
          "QA gate has unresolved blockers. Resolve them or re-run with force=true to export anyway.",
      },
      { status: 409 },
    );
  }

  try {
    const sourceHtml = html?.trim()
      ? html
      : await readArtifactText(rv.htmlPath);

    const { pdf, pageCount } = await htmlToPdf(sourceHtml);
    const pdfPath = rv.htmlPath.replace(/\.html$/, ".pdf");
    await writeArtifact(pdfPath, pdf);

    // If HTML was edited, persist the edited copy too.
    if (html?.trim()) await writeArtifact(rv.htmlPath, html);

    await db
      .update(resumeVersions)
      .set({ pdfPath })
      .where(eq(resumeVersions.id, resumeVersionId));

    return NextResponse.json({ pdfPath, pageCount });
  } catch (e) {
    const message = e instanceof Error ? e.message : "PDF export failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
