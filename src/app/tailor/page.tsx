"use client";

import { useRef, useState } from "react";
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
  const [activeStep, setActiveStep] = useState(-1);
  const [liveLabel, setLiveLabel] = useState<string | null>(null);
  const [result, setResult] = useState<DoneResult | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  async function runTailor() {
    setError(null);
    setResult(null);
    setActiveStep(-1);
    setLiveLabel(null);
    if (jdText.trim().length < 20) {
      setError("Paste a fuller job description first.");
      return;
    }
    setLoading(true);

    const controller = new AbortController();
    abortRef.current = controller;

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
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Tailoring failed");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let finished = false;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const chunks = buffer.split("\n\n");
        buffer = chunks.pop() ?? "";
        for (const chunk of chunks) {
          const line = chunk.trim();
          if (!line.startsWith("data:")) continue;
          const evt = JSON.parse(line.slice(5).trim());

          if (evt.type === "progress") {
            setActiveStep(evt.index - 1);
            setLiveLabel(typeof evt.label === "string" ? evt.label : null);
          } else if (evt.type === "done") {
            finished = true;
            setActiveStep(STEPS.length);
            setResult(evt as DoneResult);
          } else if (evt.type === "error") {
            throw new Error(evt.message || "Tailoring failed");
          }
        }
      }

      // Stream ended without done/error → connection was cut mid-run (e.g. a
      // dev rebuild). The server aborts the run; surface it instead of
      // freezing on the current step forever.
      if (!finished) {
        throw new Error(
          "Progress stream was interrupted; the run was aborted server-side. Check the application list before retrying — a version may already have been saved.",
        );
      }
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      setError(e instanceof Error ? e.message : "Tailoring failed");
    } finally {
      setLoading(false);
      abortRef.current = null;
    }
  }

  return (
    <div className="mx-auto max-w-2xl px-6 py-10">
      <h1 className="text-lg font-semibold">Tailor a resume</h1>
      <p className="mt-1 text-sm text-muted">
        Paste a job description. Your verified baseline is kept by default and
        only aligned to what the JD clearly warrants. Review, edit, and export
        on the application page.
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

        {!result && (
          <button
            onClick={runTailor}
            disabled={loading}
            className="w-full rounded bg-accent px-4 py-2.5 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
          >
            {loading ? "Tailoring…" : "Tailor Resume"}
          </button>
        )}

        {error && (
          <div className="rounded border-l-2 border-danger bg-danger/5 px-3 py-2 text-sm text-danger">
            {error}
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
                onClick={() => {
                  setResult(null);
                  setActiveStep(-1);
                  setJdText("");
                }}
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
