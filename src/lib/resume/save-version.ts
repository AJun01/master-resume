import { eq } from "drizzle-orm";
import { db } from "../db";
import { resumeVersions } from "../db/schema";
import { htmlToPlainText } from "./html-text";
import { lintResumeHtml } from "./html-lint";
import { writeArtifact } from "../storage/artifacts";

export interface SaveResumeHtmlResult {
  htmlPath: string;
  txtPath: string | null;
  pdfCleared: boolean;
  lint: ReturnType<typeof lintResumeHtml>;
}

/** Persist edited HTML to disk and invalidate stale PDF. */
export async function saveResumeHtml(
  resumeVersionId: string,
  html: string,
): Promise<SaveResumeHtmlResult> {
  const trimmed = html.trim();
  if (!trimmed) throw new Error("HTML cannot be empty.");

  const rows = await db
    .select()
    .from(resumeVersions)
    .where(eq(resumeVersions.id, resumeVersionId))
    .limit(1);
  if (!rows.length) throw new Error("Resume version not found.");
  const rv = rows[0];

  const lint = lintResumeHtml(trimmed);
  const hasBlocker = lint.some((i) => i.severity === "error");
  if (hasBlocker) {
    throw new Error(
      lint
        .filter((i) => i.severity === "error")
        .map((i) => i.message)
        .join(" "),
    );
  }

  await writeArtifact(rv.htmlPath, trimmed);

  let txtPath: string | null = rv.txtPath;
  if (rv.txtPath) {
    await writeArtifact(rv.txtPath, htmlToPlainText(trimmed));
  }

  const pdfCleared = Boolean(rv.pdfPath);
  if (pdfCleared) {
    await db
      .update(resumeVersions)
      .set({ pdfPath: null })
      .where(eq(resumeVersions.id, resumeVersionId));
  }

  return { htmlPath: rv.htmlPath, txtPath, pdfCleared, lint };
}
