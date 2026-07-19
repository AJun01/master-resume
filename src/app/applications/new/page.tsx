"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  APPLICATION_STATUSES,
  STATUS_META,
} from "@/lib/applications/status-meta";

const REFERRAL_OPTIONS = [
  { value: "direct", label: "Direct apply" },
  { value: "referral", label: "Referral" },
  { value: "recruiter", label: "Recruiter" },
  { value: "linkedin_easy_apply", label: "LinkedIn Easy Apply" },
];

/** Statuses that make sense for a manually recorded submission (the pipeline
 * pre-stages like draft/jd_analyzed/tailored are pipeline-only). */
const MANUAL_STATUSES = APPLICATION_STATUSES.filter(
  (s) => STATUS_META[s].group !== "pre",
);

/**
 * Traditional application entry (no tailor run, no scores): record a
 * hand-tailored resume submission. Lands in the same applications table and
 * board with a "Manual" tag.
 */
export default function NewApplicationPage() {
  const router = useRouter();
  const [company, setCompany] = useState("");
  const [roleTitle, setRoleTitle] = useState("");
  const [status, setStatus] = useState("applied");
  const [appliedAt, setAppliedAt] = useState(
    new Date().toISOString().slice(0, 10),
  );
  const [referralSource, setReferralSource] = useState("direct");
  const [jdUrl, setJdUrl] = useState("");
  const [jdText, setJdText] = useState("");
  const [resumeFile, setResumeFile] = useState("");
  /** Sandbox version history; null = sandbox unavailable → free-text fallback. */
  const [versions, setVersions] = useState<
    { file: string; label: string; dateIso: string }[] | null
  >(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [existingId, setExistingId] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/sandbox", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.available && Array.isArray(d.versions)) {
          setVersions(d.versions);
          // newest version preselected — the usual case right after a print
          if (d.versions[0]) setResumeFile(d.versions[0].file);
        } else {
          setVersions(null);
        }
      })
      .catch(() => setVersions(null));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setExistingId(null);
    try {
      const res = await fetch("/api/applications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          company,
          roleTitle,
          status,
          appliedAt: appliedAt || undefined,
          referralSource,
          jdUrl: jdUrl || undefined,
          jdText: jdText || undefined,
          notes: resumeFile ? `Sent: ${resumeFile}` : undefined,
        }),
      });
      const d = await res.json();
      if (res.status === 409) {
        setExistingId(d.existingId ?? null);
        throw new Error(d.error);
      }
      if (!res.ok) throw new Error(d.error || "Failed to create");
      router.push(`/applications/${d.id}`);
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : "Failed to create");
      setBusy(false);
    }
  }

  const field =
    "w-full rounded border border-line bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-accent";

  return (
    <div className="mx-auto max-w-2xl px-6 py-10">
      <h1 className="text-lg font-semibold">Add manual application</h1>
      <p className="mt-1 text-sm text-muted">
        Record a hand-tailored submission (e.g. a sandbox-edited resume). No
        tailor run, no scores — it joins the board with a{" "}
        <span className="rounded bg-amber-500/15 px-1 py-0.5 text-[11px] font-medium text-amber-600">
          Manual
        </span>{" "}
        tag and full status tracking.
      </p>

      {error && (
        <div className="mt-4 rounded border-l-2 border-danger bg-danger/5 px-3 py-2 text-sm text-danger">
          {error}
          {existingId && (
            <>
              {" "}
              <Link href={`/applications/${existingId}`} className="underline">
                Open the existing application →
              </Link>
            </>
          )}
        </div>
      )}

      <form onSubmit={submit} className="mt-6 space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="mb-1 block text-xs text-muted">Company *</label>
            <input
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              required
              className={field}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-muted">Role title *</label>
            <input
              value={roleTitle}
              onChange={(e) => setRoleTitle(e.target.value)}
              required
              className={field}
            />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-4">
          <div>
            <label className="mb-1 block text-xs text-muted">Status</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className={field}
            >
              {MANUAL_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_META[s].label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-muted">Applied on</label>
            <input
              type="date"
              value={appliedAt}
              onChange={(e) => setAppliedAt(e.target.value)}
              className={field}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-muted">Channel</label>
            <select
              value={referralSource}
              onChange={(e) => setReferralSource(e.target.value)}
              className={field}
            >
              {REFERRAL_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs text-muted">Job URL</label>
          <input
            value={jdUrl}
            onChange={(e) => setJdUrl(e.target.value)}
            placeholder="https://…"
            className={field}
          />
        </div>

        <div>
          <label className="mb-1 block text-xs text-muted">
            Resume version sent
          </label>
          {versions ? (
            <select
              value={resumeFile}
              onChange={(e) => setResumeFile(e.target.value)}
              className={field}
            >
              <option value="">(not specified)</option>
              {versions.map((v) => (
                <option key={v.file} value={v.file}>
                  {v.label} · {v.dateIso.slice(0, 10)} · {v.file}
                </option>
              ))}
            </select>
          ) : (
            <input
              value={resumeFile}
              onChange={(e) => setResumeFile(e.target.value)}
              placeholder="Resume_Yujun_Liu_7.16.26.pdf (sandbox unavailable — type manually)"
              className={field}
            />
          )}
        </div>

        <div>
          <label className="mb-1 block text-xs text-muted">
            Job description (optional — enables Gmail matching context)
          </label>
          <textarea
            value={jdText}
            onChange={(e) => setJdText(e.target.value)}
            rows={5}
            className={field}
          />
        </div>

        <div className="flex items-center gap-3">
          <button
            type="submit"
            disabled={busy}
            className="rounded bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
          >
            {busy ? "Creating…" : "Create application"}
          </button>
          <Link href="/applications" className="text-sm text-muted hover:text-ink">
            Cancel
          </Link>
        </div>
      </form>
    </div>
  );
}
