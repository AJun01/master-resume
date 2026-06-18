"use client";

import type { QaReport } from "@/lib/ui/types";

function ScoreRing({ score }: { score: number }) {
  const color =
    score >= 70 ? "text-accent" : score >= 50 ? "text-warn" : "text-danger";
  return (
    <div className="flex flex-col items-center">
      <div className={`text-3xl font-bold ${color}`}>{score}</div>
      <div className="text-xs text-muted">ATS score</div>
    </div>
  );
}

export function QaPanel({ qa }: { qa: QaReport }) {
  return (
    <div className="rounded-md border border-line bg-surface p-4">
      <div className="flex items-center gap-6">
        <ScoreRing score={qa.atsScore} />
        <div className="flex-1 text-sm">
          <div className="flex justify-between">
            <span className="text-muted">Must-have coverage</span>
            <span className="font-medium">
              {Math.round(qa.keywordCoverage.mustHave * 100)}%
            </span>
          </div>
          <div className="mt-1 flex justify-between">
            <span className="text-muted">Nice-to-have coverage</span>
            <span className="font-medium">
              {Math.round(qa.keywordCoverage.niceToHave * 100)}%
            </span>
          </div>
          <div className="mt-1 flex justify-between">
            <span className="text-muted">Change vs baseline</span>
            <span className="font-medium">
              {Math.round(qa.changeRatio * 100)}%
            </span>
          </div>
        </div>
        <div
          className={`rounded px-3 py-1 text-xs font-semibold ${
            qa.passed
              ? "bg-accent/10 text-accent"
              : "bg-danger/10 text-danger"
          }`}
        >
          {qa.passed ? "QA PASSED" : "QA BLOCKED"}
        </div>
      </div>

      {qa.keywordCoverage.missingMustHave.length > 0 && (
        <div className="mt-3 rounded bg-canvas p-2 text-xs">
          <span className="font-medium text-warn">Missing must-haves: </span>
          {qa.keywordCoverage.missingMustHave.join(", ")}
        </div>
      )}

      <FindingList title="Blockers" items={qa.blockers} tone="danger" />
      <FindingList title="Warnings" items={qa.warnings} tone="warn" />
      <FindingList title="Notes" items={qa.info} tone="muted" />
    </div>
  );
}

function FindingList({
  title,
  items,
  tone,
}: {
  title: string;
  items: QaReport["blockers"];
  tone: "danger" | "warn" | "muted";
}) {
  if (!items.length) return null;
  const toneClass =
    tone === "danger"
      ? "border-danger/40 text-danger"
      : tone === "warn"
        ? "border-warn/40 text-warn"
        : "border-line text-muted";
  return (
    <div className="mt-3">
      <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">
        {title} ({items.length})
      </div>
      <ul className="space-y-1">
        {items.map((f, i) => (
          <li
            key={i}
            className={`rounded border-l-2 ${toneClass} bg-canvas px-2 py-1 text-xs`}
          >
            <span className="font-mono text-[10px] opacity-60">{f.check}</span>{" "}
            {f.message}
          </li>
        ))}
      </ul>
    </div>
  );
}
