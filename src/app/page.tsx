import Link from "next/link";
import { getBoardData } from "@/lib/applications/analytics";
import { StatusBadge } from "@/components/StatusBadge";
import { fmtDate, scoreColor } from "@/lib/ui/format";

export const dynamic = "force-dynamic";

export default async function Board() {
  const data = await getBoardData();

  if (data.total === 0) {
    return (
      <div className="mx-auto max-w-2xl px-6 py-20 text-center">
        <h1 className="text-2xl font-semibold">Monitor Board</h1>
        <p className="mt-3 text-muted">
          No applications yet. Tailor your first resume to get started.
        </p>
        <Link
          href="/tailor"
          className="mt-6 inline-block rounded bg-accent px-5 py-2.5 text-sm font-medium text-white hover:bg-accent-hover"
        >
          Tailor a Resume
        </Link>
      </div>
    );
  }

  const maxFunnel = Math.max(...data.funnel.map((f) => f.count), 1);

  return (
    <div className="mx-auto max-w-6xl px-6 py-8">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-lg font-semibold">Monitor Board</h1>
        <div className="flex gap-2">
          <a
            href="/api/backup"
            className="rounded border border-line bg-surface px-3 py-2 text-sm hover:bg-canvas"
            title="Download a JSON snapshot of all data"
          >
            Download backup
          </a>
          <form action="/api/backup" method="post">
            <button
              type="submit"
              className="rounded border border-line bg-surface px-3 py-2 text-sm hover:bg-canvas"
              title="Save a binary backup to data/backups"
            >
              Backup now
            </button>
          </form>
          <form action="/api/gmail/sync" method="post">
            <button
              type="submit"
              className="rounded border border-line bg-surface px-3 py-2 text-sm hover:bg-canvas"
            >
              Sync Gmail
            </button>
          </form>
          <Link
            href="/tailor"
            className="rounded bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover"
          >
            New Tailor
          </Link>
        </div>
      </div>

      {/* Top stats */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Total applications" value={`${data.total}`} />
        <Stat
          label="Interview rate"
          value={`${Math.round(data.interviewRate * 100)}%`}
          className={scoreColor(data.interviewRate * 100)}
        />
        <Stat
          label="Tailored lift"
          value={`${Math.round(data.variantLift.tailored.rate * 100)}%`}
          hint={`baseline ${Math.round(data.variantLift.baseline.rate * 100)}%`}
        />
        <Stat
          label="Pending review"
          value={`${
            data.pending.qaBlocked.length +
            data.pending.notApplied.length +
            data.pending.ghostRisk.length
          }`}
        />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Funnel */}
        <div className="lg:col-span-2 rounded-md border border-line bg-surface p-4">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">
            Pipeline funnel
          </h2>
          <div className="mt-3 space-y-2">
            {data.funnel.map((f) => (
              <div key={f.status} className="flex items-center gap-3 text-sm">
                <span className="w-28 shrink-0 text-muted">{f.label}</span>
                <div className="h-5 flex-1 rounded bg-canvas">
                  <div
                    className="h-5 rounded bg-accent/70"
                    style={{ width: `${(f.count / maxFunnel) * 100}%` }}
                  />
                </div>
                <span className="w-8 text-right font-medium">{f.count}</span>
              </div>
            ))}
          </div>

          {/* Channel breakdown */}
          <h2 className="mt-6 text-xs font-semibold uppercase tracking-wide text-muted">
            Channel conversion
          </h2>
          <table className="mt-2 w-full text-sm">
            <thead className="text-left text-xs uppercase text-muted">
              <tr>
                <th className="py-1">Channel</th>
                <th className="py-1">Total</th>
                <th className="py-1">Interviews</th>
                <th className="py-1">Rate</th>
              </tr>
            </thead>
            <tbody>
              {data.channelStats.map((c) => (
                <tr key={c.channel} className="border-t border-line">
                  <td className="py-1">{c.channel}</td>
                  <td className="py-1">{c.total}</td>
                  <td className="py-1">{c.interviews}</td>
                  <td className="py-1 font-medium">
                    {Math.round(c.rate * 100)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Pending queues */}
        <div className="space-y-4">
          <Queue
            title="QA blocked"
            tone="danger"
            items={data.pending.qaBlocked.map((q) => ({
              id: q.id,
              text: `${q.company} · ${q.roleTitle}`,
            }))}
          />
          <Queue
            title="Tailored but not applied (>7d)"
            tone="warn"
            items={data.pending.notApplied.map((q) => ({
              id: q.id,
              text: `${q.company} · ${q.roleTitle} (${q.days}d)`,
            }))}
          />
          <Queue
            title="Ghost risk (>21d, no reply)"
            tone="warn"
            items={data.pending.ghostRisk.map((q) => ({
              id: q.id,
              text: `${q.company} · ${q.roleTitle} (${q.days}d)`,
            }))}
          />
          {data.pending.emailsToReview > 0 && (
            <Link
              href="/emails"
              className="block rounded-md border border-warn/40 bg-warn/5 p-4 text-sm hover:bg-warn/10"
            >
              <span className="font-medium text-warn">
                {data.pending.emailsToReview} email
                {data.pending.emailsToReview > 1 ? "s" : ""} to review
              </span>
              <span className="mt-0.5 block text-xs text-muted">
                Low-confidence or unmatched recruiting emails → triage
              </span>
            </Link>
          )}
        </div>
      </div>

      {/* Recent */}
      <div className="mt-6 overflow-hidden rounded-md border border-line bg-surface">
        <div className="border-b border-line px-4 py-2 text-xs font-semibold uppercase tracking-wide text-muted">
          Recent applications
        </div>
        <table className="w-full text-sm">
          <tbody>
            {data.recent.map((a) => (
              <tr key={a.id} className="border-b border-line last:border-0 hover:bg-canvas">
                <td className="px-4 py-2 font-medium">
                  <Link href={`/applications/${a.id}`} className="hover:underline">
                    {a.company}
                  </Link>
                </td>
                <td className="px-4 py-2 text-muted">{a.roleTitle}</td>
                <td className={`px-4 py-2 ${scoreColor(a.atsScore)}`}>
                  {a.atsScore ?? "—"}
                </td>
                <td className="px-4 py-2">
                  <StatusBadge status={a.status} />
                </td>
                <td className="px-4 py-2 text-xs text-muted">
                  {fmtDate(a.updatedAt)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  hint,
  className = "",
}: {
  label: string;
  value: string;
  hint?: string;
  className?: string;
}) {
  return (
    <div className="rounded-md border border-line bg-surface p-3">
      <div className="text-xs text-muted">{label}</div>
      <div className={`mt-0.5 text-lg font-semibold ${className}`}>{value}</div>
      {hint && <div className="text-[11px] text-muted">{hint}</div>}
    </div>
  );
}

function Queue({
  title,
  tone,
  items,
}: {
  title: string;
  tone: "danger" | "warn";
  items: { id: string; text: string }[];
}) {
  const border = tone === "danger" ? "border-danger/40" : "border-warn/40";
  return (
    <div className="rounded-md border border-line bg-surface p-4">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">
        {title} ({items.length})
      </h2>
      {items.length === 0 ? (
        <p className="mt-2 text-xs text-muted">Nothing here.</p>
      ) : (
        <ul className="mt-2 space-y-1">
          {items.map((i) => (
            <li key={i.id}>
              <Link
                href={`/applications/${i.id}`}
                className={`block rounded border-l-2 ${border} bg-canvas px-2 py-1 text-xs hover:underline`}
              >
                {i.text}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
