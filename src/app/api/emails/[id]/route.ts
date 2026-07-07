import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { emailEvents, APPLICATION_STATUSES } from "@/lib/db/schema";
import { currentUserId } from "@/lib/auth/current-user";
import { ownedApplication } from "@/lib/db/scoped";
import { transitionStatus } from "@/lib/applications/status";

export const runtime = "nodejs";

const bodySchema = z.object({
  /** link to an application and optionally apply the parsed status */
  applicationId: z.string().optional(),
  applyStatus: z.enum(APPLICATION_STATUSES).optional(),
  ignore: z.boolean().optional(),
});

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const json = await req.json().catch(() => null);
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues.map((i) => i.message).join("; ") },
      { status: 400 },
    );
  }

  const uid = await currentUserId();
  const rows = await db
    .select()
    .from(emailEvents)
    .where(and(eq(emailEvents.id, id), eq(emailEvents.userId, uid)))
    .limit(1);
  if (!rows.length) {
    return NextResponse.json({ error: "Email not found" }, { status: 404 });
  }

  const { applicationId, applyStatus, ignore } = parsed.data;

  if (ignore) {
    await db
      .update(emailEvents)
      .set({ matchState: "ignored" })
      .where(and(eq(emailEvents.id, id), eq(emailEvents.userId, uid)));
    return NextResponse.json({ ok: true });
  }

  if (applicationId) {
    // Never link an email to an application the current user doesn't own.
    if (!(await ownedApplication(applicationId))) {
      return NextResponse.json({ error: "Application not found" }, { status: 404 });
    }
    await db
      .update(emailEvents)
      .set({ applicationId, matchState: "matched" })
      .where(and(eq(emailEvents.id, id), eq(emailEvents.userId, uid)));

    if (applyStatus) {
      await transitionStatus({
        applicationId,
        toStatus: applyStatus,
        source: "gmail",
        note: `Manually linked from email "${rows[0].subject}"`,
      });
    }
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Nothing to do" }, { status: 400 });
}
