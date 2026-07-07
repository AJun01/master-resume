import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { applications } from "@/lib/db/schema";
import { loadMaster } from "@/lib/master/validate";
import { currentUserId } from "@/lib/auth/current-user";
import { getProfileContent } from "@/lib/profile/store";
import { generateApplicationDraft } from "@/lib/ats/application-draft";

export const runtime = "nodejs";
export const maxDuration = 60;

const bodySchema = z.object({
  kind: z.enum(["why_me", "why_them", "referral"]),
});

/** On-demand: draft a "why me" / "why them" / referral answer for this app. */
export async function POST(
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
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "kind must be why_me, why_them, or referral" },
      { status: 400 },
    );
  }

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
    const { draft } = await generateApplicationDraft({
      kind: parsed.data.kind,
      jdText: app.jdText,
      company: app.company,
      roleTitle: app.roleTitle,
      masterJson: JSON.stringify(master),
      characterProfile:
        parsed.data.kind === "referral"
          ? (await getProfileContent(await currentUserId())).characterMd
          : null,
    });
    return NextResponse.json({ draft });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Generation failed" },
      { status: 500 },
    );
  }
}
