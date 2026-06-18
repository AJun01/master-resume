import { NextResponse } from "next/server";
import { z } from "zod";
import { runTailorPipeline } from "@/lib/tailor/pipeline";

export const runtime = "nodejs";
export const maxDuration = 120;

const bodySchema = z.object({
  jdText: z.string().min(20, "Paste a fuller job description (>= 20 chars)."),
  company: z.string().optional(),
  roleTitle: z.string().optional(),
  referralSource: z
    .enum(["direct", "referral", "recruiter", "linkedin_easy_apply"])
    .optional(),
  jdUrl: z.string().optional(),
  jdPostedAt: z.string().optional(),
});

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

  try {
    const result = await runTailorPipeline(parsed.data);
    return NextResponse.json({
      applicationId: result.applicationId,
      resumeVersionId: result.resumeVersionId,
      version: result.version,
      company: result.company,
      roleTitle: result.roleTitle,
      analysis: result.analysis,
      tailor: result.tailor,
      html: result.html,
      qa: result.qa,
      diffs: result.diffs,
      paths: result.paths,
      costUSD: result.costUSD,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Tailoring failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
