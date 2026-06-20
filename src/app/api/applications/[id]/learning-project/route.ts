import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { applications } from "@/lib/db/schema";
import { loadMaster } from "@/lib/master/validate";
import { generateLearningProject } from "@/lib/ats/learning-project";

export const runtime = "nodejs";
export const maxDuration = 60;

const bodySchema = z.object({
  gaps: z.array(z.string()).default([]),
});

/**
 * On-demand: turn this application's missing core skills into a buildable
 * learning project (so the candidate can honestly acquire them). Lazy — only
 * spends tokens when the user clicks "Generate".
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  let json: unknown = {};
  try {
    json = await req.json();
  } catch {
    // empty body is fine
  }
  const parsed = bodySchema.safeParse(json);
  const gaps = parsed.success ? parsed.data.gaps : [];

  const rows = await db
    .select()
    .from(applications)
    .where(eq(applications.id, id))
    .limit(1);
  if (!rows.length) {
    return NextResponse.json({ error: "Application not found" }, { status: 404 });
  }
  const app = rows[0];

  try {
    const master = await loadMaster();
    const { project } = await generateLearningProject({
      jdText: app.jdText,
      roleTitle: app.roleTitle,
      gaps,
      masterJson: JSON.stringify(master),
    });
    return NextResponse.json({ project });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Generation failed" },
      { status: 500 },
    );
  }
}
