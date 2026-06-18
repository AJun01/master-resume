import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  applications,
  jdAnalyses,
  resumeVersions,
  statusEvents,
  emailEvents,
} from "@/lib/db/schema";

export const runtime = "nodejs";

const patchSchema = z.object({
  notes: z.string().optional(),
  referralSource: z
    .enum(["direct", "referral", "recruiter", "linkedin_easy_apply"])
    .optional(),
  jdUrl: z.string().optional(),
});

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const app = await db
    .select()
    .from(applications)
    .where(eq(applications.id, id))
    .limit(1);
  if (!app.length) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const [versions, analyses, events, emails] = await Promise.all([
    db
      .select()
      .from(resumeVersions)
      .where(eq(resumeVersions.applicationId, id))
      .orderBy(desc(resumeVersions.version)),
    db
      .select()
      .from(jdAnalyses)
      .where(eq(jdAnalyses.applicationId, id))
      .orderBy(desc(jdAnalyses.createdAt)),
    db
      .select()
      .from(statusEvents)
      .where(eq(statusEvents.applicationId, id))
      .orderBy(desc(statusEvents.createdAt)),
    db
      .select()
      .from(emailEvents)
      .where(eq(emailEvents.applicationId, id))
      .orderBy(desc(emailEvents.processedAt)),
  ]);

  return NextResponse.json({
    application: app[0],
    versions,
    analyses,
    statusEvents: events,
    emails,
  });
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const json = await req.json().catch(() => null);
  const parsed = patchSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues.map((i) => i.message).join("; ") },
      { status: 400 },
    );
  }
  await db
    .update(applications)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(eq(applications.id, id));
  return NextResponse.json({ ok: true });
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  await db.delete(applications).where(eq(applications.id, id));
  return NextResponse.json({ ok: true });
}
