"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

interface Pick {
  leadId: string;
  rank: number;
  company: string;
  title: string;
  locations: string[];
  remote: boolean | null;
  url: string;
  jdComplete: boolean;
  sourceKind: string;
  postedAtClaim: string | null;
  firstSeenAt: string;
  lexicalScore: number;
  llmScore: number | null;
  reasons: string[];
  status: string;
}

interface Batch {
  id: string;
  status: string;
  progress: string | null;
  error: string | null;
  leadsFound: number | null;
  leadsPicked: number | null;
  batchDate: string;
}

const SOURCE_LABEL: Record<string, string> = {
  ats_greenhouse: "Greenhouse",
  ats_lever: "Lever",
  ats_ashby: "Ashby",
  jsearch: "JSearch",
  adzuna: "Adzuna",
};

export default function LeadsPage() {
  const [batch, setBatch] = useState<Batch | null>(null);
  const [picks, setPicks] = useState<Pick[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const router = useRouter();

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/leads");
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Failed to load leads");
      setBatch(d.batch);
      setPicks(d.picks ?? []);
      setError(null);
      return d.batch as Batch | null;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load leads");
      return null;
    }
  }, []);

  // Poll while a batch is running.
  useEffect(() => {
    load();
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [load]);

  useEffect(() => {
    const live = batch && (batch.status === "queued" || batch.status === "active");
    if (live && !pollRef.current) {
      pollRef.current = setInterval(load, 2500);
    }
    if (!live && pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, [batch, load]);

  async function refresh(force: boolean) {
    setRefreshing(true);
    try {
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ force }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Refresh failed");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Refresh failed");
    } finally {
      setRefreshing(false);
    }
  }

  async function dismiss(leadId: string) {
    setPicks((p) => p.filter((x) => x.leadId !== leadId));
    await fetch(`/api/leads/${leadId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "dismissed" }),
    }).catch(() => {});
  }

  function tailor(leadId: string) {
    router.push(`/tailor?lead=${encodeURIComponent(leadId)}`);
  }

  const live = batch && (batch.status === "queued" || batch.status === "active");
  const score = (p: Pick) =>
    p.llmScore != null ? Math.round(p.llmScore) : Math.round(p.lexicalScore * 100);

  return (
    <div className="mx-auto max-w-4xl px-6 py-10">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold">Today&apos;s leads</h1>
          <p className="mt-1 text-sm text-muted">
            Fresh postings matched against your master resume — one curated
            batch per day, deduplicated against everything you&apos;ve seen.
          </p>
        </div>
        <button
          onClick={() => refresh(batch?.status === "completed" || batch?.status === "failed")}
          disabled={refreshing || Boolean(live)}
          className="rounded bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
        >
          {live ? "Refreshing…" : batch ? "Re-run today" : "Fetch today's leads"}
        </button>
      </div>

      {live && (
        <div className="mt-4 rounded border-l-2 border-accent bg-accent/5 px-3 py-2 text-sm text-muted">
          {batch?.progress || "queued…"}
        </div>
      )}
      {batch?.status === "failed" && (
        <div className="mt-4 rounded border-l-2 border-danger bg-danger/5 px-3 py-2 text-sm text-danger">
          Refresh failed: {batch.error}
        </div>
      )}
      {batch?.status === "completed" && batch.error && (
        <div className="mt-4 rounded border-l-2 border-line bg-surface px-3 py-2 text-xs text-muted">
          {batch.error}
        </div>
      )}
      {error && (
        <div className="mt-4 rounded border-l-2 border-danger bg-danger/5 px-3 py-2 text-sm text-danger">
          {error}
        </div>
      )}

      <ul className="mt-6 space-y-3">
        {picks.length === 0 && !live && (
          <li className="rounded-md border border-line bg-surface p-6 text-center text-sm text-muted">
            {batch?.status === "completed"
              ? "No new matching postings today — check back tomorrow."
              : "No batch yet today. Hit the button to fetch and score fresh postings."}
          </li>
        )}
        {picks.map((p) => (
          <li
            key={p.leadId}
            className={`rounded-md border border-line bg-surface p-4 ${
              p.status === "dismissed" ? "opacity-50" : ""
            }`}
          >
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="rounded bg-accent/10 px-1.5 py-0.5 text-xs font-semibold text-accent">
                    {score(p)}
                  </span>
                  <h2 className="truncate text-sm font-semibold text-ink">
                    {p.title}
                  </h2>
                </div>
                <div className="mt-1 text-xs text-muted">
                  {p.company}
                  {p.locations[0] ? ` · ${p.locations[0]}` : ""}
                  {p.remote ? " · Remote" : ""}
                  {" · "}
                  <span className="rounded bg-canvas px-1 py-0.5">
                    {SOURCE_LABEL[p.sourceKind] ?? p.sourceKind}
                  </span>
                  {!p.jdComplete && (
                    <span className="ml-1 rounded bg-canvas px-1 py-0.5" title="Snippet only — open the source for the full JD">
                      snippet
                    </span>
                  )}
                </div>
                {p.reasons.length > 0 && (
                  <div className="mt-2 text-xs text-muted">
                    {p.reasons.slice(0, 3).join(" · ")}
                  </div>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <a
                  href={p.url}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded border border-line px-2.5 py-1 text-xs hover:bg-canvas"
                >
                  Open
                </a>
                {p.jdComplete && (
                  <button
                    onClick={() => tailor(p.leadId)}
                    className="rounded bg-accent px-2.5 py-1 text-xs font-medium text-white hover:bg-accent-hover"
                  >
                    Tailor
                  </button>
                )}
                <button
                  onClick={() => dismiss(p.leadId)}
                  className="rounded border border-line px-2.5 py-1 text-xs text-muted hover:bg-canvas"
                >
                  ✕
                </button>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
