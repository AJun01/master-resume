import { NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { applications, statusEvents } from "@/lib/db/schema";
import { currentUserId } from "@/lib/auth/current-user";
import { APPLICATION_STATUSES } from "@/lib/applications/status-meta";
import { newId, normalize } from "@/lib/util/id";

export const runtime = "nodejs";

/** List all applications, newest first. */
export async function GET() {
  const uid = await currentUserId();
  const rows = await db
    .select()
    .from(applications)
    .where(eq(applications.userId, uid))
    .orderBy(desc(applications.updatedAt));
  return NextResponse.json({ applications: rows });
}

const createSchema = z.object({
  company: z.string().trim().min(1, "Company is required"),
  roleTitle: z.string().trim().min(1, "Role title is required"),
  status: z.enum(APPLICATION_STATUSES).default("applied"),
  appliedAt: z.string().optional(), // YYYY-MM-DD from the date input
  referralSource: z
    .enum(["direct", "referral", "recruiter", "linkedin_easy_apply"])
    .default("direct"),
  jdUrl: z.string().trim().optional(),
  jdText: z.string().optional(),
  notes: z.string().optional(),
});

/**
 * Create a MANUAL application record (no tailor run, no scores): tracks a
 * hand-edited resume submission alongside pipeline applications. Shares the
 * per-user company+role uniqueness with tailored rows — a duplicate returns
 * 409 with the existing id so the UI can link there instead.
 */
export async function POST(req: Request) {
  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues.map((i) => i.message).join("; ") },
      { status: 400 },
    );
  }
  const input = parsed.data;
  try {
    const userId = await currentUserId();
    const companyNorm = normalize(input.company);
    const roleNorm = normalize(input.roleTitle);

    const [existing] = await db
      .select({ id: applications.id })
      .from(applications)
      .where(
        and(
          eq(applications.userId, userId),
          eq(applications.companyNormalized, companyNorm),
          eq(applications.roleNormalized, roleNorm),
        ),
      )
      .limit(1);
    if (existing) {
      return NextResponse.json(
        {
          error: "An application for this company + role already exists.",
          existingId: existing.id,
        },
        { status: 409 },
      );
    }

    const id = newId("app");
    const appliedAt = input.appliedAt ? new Date(input.appliedAt) : undefined;
    await db.insert(applications).values({
      id,
      userId,
      company: input.company,
      companyNormalized: companyNorm,
      roleTitle: input.roleTitle,
      roleNormalized: roleNorm,
      jdText: input.jdText ?? "",
      jdUrl: input.jdUrl || undefined,
      status: input.status,
      variant: "manual",
      referralSource: input.referralSource,
      notes: input.notes || undefined,
      ...(appliedAt && !Number.isNaN(appliedAt.getTime()) ? { appliedAt } : {}),
    });
    await db.insert(statusEvents).values({
      id: newId("se"),
      applicationId: id,
      fromStatus: null,
      toStatus: input.status,
      source: "manual",
      note: "Created manually (hand-tailored submission)",
    });
    return NextResponse.json({ id });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to create application";
    const status = /unauthorized/i.test(msg) ? 401 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
