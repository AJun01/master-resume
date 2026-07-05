"use client";

import { useState } from "react";

type Kind = "why_me" | "why_them" | "referral";

const META: Record<Kind, { label: string; blurb: string }> = {
  why_me: {
    label: "Why me",
    blurb: "Why you're a strong fit for this role — grounded in your real experience.",
  },
  why_them: {
    label: "Why them",
    blurb: "Why you want to work here — tied to this company's mission & role.",
  },
  referral: {
    label: "Referral note",
    blurb:
      "Plain-spoken referral: 2-3 JD-relevant traits, each proven by a different project — your referrer pastes it and adds the relationship details.",
  },
};

/**
 * On-demand AI drafts for application questions: "Why me" (fit) and "Why them"
 * (motivation), generated from the JD + your master. Lazy — only spends tokens
 * when you click. Copy the draft and edit to taste.
 */
export function ApplicationDraftPanel({ applicationId }: { applicationId: string }) {
  const [loading, setLoading] = useState<Kind | null>(null);
  const [drafts, setDrafts] = useState<Partial<Record<Kind, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<Kind | null>(null);

  async function generate(kind: Kind) {
    setLoading(kind);
    setError(null);
    try {
      const res = await fetch(`/api/applications/${applicationId}/draft`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Generation failed");
      setDrafts((d) => ({ ...d, [kind]: data.draft as string }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Generation failed");
    } finally {
      setLoading(null);
    }
  }

  async function copy(kind: Kind) {
    const text = drafts[kind];
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      setTimeout(() => setCopied((c) => (c === kind ? null : c)), 1500);
    } catch {
      /* clipboard blocked — user can select manually */
    }
  }

  return (
    <div className="rounded-md border border-line bg-surface p-4">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">
        Application answers — AI draft
      </h2>
      <p className="mt-0.5 text-[11px] text-muted">
        Drafts for the usual application questions, grounded in this JD + your
        master. Generate, copy, edit.
      </p>

      {error && (
        <div className="mt-2 rounded border-l-2 border-danger bg-danger/5 px-2 py-1 text-xs text-danger">
          {error}
        </div>
      )}

      <div className="mt-3 space-y-3">
        {(Object.keys(META) as Kind[]).map((kind) => (
          <div key={kind} className="rounded border border-line bg-canvas p-2.5">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-xs font-medium text-ink">{META[kind].label}</div>
                <div className="text-[11px] text-muted">{META[kind].blurb}</div>
              </div>
              <div className="flex items-center gap-1.5">
                {drafts[kind] && (
                  <button
                    onClick={() => copy(kind)}
                    className="rounded border border-line px-2 py-1 text-[11px] hover:bg-surface"
                  >
                    {copied === kind ? "Copied ✓" : "Copy"}
                  </button>
                )}
                <button
                  onClick={() => generate(kind)}
                  disabled={loading !== null}
                  className="rounded bg-accent px-2.5 py-1 text-[11px] font-medium text-white hover:bg-accent-hover disabled:opacity-50"
                >
                  {loading === kind
                    ? "Drafting…"
                    : drafts[kind]
                      ? "Regenerate"
                      : "Generate"}
                </button>
              </div>
            </div>
            {drafts[kind] && (
              <p className="mt-2 whitespace-pre-wrap border-t border-line pt-2 text-xs leading-relaxed text-ink">
                {drafts[kind]}
              </p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
