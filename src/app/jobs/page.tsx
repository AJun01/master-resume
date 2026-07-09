"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

interface JobRow {
  id: string;
  status: string;
  attempts: number;
  error: string | null;
  retryable: boolean | null;
  applicationId: string | null;
  createdAt: string;
  input: { company?: string; roleTitle?: string; jdText?: string } | null;
  result: { company?: string; roleTitle?: string; version?: number } | null;
}

interface DeadLetterRow {
  id: string;
  jobId: string;
  error: string | null;
  attempts: number | null;
  failedAt: string;
}

interface Usage {
  runs: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}
interface Limits {
  runs: number;
  costUsd: number;
}

const BADGE: Record<string, string> = {
  queued: "bg-canvas text-muted",
  active: "bg-accent/10 text-accent",
  completed: "bg-emerald-500/10 text-emerald-600",
  failed: "bg-danger/10 text-danger",
  dead: "bg-danger/15 text-danger",
  cancelled: "bg-canvas text-muted line-through",
};

export default function JobsPage() {
  const [jobs, setJobs] = useState<JobRow[]>([]);
  const [dead, setDead] = useState<DeadLetterRow[]>([]);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [limits, setLimits] = useState<Limits | null>(null);
  const [credits, setCredits] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/jobs");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load jobs");
      setJobs(data.jobs ?? []);
      setDead(data.deadLetters ?? []);
      setUsage(data.usage ?? null);
      setLimits(data.limits ?? null);
      setCredits(typeof data.credits === "number" ? data.credits : null);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load jobs");
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [load]);

  async function retry(id: string) {
    setRetrying(id);
    try {
      const res = await fetch(`/api/jobs/${id}/retry`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Retry failed");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Retry failed");
    } finally {
      setRetrying(null);
    }
  }

  const label = (j: JobRow) =>
    j.result?.company || j.input?.company || j.input?.jdText?.slice(0, 40) || "—";
  const role = (j: JobRow) => j.result?.roleTitle || j.input?.roleTitle || "";

  return (
    <div className="mx-auto max-w-4xl px-6 py-10">
      <h1 className="text-lg font-semibold">Tailor jobs</h1>
      <p className="mt-1 text-sm text-muted">
        Every queued tailor run and its outcome. Failed and dead-lettered jobs
        can be retried here — a fresh run is enqueued from the same input.
      </p>

      {usage && (
        <div className="mt-4 rounded-md border border-line bg-surface px-4 py-3 text-xs text-muted">
          <span className="font-medium text-ink">This month:</span>{" "}
          {usage.runs} run{usage.runs === 1 ? "" : "s"}
          {limits && limits.runs > 0 ? ` / ${limits.runs}` : ""} · est. $
          {usage.costUsd.toFixed(2)}
          {limits && limits.costUsd > 0
            ? ` / $${limits.costUsd.toFixed(2)}`
            : ""}{" "}
          · {(usage.inputTokens + usage.outputTokens).toLocaleString()} tokens
          {credits !== null
            ? ` · ${credits} credit${credits === 1 ? "" : "s"} left`
            : limits && limits.runs === 0 && limits.costUsd === 0
              ? " · no quota set"
              : ""}
        </div>
      )}

      {error && (
        <div className="mt-4 rounded border-l-2 border-danger bg-danger/5 px-3 py-2 text-sm text-danger">
          {error}
        </div>
      )}

      {dead.length > 0 && (
        <div className="mt-6 rounded-md border border-danger/40 bg-danger/5 p-4">
          <h2 className="text-sm font-medium text-danger">
            Dead-letter queue ({dead.length})
          </h2>
          <p className="mt-1 text-xs text-muted">
            Jobs whose retries were exhausted. Retry once the underlying issue
            (API capacity, config) is resolved.
          </p>
          <ul className="mt-3 space-y-2">
            {dead.map((d) => (
              <li
                key={d.id}
                className="flex items-center justify-between gap-3 text-xs"
              >
                <span className="min-w-0 flex-1 truncate text-muted">
                  <code className="text-ink">{d.jobId}</code> ·{" "}
                  {d.attempts ?? "?"} attempts · {d.error ?? "unknown error"}
                </span>
                <button
                  onClick={() => retry(d.jobId)}
                  disabled={retrying === d.jobId}
                  className="shrink-0 rounded border border-line px-2.5 py-1 hover:bg-canvas disabled:opacity-50"
                >
                  {retrying === d.jobId ? "Retrying…" : "Retry"}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-6 overflow-hidden rounded-md border border-line">
        <table className="w-full text-sm">
          <thead className="bg-surface text-left text-xs text-muted">
            <tr>
              <th className="px-3 py-2 font-medium">Company / Role</th>
              <th className="px-3 py-2 font-medium">Status</th>
              <th className="px-3 py-2 font-medium">Attempts</th>
              <th className="px-3 py-2 font-medium">Action</th>
            </tr>
          </thead>
          <tbody>
            {jobs.length === 0 && (
              <tr>
                <td colSpan={4} className="px-3 py-6 text-center text-muted">
                  No jobs yet. Tailor a resume to create one.
                </td>
              </tr>
            )}
            {jobs.map((j) => (
              <tr key={j.id} className="border-t border-line">
                <td className="px-3 py-2">
                  <div className="font-medium text-ink">{label(j)}</div>
                  {role(j) && (
                    <div className="text-xs text-muted">{role(j)}</div>
                  )}
                </td>
                <td className="px-3 py-2">
                  <span
                    className={`rounded px-1.5 py-0.5 text-xs ${
                      BADGE[j.status] ?? "bg-canvas text-muted"
                    }`}
                  >
                    {j.status}
                  </span>
                  {j.error && j.status !== "completed" && (
                    <div className="mt-1 max-w-xs truncate text-[11px] text-muted">
                      {j.error}
                    </div>
                  )}
                </td>
                <td className="px-3 py-2 text-muted">{j.attempts}</td>
                <td className="px-3 py-2">
                  {j.status === "completed" && j.applicationId ? (
                    <Link
                      href={`/applications/${j.applicationId}`}
                      className="text-accent hover:underline"
                    >
                      View →
                    </Link>
                  ) : j.status === "failed" || j.status === "dead" ? (
                    <button
                      onClick={() => retry(j.id)}
                      disabled={retrying === j.id}
                      className="rounded border border-line px-2.5 py-1 text-xs hover:bg-canvas disabled:opacity-50"
                    >
                      {retrying === j.id ? "Retrying…" : "Retry"}
                    </button>
                  ) : (
                    <span className="text-xs text-muted">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
