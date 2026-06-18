"use client";

import type { TailorResponse, WordDiff } from "@/lib/ui/types";

/** Naive word-level diff highlight for before/after. */
function diffWords(before: string, after: string) {
  const b = before.split(/(\s+)/);
  const a = after.split(/(\s+)/);
  const bSet = new Set(b.map((w) => w.toLowerCase()));
  const aSet = new Set(a.map((w) => w.toLowerCase()));
  return {
    before: b.map((w) => ({ w, changed: !aSet.has(w.toLowerCase()) })),
    after: a.map((w) => ({ w, changed: !bSet.has(w.toLowerCase()) })),
  };
}

export function DiffPanel({
  diffs,
  omissions,
}: {
  diffs: WordDiff[];
  omissions: TailorResponse["tailor"]["omissions"];
}) {
  if (!diffs.length && !omissions.length) {
    return (
      <div className="rounded-md border border-line bg-surface p-4 text-sm text-muted">
        No wording changes — the verified baseline was kept as-is (only ordering
        and selection may differ). This is the ideal conservative outcome.
      </div>
    );
  }

  return (
    <div className="rounded-md border border-line bg-surface p-4">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
        What changed &amp; why
      </h3>

      {diffs.map((d) => {
        const { before, after } = diffWords(d.before, d.after);
        return (
          <div key={d.sourceId} className="mt-3 text-sm">
            <div className="font-mono text-[10px] text-muted">{d.sourceId} · reworded</div>
            <div className="mt-1 rounded bg-danger/5 px-2 py-1 leading-snug">
              {before.map((t, i) => (
                <span
                  key={i}
                  className={t.changed ? "bg-danger/20 line-through" : ""}
                >
                  {t.w}
                </span>
              ))}
            </div>
            <div className="mt-1 rounded bg-accent/5 px-2 py-1 leading-snug">
              {after.map((t, i) => (
                <span key={i} className={t.changed ? "bg-accent/20" : ""}>
                  {t.w}
                </span>
              ))}
            </div>
          </div>
        );
      })}

      {omissions.length > 0 && (
        <div className="mt-4">
          <div className="text-xs font-semibold uppercase tracking-wide text-muted">
            Omitted bullets
          </div>
          <ul className="mt-1 space-y-1">
            {omissions.map((o) => (
              <li
                key={o.source_id}
                className="rounded border-l-2 border-line bg-canvas px-2 py-1 text-xs text-muted"
              >
                <span className="font-mono text-[10px]">{o.source_id}</span> —{" "}
                {o.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
