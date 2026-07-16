"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";

const REFERRAL_OPTIONS = [
  { value: "direct", label: "Direct apply" },
  { value: "referral", label: "Referral" },
  { value: "recruiter", label: "Recruiter" },
  { value: "linkedin_easy_apply", label: "LinkedIn Easy Apply" },
];

const STEPS: { key: string; label: string }[] = [
  { key: "analyze", label: "Analyzing the job description" },
  { key: "tailor", label: "Tailoring your resume to the JD" },
  { key: "render", label: "Rendering the resume" },
  { key: "qa", label: "Running QA & ATS checks" },
  { key: "refine", label: "Scoring JD-fit" },
  { key: "save", label: "Saving" },
];

const ACTIVE_JOB_KEY = "tailor:activeJobId";

interface DoneResult {
  applicationId: string;
  version: number;
  company: string;
  roleTitle: string;
  strategy: string;
  atsScore: number;
  qaPassed: boolean;
  costUSD: number;
  criticScore: number | null;
  fitScore: number | null;
  jdFocus: string | null;
  objective: number;
  attempts: number;
  suggestionsCount: number;
}

export default function TailorPage() {
  const [jdText, setJdText] = useState("");
  const [company, setCompany] = useState("");
  const [roleTitle, setRoleTitle] = useState("");
  const [referralSource, setReferralSource] = useState("direct");
  const [jdUrl, setJdUrl] = useState("");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [activeStep, setActiveStep] = useState(-1);
  const [liveLabel, setLiveLabel] = useState<string | null>(null);
  const [result, setResult] = useState<DoneResult | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [needTopUp, setNeedTopUp] = useState(false);

  const esRef = useRef<EventSource | null>(null);
  const errCount = useRef(0);

  const cleanupStream = useCallback(() => {
    esRef.current?.close();
    esRef.current = null;
    try {
      sessionStorage.removeItem(ACTIVE_JOB_KEY);
    } catch {
      /* ignore */
    }
  }, []);

  const startStream = useCallback(
    (id: string) => {
      esRef.current?.close();
      errCount.current = 0;
      const es = new EventSource(
        `/api/tailor/stream?jobId=${encodeURIComponent(id)}`,
      );
      esRef.current = es;

      es.onmessage = (e) => {
        let evt: Record<string, unknown>;
        try {
          evt = JSON.parse(e.data);
        } catch {
          return;
        }
        // Any server message proves the stream is healthy. The stream is now
        // BOUNDED (~55s, hardening §2) and reconnects are routine, so only
        // consecutive silent failures should count toward giving up.
        errCount.current = 0;
        if (evt.type === "progress") {
          setActiveStep((evt.index as number) - 1);
          setLiveLabel(typeof evt.label === "string" ? evt.label : null);
        } else if (evt.type === "done") {
          setActiveStep(STEPS.length);
          setResult(evt as unknown as DoneResult);
          setLoading(false);
          cleanupStream();
        } else if (evt.type === "error") {
          setError((evt.message as string) || "Tailoring failed");
          setActiveStep(-1);
          setLoading(false);
          cleanupStream();
        }
      };

      // A transient drop makes EventSource auto-reconnect to the same jobId and
      // resume from the current step (the row is the source of truth). Only give
      // up after several consecutive failures so a stale id can't spin forever.
      es.onerror = () => {
        errCount.current += 1;
        if (errCount.current > 6) {
          setError("Lost connection to the job stream. Check the Jobs page.");
          setLoading(false);
          cleanupStream();
        }
      };
    },
    [cleanupStream],
  );

  // Resume a run in progress after a page reload / navigation (reconnect-safe).
  useEffect(() => {
    let id: string | null = null;
    try {
      id = sessionStorage.getItem(ACTIVE_JOB_KEY);
    } catch {
      /* ignore */
    }
    if (id) {
      setJobId(id);
      setLoading(true);
      setActiveStep(0);
      startStream(id);
    }
    return () => {
      esRef.current?.close();
    };
  }, [startStream]);

  // Leads handoff: /tailor?lead=<id> prefills JD/company/title from a picked
  // lead (window.location avoids the useSearchParams Suspense requirement).
  const leadIdRef = useRef<string | null>(null);
  useEffect(() => {
    const leadId = new URLSearchParams(window.location.search).get("lead");
    if (!leadId) return;
    leadIdRef.current = leadId;
    fetch(`/api/leads/${encodeURIComponent(leadId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d?.jdText) return;
        setJdText(d.jdText);
        setCompany(d.company ?? "");
        setRoleTitle(d.title ?? "");
        void fetch(`/api/leads/${encodeURIComponent(leadId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "viewed" }),
        });
      })
      .catch(() => {});
  }, []);

  // Credit preflight (credit model): warn before the user pastes a JD and
  // submits into a 402. Purely advisory — the enqueue route re-checks.
  useEffect(() => {
    fetch("/api/billing")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && d.billingEnabled && d.canAfford === false) setNeedTopUp(true);
      })
      .catch(() => {});
  }, []);

  async function runTailor() {
    setError(null);
    setNotice(null);
    setResult(null);
    setActiveStep(-1);
    setLiveLabel(null);
    if (jdText.trim().length < 20) {
      setError("Paste a fuller job description first.");
      return;
    }
    setLoading(true);

    try {
      const res = await fetch("/api/tailor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jdText,
          company: company || undefined,
          roleTitle: roleTitle || undefined,
          referralSource,
          jdUrl: jdUrl || undefined,
        }),
      });
      const data = await res.json();
      if (res.status === 402) setNeedTopUp(true);
      if (!res.ok) throw new Error(data.error || "Failed to enqueue");

      const id = data.jobId as string;
      setJobId(id);
      setActiveStep(0);
      // Close the leads loop: mark the source lead as tailored.
      if (leadIdRef.current) {
        void fetch(`/api/leads/${encodeURIComponent(leadIdRef.current)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "tailored" }),
        });
      }
      if (data.deduped) {
        setNotice(
          "This job description + resume was already tailored — showing the existing run.",
        );
      }
      try {
        sessionStorage.setItem(ACTIVE_JOB_KEY, id);
      } catch {
        /* ignore */
      }
      startStream(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to enqueue");
      setLoading(false);
    }
  }

  async function cancel() {
    if (!jobId) return;
    try {
      await fetch("/api/tailor/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobId }),
      });
      // The worker stops between stages; the stream will emit a cancelled error.
    } catch {
      /* the cooperative flag is set server-side regardless */
    }
  }

  function reset() {
    cleanupStream();
    setResult(null);
    setActiveStep(-1);
    setError(null);
    setNotice(null);
    setJobId(null);
    setLoading(false);
    setJdText("");
  }

  return (
    <div className="mx-auto max-w-2xl px-6 py-10">
      <h1 className="text-lg font-semibold">Tailor a resume</h1>
      <p className="mt-1 text-sm text-muted">
        Paste a job description. Your verified baseline is kept by default and
        only aligned to what the JD clearly warrants. The run is queued and
        processed by the worker — you can safely reload this page while it runs.
      </p>

      <div className="mt-6 space-y-4">
        <label className="block">
          <span className="mb-1 block text-xs text-muted">Job description</span>
          <textarea
            value={jdText}
            onChange={(e) => setJdText(e.target.value)}
            disabled={loading}
            placeholder="Paste the full job description here…"
            className="min-h-[240px] w-full resize-y rounded border border-line bg-surface p-3 text-sm leading-relaxed focus:border-accent focus:outline-none disabled:opacity-60 scroll-thin"
          />
        </label>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Company (optional)">
            <input
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              disabled={loading}
              placeholder="auto-detected from JD"
              className="input"
            />
          </Field>
          <Field label="Role title (optional)">
            <input
              value={roleTitle}
              onChange={(e) => setRoleTitle(e.target.value)}
              disabled={loading}
              placeholder="auto-detected from JD"
              className="input"
            />
          </Field>
          <Field label="Application channel">
            <select
              value={referralSource}
              onChange={(e) => setReferralSource(e.target.value)}
              disabled={loading}
              className="input"
            >
              {REFERRAL_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="JD URL (optional)">
            <input
              value={jdUrl}
              onChange={(e) => setJdUrl(e.target.value)}
              disabled={loading}
              placeholder="https://…"
              className="input"
            />
          </Field>
        </div>

        {!result && !loading && (
          <button
            onClick={runTailor}
            disabled={loading}
            className="w-full rounded bg-accent px-4 py-2.5 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
          >
            Tailor Resume
          </button>
        )}

        {notice && (
          <div className="rounded border-l-2 border-accent bg-accent/5 px-3 py-2 text-sm text-muted">
            {notice}
          </div>
        )}
        {needTopUp && (
          <div className="rounded border-l-2 border-danger bg-danger/5 px-3 py-2 text-sm text-danger">
            You&apos;re out of credits — tailoring is paused until you top up.{" "}
            <Link href="/billing" className="underline">
              Buy credits
            </Link>
          </div>
        )}
        {error && (
          <div className="rounded border-l-2 border-danger bg-danger/5 px-3 py-2 text-sm text-danger">
            {error}{" "}
            <Link href="/jobs" className="underline">
              View jobs
            </Link>
          </div>
        )}

        {/* Progress stepper */}
        {(loading || result) && (
          <ol className="mt-2 space-y-2.5 rounded-md border border-line bg-surface p-4">
            {STEPS.map((step, i) => {
              const state =
                activeStep > i || result
                  ? "done"
                  : activeStep === i
                    ? "active"
                    : "pending";
              return (
                <li key={step.key} className="flex items-center gap-3 text-sm">
                  <StepDot state={state} />
                  <span
                    className={
                      state === "pending"
                        ? "text-muted"
                        : state === "active"
                          ? "font-medium text-ink"
                          : "text-muted line-through decoration-line"
                    }
                  >
                    {state === "active" && liveLabel ? liveLabel : step.label}
                  </span>
                </li>
              );
            })}
            {loading && !result && (
              <li className="pt-1">
                <button
                  onClick={cancel}
                  className="text-xs text-muted underline hover:text-danger"
                >
                  Cancel this run
                </button>
              </li>
            )}
          </ol>
        )}

        {/* Done card */}
        {result && (
          <div className="rounded-md border border-line bg-surface p-5 text-center">
            <div className="text-sm font-medium text-ink">
              Tailoring complete
            </div>
            <p className="mt-1 text-xs text-muted">
              {result.company} · {result.roleTitle} · v{result.version} · ATS{" "}
              {result.atsScore} · {result.qaPassed ? "QA passed" : "QA blocked"}{" "}
              · est. ${result.costUSD.toFixed(3)}
            </p>
            <p className="mt-1 text-xs text-muted">
              {result.fitScore != null ? `JD-fit ${Math.round(result.fitScore)}/100 · ` : ""}
              {result.criticScore != null
                ? `Hiring-rubric ${Math.round(result.criticScore)}/120 · objective ${result.objective}/100`
                : `objective ${result.objective}/100`}
              {result.attempts > 1 ? " · re-tailored ✓" : ""}
              {result.suggestionsCount > 0
                ? ` · ${result.suggestionsCount} suggestions`
                : ""}
            </p>
            {result.jdFocus && (
              <p className="mx-auto mt-1 max-w-md text-left text-[11px] text-muted">
                JD focus: {result.jdFocus}
              </p>
            )}
            {result.strategy && (
              <p className="mx-auto mt-3 max-w-md text-left text-xs text-muted">
                {result.strategy}
              </p>
            )}
            <div className="mt-4 flex items-center justify-center gap-3">
              <Link
                href={`/applications/${result.applicationId}`}
                className="rounded bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover"
              >
                Go to this application →
              </Link>
              <button
                onClick={reset}
                className="rounded border border-line px-4 py-2 text-sm hover:bg-canvas"
              >
                Tailor another
              </button>
            </div>
          </div>
        )}
      </div>

      <style jsx>{`
        :global(.input) {
          width: 100%;
          border: 1px solid var(--border);
          border-radius: 4px;
          padding: 6px 10px;
          font-size: 13px;
          background: var(--surface);
        }
        :global(.input:focus) {
          outline: none;
          border-color: var(--accent);
        }
      `}</style>
    </div>
  );
}

function StepDot({ state }: { state: "pending" | "active" | "done" }) {
  if (state === "done") {
    return (
      <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-accent text-[10px] text-white">
        ✓
      </span>
    );
  }
  if (state === "active") {
    return (
      <span className="relative flex h-4 w-4 shrink-0 items-center justify-center">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent/40" />
        <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-accent" />
      </span>
    );
  }
  return (
    <span className="h-4 w-4 shrink-0 rounded-full border border-line bg-canvas" />
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs text-muted">{label}</span>
      {children}
    </label>
  );
}
