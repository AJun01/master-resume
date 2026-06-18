"use client";

import { useCallback, useEffect, useState } from "react";

export interface ResumeEditorProps {
  resumeVersionId: string;
  initialHtml: string;
  /** Tailwind height class, e.g. h-[600px] */
  heightClass?: string;
  /** Called after a successful save with the persisted HTML. */
  onSaved?: (html: string) => void;
  /** Fired whenever the working copy changes (for export with unsaved edits). */
  onHtmlChange?: (html: string) => void;
}

type Mode = "preview" | "edit";

export function ResumeEditor({
  resumeVersionId,
  initialHtml,
  heightClass = "h-[600px]",
  onSaved,
  onHtmlChange,
}: ResumeEditorProps) {
  const [mode, setMode] = useState<Mode>("preview");
  const [savedHtml, setSavedHtml] = useState(initialHtml);
  const [draftHtml, setDraftHtml] = useState(initialHtml);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const dirty = draftHtml !== savedHtml;

  useEffect(() => {
    setSavedHtml(initialHtml);
    setDraftHtml(initialHtml);
    setMessage(null);
    setError(null);
  }, [initialHtml, resumeVersionId]);

  function updateDraft(html: string) {
    setDraftHtml(html);
    setError(null);
    onHtmlChange?.(html);
  }

  const save = useCallback(async () => {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/resume-versions/${resumeVersionId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ html: draftHtml }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Save failed");

      setSavedHtml(draftHtml);
      onSaved?.(draftHtml);
      onHtmlChange?.(draftHtml);

      const parts = ["Saved to disk."];
      if (data.pdfCleared) parts.push("Previous PDF cleared — re-export when ready.");
      const warnings = (data.lint as { severity: string; message: string }[] | undefined)?.filter(
        (i) => i.severity === "warning",
      );
      if (warnings?.length) {
        parts.push(warnings.map((w) => w.message).join(" "));
      }
      setMessage(parts.join(" "));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }, [draftHtml, onSaved, resumeVersionId]);

  function discard() {
    setDraftHtml(savedHtml);
    setError(null);
    setMessage(null);
    onHtmlChange?.(savedHtml);
  }

  return (
    <div className="rounded-md border border-line bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-muted">
            Resume
          </span>
          {dirty && (
            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-900">
              Unsaved changes
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded border border-line text-xs">
            <button
              type="button"
              onClick={() => setMode("preview")}
              className={`px-2.5 py-1 ${mode === "preview" ? "bg-canvas font-medium" : "text-muted hover:bg-canvas/60"}`}
            >
              Preview
            </button>
            <button
              type="button"
              onClick={() => setMode("edit")}
              className={`border-l border-line px-2.5 py-1 ${mode === "edit" ? "bg-canvas font-medium" : "text-muted hover:bg-canvas/60"}`}
            >
              Edit HTML
            </button>
          </div>
          {dirty && (
            <button
              type="button"
              onClick={discard}
              disabled={saving}
              className="rounded border border-line px-2.5 py-1 text-xs text-muted hover:bg-canvas disabled:opacity-50"
            >
              Discard
            </button>
          )}
          <button
            type="button"
            onClick={save}
            disabled={saving || !dirty}
            className="rounded bg-accent px-2.5 py-1 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>

      {mode === "preview" ? (
        <iframe
          title="resume preview"
          srcDoc={draftHtml}
          className={`${heightClass} w-full rounded-b-md bg-white`}
        />
      ) : (
        <textarea
          value={draftHtml}
          onChange={(e) => updateDraft(e.target.value)}
          spellCheck={false}
          className={`${heightClass} w-full resize-y rounded-b-md border-0 bg-canvas p-3 font-mono text-[11px] leading-relaxed focus:outline-none focus:ring-1 focus:ring-accent scroll-thin`}
        />
      )}

      {mode === "edit" && (
        <p className="border-t border-line px-4 py-2 text-[11px] text-muted">
          Edit the full HTML document. Keep section headers (EDUCATION, SKILLS, etc.)
          and inlined CSS intact for ATS-safe output.
        </p>
      )}

      {error && (
        <p className="border-t border-line px-4 py-2 text-xs text-danger">{error}</p>
      )}
      {message && !error && (
        <p className="border-t border-line px-4 py-2 text-xs text-muted">{message}</p>
      )}
    </div>
  );
}
