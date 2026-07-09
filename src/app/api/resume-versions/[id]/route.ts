import { NextResponse } from "next/server";
import { z } from "zod";
import { ownedResumeVersion } from "@/lib/db/scoped";
import { saveResumeHtml } from "@/lib/resume/save-version";
import { readArtifactText } from "@/lib/storage/artifacts";

export const runtime = "nodejs";

const patchSchema = z.object({
  html: z.string().min(1, "HTML is required"),
});

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const owned = await ownedResumeVersion(id);
  if (!owned) {
    return NextResponse.json({ error: "Resume version not found" }, { status: 404 });
  }
  const rv = owned.version;
  try {
    const html = await readArtifactText(rv.htmlPath);
    return NextResponse.json({
      id: rv.id,
      applicationId: rv.applicationId,
      version: rv.version,
      html,
      htmlPath: rv.htmlPath,
      pdfPath: rv.pdfPath,
    });
  } catch {
    return NextResponse.json(
      { error: "Resume HTML file missing on disk" },
      { status: 404 },
    );
  }
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = patchSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues.map((i) => i.message).join("; ") },
      { status: 400 },
    );
  }

  // Ownership check before the save touches disk/DB.
  const owned = await ownedResumeVersion(id);
  if (!owned) {
    return NextResponse.json({ error: "Resume version not found" }, { status: 404 });
  }

  try {
    const result = await saveResumeHtml(id, parsed.data.html);
    return NextResponse.json({
      ok: true,
      htmlPath: result.htmlPath,
      txtPath: result.txtPath,
      pdfCleared: result.pdfCleared,
      lint: result.lint,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Save failed";
    const status = message.includes("not found") ? 404 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
