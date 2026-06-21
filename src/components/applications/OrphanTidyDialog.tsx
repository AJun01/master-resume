"use client";

import { useMemo, useState } from "react";

export interface BulletWord {
  text: string;
  bold: boolean;
  locked: boolean;
}
export interface OrphanLine {
  index: number;
  text: string;
  lineCount: number;
  lastLineFill: number;
  words: BulletWord[];
  suggested: number[];
}
export interface OrphanRemoval {
  index: number;
  wordIndices: number[];
}

/**
 * Confirmation dialog for the orphan-line tidy. Shows each orphan bullet as its
 * full sequence of words; the system pre-selects a FILLER word whose removal
 * collapses the wrapped line (keeping the sentence readable). The user can pick
 * a different word — bold terms & numbers are locked. This is the human check.
 */
export function OrphanTidyDialog({
  orphans,
  onConfirm,
  onCancel,
  applying,
}: {
  orphans: OrphanLine[];
  onConfirm: (removals: OrphanRemoval[]) => void;
  onCancel: () => void;
  applying: boolean;
}) {
  const [selected, setSelected] = useState<Record<number, Set<number>>>(() => {
    const init: Record<number, Set<number>> = {};
    for (const o of orphans) init[o.index] = new Set(o.suggested);
    return init;
  });

  const removals = useMemo<OrphanRemoval[]>(
    () =>
      orphans
        .map((o) => ({
          index: o.index,
          wordIndices: [...(selected[o.index] ?? new Set())].sort((a, b) => a - b),
        }))
        .filter((r) => r.wordIndices.length > 0),
    [orphans, selected],
  );

  function toggle(orphanIndex: number, wordPos: number) {
    setSelected((prev) => {
      const next = { ...prev };
      const s = new Set(next[orphanIndex]);
      if (s.has(wordPos)) s.delete(wordPos);
      else s.add(wordPos);
      next[orphanIndex] = s;
      return next;
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-lg border border-line bg-surface shadow-xl">
        <div className="border-b border-line px-5 py-3">
          <h3 className="text-sm font-semibold">Tidy line breaks</h3>
          <p className="mt-0.5 text-xs text-muted">
            {orphans.length} bullet{orphans.length === 1 ? "" : "s"} wrap a single
            word onto a new line. The suggested filler word (struck) is removed to
            collapse the line while keeping the sentence readable — click any word
            to change it. Bold terms &amp; numbers are locked.
          </p>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto px-5 py-3 scroll-thin">
          {orphans.map((o) => (
            <div key={o.index} className="rounded border border-line bg-canvas p-2.5">
              <div className="flex flex-wrap gap-x-1 gap-y-1 text-xs leading-relaxed">
                {o.words.map((w, i) => {
                  if (w.locked) {
                    return (
                      <span
                        key={i}
                        className={w.bold ? "font-semibold text-ink" : "text-ink"}
                      >
                        {w.text}
                      </span>
                    );
                  }
                  const on = selected[o.index]?.has(i);
                  return (
                    <button
                      key={i}
                      type="button"
                      disabled={applying}
                      onClick={() => toggle(o.index, i)}
                      className={
                        "rounded px-0.5 " +
                        (on
                          ? "bg-danger/15 text-danger line-through"
                          : "text-ink hover:bg-surface")
                      }
                    >
                      {w.text}
                    </button>
                  );
                })}
              </div>
              {o.suggested.length === 0 && (
                <p className="mt-1 text-[11px] text-warn">
                  No clean filler found — pick a word to delete, then re-check.
                </p>
              )}
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between border-t border-line px-5 py-3">
          <span className="text-xs text-muted">
            {removals.length} bullet{removals.length === 1 ? "" : "s"} ·{" "}
            {removals.reduce((s, r) => s + r.wordIndices.length, 0)} word(s) to
            delete
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onCancel}
              disabled={applying}
              className="rounded border border-line px-3 py-1.5 text-xs hover:bg-canvas disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => onConfirm(removals)}
              disabled={applying || removals.length === 0}
              className="rounded bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-50"
            >
              {applying ? "Applying…" : `Apply ${removals.length}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
