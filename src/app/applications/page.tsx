import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { applications } from "@/lib/db/schema";
import { currentUserId } from "@/lib/auth/current-user";
import { StatusBadge } from "@/components/StatusBadge";
import { VariantBadge } from "@/components/applications/VariantBadge";
import { DeleteApplicationButton } from "@/components/applications/DeleteApplicationButton";
import { fmtDate, scoreColor } from "@/lib/ui/format";

export const dynamic = "force-dynamic";

export default async function ApplicationsPage() {
  const uid = await currentUserId();
  const rows = await db
    .select()
    .from(applications)
    .where(eq(applications.userId, uid))
    .orderBy(desc(applications.updatedAt));

  return (
    <div className="mx-auto max-w-6xl px-6 py-8">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-lg font-semibold">Applications</h1>
        <div className="flex gap-2">
          <a
            href="/api/export/csv"
            className="rounded border border-line bg-surface px-3 py-2 text-sm hover:bg-canvas"
          >
            Export CSV
          </a>
          <Link
            href="/applications/new"
            className="rounded border border-line bg-surface px-3 py-2 text-sm hover:bg-canvas"
          >
            Add Manual
          </Link>
          <Link
            href="/tailor"
            className="rounded bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover"
          >
            New Tailor
          </Link>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-md border border-line bg-surface p-10 text-center text-sm text-muted">
          No applications yet. Start by tailoring against a job description.
        </div>
      ) : (
        <div className="overflow-hidden rounded-md border border-line bg-surface">
          <table className="w-full text-sm">
            <thead className="border-b border-line bg-canvas text-left text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-4 py-2">Company</th>
                <th className="px-4 py-2">Role</th>
                <th className="px-4 py-2">ATS</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2">Variant</th>
                <th className="px-4 py-2">Channel</th>
                <th className="px-4 py-2">Applied</th>
                <th className="px-4 py-2 w-20" />
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr
                  key={a.id}
                  className="border-b border-line last:border-0 hover:bg-canvas"
                >
                  <td className="px-4 py-2 font-medium">
                    <Link
                      href={`/applications/${a.id}`}
                      className="hover:underline"
                    >
                      {a.company}
                    </Link>
                  </td>
                  <td className="px-4 py-2 text-muted">{a.roleTitle}</td>
                  <td className={`px-4 py-2 font-medium ${scoreColor(a.atsScore)}`}>
                    {a.atsScore ?? "—"}
                  </td>
                  <td className="px-4 py-2">
                    <StatusBadge status={a.status} />
                  </td>
                  <td className="px-4 py-2">
                    <VariantBadge variant={a.variant} />
                  </td>
                  <td className="px-4 py-2 text-xs text-muted">
                    {a.referralSource}
                  </td>
                  <td className="px-4 py-2 text-xs text-muted">
                    {fmtDate(a.appliedAt)}
                  </td>
                  <td className="px-4 py-2">
                    <DeleteApplicationButton
                      applicationId={a.id}
                      company={a.company}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
