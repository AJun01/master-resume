import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { applications } from "@/lib/db/schema";
import { currentUserId } from "@/lib/auth/current-user";
import { fmtDate } from "@/lib/ui/format";

export const runtime = "nodejs";

function csvCell(v: unknown): string {
  const s = v == null ? "" : String(v);
  return `"${s.replace(/"/g, '""')}"`;
}

/** Export all applications as CSV for offline analysis. */
export async function GET() {
  const uid = await currentUserId();
  const rows = await db
    .select()
    .from(applications)
    .where(eq(applications.userId, uid))
    .orderBy(desc(applications.updatedAt));

  const header = [
    "Company",
    "Role",
    "Status",
    "Variant",
    "Channel",
    "ATS Score",
    "Change Ratio",
    "Applied At",
    "JD URL",
    "Notes",
  ];

  const lines = [header.map(csvCell).join(",")];
  for (const a of rows) {
    lines.push(
      [
        a.company,
        a.roleTitle,
        a.status,
        a.variant,
        a.referralSource,
        a.atsScore ?? "",
        a.changeRatio != null ? a.changeRatio.toFixed(2) : "",
        a.appliedAt ? fmtDate(a.appliedAt) : "",
        a.jdUrl ?? "",
        a.notes ?? "",
      ]
        .map(csvCell)
        .join(","),
    );
  }

  return new NextResponse(lines.join("\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="applications_${new Date()
        .toISOString()
        .slice(0, 10)}.csv"`,
    },
  });
}
