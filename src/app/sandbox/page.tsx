"use client";

import { useCallback, useEffect, useRef, useState } from "react";

interface Version {
  file: string;
  label: string;
  dateIso: string;
}

/**
 * Manual tailor sandbox: edit the real ~/Desktop/Resume source HTML on the
 * left, live preview on the right, quick-preview any dated manual version
 * from the top strip, and Print saves a PDF named with today's date per the
 * personal convention. Local-only feature (hidden on deployments).
 */
export default function SandboxPage() {
  const [available, setAvailable] = useState<boolean | null>(null);
  const [html, setHtml] = useState("");
  const [previewHtml, setPreviewHtml] = useState("");
  const [versions, setVersions] = useState<Version[]>([]);
  /** null = live preview; filename = that version's PDF in the right pane. */
  const [viewing, setViewing] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  /** print-preview awaiting confirmation (blob kept so save = same bytes). */
  const [preview, setPreview] = useState<{
    url: string;
    blob: Blob;
    pages: number;
    file: string;
  } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/sandbox", { cache: "no-store" });
    const d = await res.json();
    setAvailable(Boolean(d.available));
    if (d.available) {
      setVersions(d.versions ?? []);
      setPreviewHtml(d.previewHtml);
      // An unsaved draft from a previous visit beats the saved file — page
      // switches must never lose (or rewind) what was in the editor.
      let draft: string | null = null;
      try {
        draft = localStorage.getItem("sandbox:draft");
      } catch {
        /* private mode etc. */
      }
      if (draft && draft !== d.html) {
        setHtml(draft);
        setDirty(true);
        setNotice("Restored an unsaved draft from your last visit (not saved yet)");
      } else {
        setHtml(d.html);
        setDirty(false);
      }
    }
  }, []);

  useEffect(() => {
    load().catch(() => setAvailable(false));
  }, [load]);

  // Debounced live preview: re-inline the edited HTML client-side by swapping
  // just the body-relevant part — simplest correct approach is to let the
  // server's inlined CSS ride along: we regenerate preview from the editor
  // text and keep the <style> the server injected (it lives inside the html
  // string we render, so a plain srcdoc of the edited text loses style.css —
  // hence we strip the local link and prepend the last known <style>).
  const styleRef = useRef<string>("");
  useEffect(() => {
    const m = previewHtml.match(/<style>[\s\S]*?<\/style>/i);
    if (m) styleRef.current = m[0];
  }, [previewHtml]);

  function onEdit(next: string) {
    setHtml(next);
    setDirty(true);
    try {
      localStorage.setItem("sandbox:draft", next); // survives page switches
    } catch {
      /* ignore */
    }
    // Editing invalidates a pending print preview (it no longer matches).
    if (preview) {
      URL.revokeObjectURL(preview.url);
      setPreview(null);
    }
    setViewing(null); // typing returns you to the live pane
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      const stripped = next.replace(
        /<link[^>]*href=["']\.\/?style\.css["'][^>]*>/i,
        "",
      );
      setPreviewHtml(
        /<\/head>/i.test(stripped)
          ? stripped.replace(/<\/head>/i, `${styleRef.current}</head>`)
          : `${styleRef.current}${stripped}`,
      );
    }, 300);
  }

  async function save() {
    setBusy("save");
    setError(null);
    try {
      const res = await fetch("/api/sandbox", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ html }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Save failed");
      setPreviewHtml(d.previewHtml);
      setDirty(false);
      try {
        localStorage.removeItem("sandbox:draft"); // saved → draft obsolete
      } catch {
        /* ignore */
      }
      setNotice("Saved to resume.html (previous kept as .bak)");
      setTimeout(() => setNotice(null), 3000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(null);
    }
  }

  /** Phase 1: render a preview PDF (nothing written to disk yet). */
  async function print() {
    setBusy("print");
    setError(null);
    try {
      const res = await fetch("/api/sandbox/print", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ html }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || "Preview failed");
      }
      const blob = await res.blob();
      if (preview) URL.revokeObjectURL(preview.url);
      setPreview({
        url: URL.createObjectURL(blob),
        blob,
        pages: Number(res.headers.get("X-Page-Count") ?? 0),
        file: res.headers.get("X-File-Name") ?? "Resume.pdf",
      });
      setViewing(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Preview failed");
    } finally {
      setBusy(null);
    }
  }

  /** Phase 2: persist the EXACT previewed bytes under today's name. */
  async function confirmPrint() {
    if (!preview) return;
    setBusy("confirm");
    setError(null);
    try {
      const res = await fetch("/api/sandbox/print", {
        method: "PUT",
        headers: { "Content-Type": "application/pdf" },
        body: preview.blob,
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Save failed");
      setNotice(`Saved → ${d.file}`);
      setTimeout(() => setNotice(null), 5000);
      URL.revokeObjectURL(preview.url);
      setPreview(null);
      await load(); // version strip picks up the new file
      setViewing(d.file); // show the saved PDF on the right
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(null);
    }
  }

  function cancelPrint() {
    if (preview) URL.revokeObjectURL(preview.url);
    setPreview(null);
  }

  if (available === null) {
    return <div className="p-10 text-sm text-muted">Loading…</div>;
  }
  if (!available) {
    return (
      <div className="mx-auto max-w-2xl px-6 py-16 text-sm text-muted">
        The manual sandbox edits local files in your Resume folder and is only
        available when running on your own machine (folder not found here).
      </div>
    );
  }

  return (
    <div className="flex h-[calc(100vh-57px)] flex-col">
      {/* version strip */}
      <div className="flex items-center gap-2 overflow-x-auto border-b border-line bg-surface px-4 py-2">
        <button
          onClick={() => setViewing(null)}
          className={`shrink-0 rounded px-2.5 py-1 text-xs ${
            viewing === null
              ? "bg-accent text-white"
              : "border border-line text-muted hover:bg-canvas"
          }`}
        >
          Live
        </button>
        <span className="shrink-0 text-xs text-muted">|</span>
        {versions.map((v) => (
          <button
            key={v.file}
            onClick={() => setViewing(v.file)}
            title={v.file}
            className={`shrink-0 rounded px-2.5 py-1 text-xs ${
              viewing === v.file
                ? "bg-accent text-white"
                : "border border-line text-muted hover:bg-canvas"
            }`}
          >
            {v.label}
          </button>
        ))}
        {versions.length === 0 && (
          <span className="text-xs text-muted">no dated versions yet</span>
        )}
      </div>

      {(notice || error) && (
        <div
          className={`px-4 py-1.5 text-xs ${
            error ? "bg-danger/10 text-danger" : "bg-accent/10 text-accent"
          }`}
        >
          {error ?? notice}
        </div>
      )}

      {/* editor | preview */}
      <div className="grid min-h-0 flex-1 grid-cols-2">
        <div className="flex min-h-0 flex-col border-r border-line">
          <div className="flex items-center justify-between border-b border-line px-4 py-2">
            <span className="text-xs text-muted">
              resume.html{dirty ? " · unsaved" : ""}
            </span>
            <button
              onClick={save}
              disabled={busy !== null || !dirty}
              className="rounded bg-accent px-3 py-1 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-50"
            >
              {busy === "save" ? "Saving…" : "Save"}
            </button>
          </div>
          <textarea
            value={html}
            onChange={(e) => onEdit(e.target.value)}
            spellCheck={false}
            className="min-h-0 flex-1 resize-none bg-canvas p-4 font-mono text-xs leading-5 text-ink outline-none"
          />
        </div>

        <div className="flex min-h-0 flex-col">
          <div className="flex items-center justify-between border-b border-line px-4 py-2">
            <span className="text-xs text-muted">
              {preview
                ? `Print preview · ${preview.file} · ${preview.pages} page${preview.pages === 1 ? "" : "s"}`
                : viewing
                  ? `PDF · ${viewing}`
                  : "Live preview"}
            </span>
            {!preview && (
              <button
                onClick={print}
                disabled={busy !== null}
                className="rounded bg-accent px-3 py-1 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-50"
              >
                {busy === "print" ? "Rendering…" : "Print…"}
              </button>
            )}
          </div>
          {preview && (
            <div className="flex items-center justify-between gap-3 border-b border-line bg-amber-500/10 px-4 py-2">
              <span className="text-xs text-amber-700">
                Not saved yet — confirm to write{" "}
                <span className="font-medium">{preview.file}</span> to your
                Resume folder{preview.pages > 1 ? ` (⚠ ${preview.pages} pages)` : ""}
              </span>
              <div className="flex shrink-0 gap-2">
                <button
                  onClick={confirmPrint}
                  disabled={busy !== null}
                  className="rounded bg-accent px-3 py-1 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-50"
                >
                  {busy === "confirm" ? "Saving…" : "Confirm & save"}
                </button>
                <button
                  onClick={cancelPrint}
                  disabled={busy !== null}
                  className="rounded border border-line px-3 py-1 text-xs text-muted hover:bg-canvas"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
          {preview ? (
            <iframe
              src={preview.url}
              className="min-h-0 flex-1 bg-white"
              title="print preview"
            />
          ) : viewing ? (
            <iframe
              key={viewing}
              src={`/api/sandbox/file?name=${encodeURIComponent(viewing)}`}
              className="min-h-0 flex-1 bg-white"
              title={viewing}
            />
          ) : (
            <iframe
              srcDoc={previewHtml}
              sandbox="allow-same-origin"
              className="min-h-0 flex-1 bg-white"
              title="live preview"
            />
          )}
        </div>
      </div>
    </div>
  );
}
