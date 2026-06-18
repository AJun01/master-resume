"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import type { TailorResponse } from "@/lib/ui/types";
import { QaPanel } from "@/components/tailor/QaPanel";
import { DiffPanel } from "@/components/tailor/DiffPanel";
import { ResumeEditor } from "@/components/resume/ResumeEditor";

const REFERRAL_OPTIONS = [
  { value: "direct", label: "Direct apply" },
  { value: "referral", label: "Referral" },
  { value: "recruiter", label: "Recruiter" },
  { value: "linkedin_easy_apply", label: "LinkedIn Easy Apply" },
];

export default function TailorPage() {
  const [jdText, setJdText] = useState("");
  const [company, setCompany] = useState("");
  const [roleTitle, setRoleTitle] = useState("");
  const [referralSource, setReferralSource] = useState("direct");
  const [jdUrl, setJdUrl] = useState("");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TailorResponse | null>(null);

  const [checks, setChecks] = useState({
    ats: false,
    blockers: false,
    firstBullet: false,
    filename: false,
    channel: false,
  });
  const [exporting, setExporting] = useState(false);
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const [currentHtml, setCurrentHtml] = useState<string>("");

  const handleHtmlChange = useCallback((html: string) => {
    setCurrentHtml(html);
  }, []);

  async function runTailor() {
    setError(null);
    setResult(null);
    setExportMsg(null);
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
      if (!res.ok) throw new Error(data.error || "Tailoring failed");
      const tailored = data as TailorResponse;
      setResult(tailored);
      setCurrentHtml(tailored.html);
      setChecks({
        ats: false,
        blockers: data.qa.passed,
        firstBullet: false,
        filename: false,
        channel: referralSource !== "direct",
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Tailoring failed");
    } finally {
      setLoading(false);
    }
  }

  const allChecked = Object.values(checks).every(Boolean);

  async function exportPdf(force: boolean) {
    if (!result) return;
    setExporting(true);
    setExportMsg(null);
    try {
      const res = await fetch("/api/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resumeVersionId: result.resumeVersionId,
          html: currentHtml || result.html,
          force,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Export failed");
      setExportMsg(
        `PDF saved (${data.pageCount} page${data.pageCount > 1 ? "s" : ""}): ${data.pdfPath}`,
      );
    } catch (e) {
      setExportMsg(e instanceof Error ? e.message : "Export failed");
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-0 lg:grid-cols-2">
      {/* ---------------- Left: inputs ---------------- */}
      <section className="flex h-[calc(100vh-53px)] flex-col overflow-auto border-r border-line p-5 scroll-thin">
        <h1 className="text-sm font-semibold uppercase tracking-wide text-muted">
          Job Description
        </h1>
        <textarea
          value={jdText}
          onChange={(e) => setJdText(e.target.value)}
          placeholder="Paste the full job description here…"
          className="mt-2 min-h-[280px] flex-1 resize-none rounded border border-line bg-surface p-3 text-sm leading-relaxed focus:border-accent focus:outline-none"
        />

        <div className="mt-4 grid grid-cols-2 gap-3">
          <Field label="Company (optional)">
            <input
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              placeholder="auto-detected from JD"
              className="input"
            />
          </Field>
          <Field label="Role title (optional)">
            <input
              value={roleTitle}
              onChange={(e) => setRoleTitle(e.target.value)}
              placeholder="auto-detected from JD"
              className="input"
            />
          </Field>
          <Field label="Application channel">
            <select
              value={referralSource}
              onChange={(e) => setReferralSource(e.target.value)}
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
              placeholder="https://…"
              className="input"
            />
          </Field>
        </div>

        <button
          onClick={runTailor}
          disabled={loading}
          className="mt-4 rounded bg-accent px-4 py-2.5 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
        >
          {loading ? "Tailoring… (~20-40s, 2 Claude calls)" : "Tailor Resume"}
        </button>

        {error && (
          <div className="mt-3 rounded border-l-2 border-danger bg-danger/5 px-3 py-2 text-sm text-danger">
            {error}
          </div>
        )}
        {result && (
          <div className="mt-3 text-xs text-muted">
            {result.company} · {result.roleTitle} · v{result.version} · est. $
            {result.costUSD.toFixed(3)} ·{" "}
            <Link
              href={`/applications/${result.applicationId}`}
              className="text-accent underline"
            >
              open application
            </Link>
          </div>
        )}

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
      </section>

      {/* ---------------- Right: results ---------------- */}
      <section className="flex h-[calc(100vh-53px)] flex-col overflow-auto p-5 scroll-thin">
        {!result && (
          <div className="m-auto max-w-sm text-center text-sm text-muted">
            <p className="font-medium text-ink">Conservative micro-tuning</p>
            <p className="mt-2">
              Your baseline resume is treated as a verified asset. The tailor
              keeps it by default and only adjusts what the JD clearly warrants —
              every change is shown with a reason.
            </p>
          </div>
        )}

        {result && (
          <div className="space-y-4">
            <QaPanel qa={result.qa} />

            {result.tailor.overall_strategy && (
              <div className="rounded-md border border-line bg-surface p-4 text-sm">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
                  Strategy
                </h3>
                <p className="mt-1">{result.tailor.overall_strategy}</p>
                {result.analysis.company_one_liner && (
                  <p className="mt-2 text-xs text-muted">
                    {result.analysis.company_one_liner} ·{" "}
                    {result.analysis.seniority} · {result.analysis.role_archetype}
                  </p>
                )}
              </div>
            )}

            <DiffPanel
              diffs={result.diffs}
              omissions={result.tailor.omissions}
            />

            <ResumeEditor
              resumeVersionId={result.resumeVersionId}
              initialHtml={result.html}
              onHtmlChange={handleHtmlChange}
            />

            {/* Pre-submit checklist */}
            <div className="rounded-md border border-line bg-surface p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
                Before you apply
              </h3>
              <div className="mt-2 space-y-1.5 text-sm">
                <Check
                  checked={checks.ats}
                  onChange={(v) => setChecks((c) => ({ ...c, ats: v }))}
                  label={`ATS score ${result.qa.atsScore} reviewed (≥70 ideal)`}
                />
                <Check
                  checked={checks.blockers}
                  onChange={(v) => setChecks((c) => ({ ...c, blockers: v }))}
                  label={
                    result.qa.passed
                      ? "No QA blockers"
                      : "QA blockers acknowledged (override needed)"
                  }
                />
                <Check
                  checked={checks.firstBullet}
                  onChange={(v) =>
                    setChecks((c) => ({ ...c, firstBullet: v }))
                  }
                  label="Checked the first bullet of the most recent role"
                />
                <Check
                  checked={checks.filename}
                  onChange={(v) => setChecks((c) => ({ ...c, filename: v }))}
                  label="Filename / company / role correct"
                />
                <Check
                  checked={checks.channel}
                  onChange={(v) => setChecks((c) => ({ ...c, channel: v }))}
                  label="Application channel set (referral noted if any)"
                />
              </div>

              <div className="mt-3 flex items-center gap-3">
                <button
                  onClick={() => exportPdf(!result.qa.passed)}
                  disabled={exporting || !allChecked}
                  className="rounded bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
                >
                  {exporting ? "Generating PDF…" : "Export PDF"}
                </button>
                {!result.qa.passed && (
                  <span className="text-xs text-danger">
                    Export will force past QA blockers.
                  </span>
                )}
              </div>
              {exportMsg && (
                <p className="mt-2 break-all text-xs text-muted">{exportMsg}</p>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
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

function Check({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5"
      />
      <span>{label}</span>
    </label>
  );
}
