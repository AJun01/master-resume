"use client";

import type { Suggestion } from "@/lib/ui/types";

const GROUPS: {
  kind: Suggestion["kind"];
  title: string;
  blurb: string;
  tone: string;
}[] = [
  {
    kind: "applied",
    title: "Applied automatically",
    blurb: "Surfaced from your verified master — no facts added.",
    tone: "border-accent/40 text-accent",
  },
  {
    kind: "tailorable",
    title: "Could surface (in your master)",
    blurb: "Supported by your master but not shown in this version.",
    tone: "border-warn/40 text-warn",
  },
  {
    kind: "structural",
    title: "Only you can fix (raises future scores)",
    blurb: "Not in your master — tailoring can't add it honestly.",
    tone: "border-line text-ink",
  },
];

/**
 * Two-channel revision suggestions. The "structural" group is where most
 * interview-rate value lives: honest gaps the candidate must close in reality
 * (real OSS, live demos, deeper projects), never auto-applied.
 */
export function SuggestionsPanel({
  suggestions,
}: {
  suggestions: Suggestion[];
}) {
  if (!suggestions.length) return null;
  return (
    <div className="rounded-md border border-line bg-surface p-4">
      <h2 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">
        Improvement suggestions
      </h2>
      <p className="mb-3 text-[11px] text-muted">
        Truth-first: the system only re-selects and re-frames verified content.
        Structural gaps are advice for you, not auto-edits.
      </p>
      <div className="space-y-4">
        {GROUPS.map((g) => {
          const items = suggestions.filter((s) => s.kind === g.kind);
          if (!items.length) return null;
          return (
            <div key={g.kind}>
              <div className="text-xs font-medium">{g.title}</div>
              <div className="mb-1.5 text-[11px] text-muted">{g.blurb}</div>
              <ul className="space-y-1">
                {items.map((s, i) => (
                  <li
                    key={i}
                    className={`rounded border-l-2 ${g.tone} bg-canvas px-2 py-1 text-xs`}
                  >
                    {s.text}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </div>
  );
}
