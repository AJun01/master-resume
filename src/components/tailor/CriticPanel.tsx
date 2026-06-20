"use client";

import type { CriticReport } from "@/lib/ui/types";

const CATEGORY_LABELS: Record<string, string> = {
  open_source: "Open source",
  self_projects: "Projects",
  production: "Production / work",
  technical_skills: "Technical skills",
};

/**
 * Renders the hiring-agent-style rubric critic score for a resume version.
 * Advisory: this approximates how a strong technical screen reads the resume.
 * It never blocks export — it informs the objective and the suggestions.
 */
export function CriticPanel({ critic }: { critic: CriticReport }) {
  const { score, evaluation } = critic;
  const totalColor =
    score.total >= 70
      ? "text-accent"
      : score.total >= 45
        ? "text-warn"
        : "text-danger";

  return (
    <div className="rounded-md border border-line bg-surface p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">
          Hiring-rubric score
        </h2>
        <div className="text-right">
          <span className={`text-2xl font-bold ${totalColor}`}>
            {Math.round(score.total)}
          </span>
          <span className="text-xs text-muted">/120</span>
        </div>
      </div>

      <div className="mt-3 space-y-2">
        {(
          Object.keys(CATEGORY_LABELS) as Array<keyof typeof score.categories>
        ).map((key) => {
          const got = score.categories[key];
          const max = evaluation.scores[key].max;
          const pct = max ? Math.round((got / max) * 100) : 0;
          return (
            <div key={key}>
              <div className="flex justify-between text-xs">
                <span className="text-muted">{CATEGORY_LABELS[key]}</span>
                <span className="font-medium">
                  {got}/{max}
                </span>
              </div>
              <div className="mt-0.5 h-1.5 w-full overflow-hidden rounded bg-canvas">
                <div
                  className="h-full bg-accent/70"
                  style={{ width: `${pct}%` }}
                />
              </div>
              <p className="mt-1 text-[11px] leading-snug text-muted">
                {evaluation.scores[key].evidence}
              </p>
            </div>
          );
        })}
      </div>

      <div className="mt-3 flex gap-4 border-t border-line pt-2 text-xs text-muted">
        <span>
          Bonus <span className="font-medium text-ink">+{score.bonus}</span>
        </span>
        <span>
          Deductions{" "}
          <span className="font-medium text-ink">-{score.deductions}</span>
        </span>
      </div>
    </div>
  );
}
