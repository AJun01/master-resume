"use client";

import { useState } from "react";

interface Step {
  action: string;
  proves: string;
  bullet: string;
}
interface LearningProject {
  title: string;
  summary: string;
  unlocks: string[];
  stack: string[];
  steps: Step[];
}

/**
 * Replaces the old hiring-rubric panel. Turns the JD's missing core skills into
 * a concrete, buildable project (generated on demand) so the candidate can
 * honestly acquire them, then claim the bullets each step earns.
 */
export function LearningProjectPanel({
  applicationId,
  gaps,
}: {
  applicationId: string;
  gaps: string[];
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [project, setProject] = useState<LearningProject | null>(null);

  async function generate() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/applications/${applicationId}/learning-project`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ gaps }),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Generation failed");
      setProject(data.project as LearningProject);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Generation failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="rounded-md border border-line bg-surface p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">
          Close the gap — learning project
        </h2>
        <button
          onClick={generate}
          disabled={loading}
          className="rounded bg-accent px-3 py-1 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-50"
        >
          {loading ? "Generating…" : project ? "Regenerate" : "Generate"}
        </button>
      </div>

      <p className="mt-1 text-[11px] text-muted">
        Build this to honestly acquire what this role wants but your resume
        doesn&apos;t yet show — then claim the bullet each step earns.
      </p>

      {gaps.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {gaps.map((g) => (
            <span key={g} className="rounded bg-canvas px-1.5 py-0.5 text-[11px] text-warn">
              {g}
            </span>
          ))}
        </div>
      )}

      {error && (
        <div className="mt-3 rounded border-l-2 border-danger bg-danger/5 px-2 py-1 text-xs text-danger">
          {error}
        </div>
      )}

      {!project && !loading && (
        <p className="mt-3 text-xs text-muted">
          {gaps.length
            ? "Click Generate for a buildable project targeting these gaps."
            : "No hard gaps detected for this role — generate anyway for a stretch project."}
        </p>
      )}

      {project && (
        <div className="mt-3 space-y-3">
          <div>
            <div className="text-sm font-medium text-ink">{project.title}</div>
            {project.summary && (
              <p className="mt-0.5 text-xs text-muted">{project.summary}</p>
            )}
          </div>

          {project.stack.length > 0 && (
            <div className="text-[11px] text-muted">
              <span className="font-medium">Stack:</span> {project.stack.join(" · ")}
            </div>
          )}

          {project.unlocks.length > 0 && (
            <div>
              <div className="mb-1 text-[11px] font-medium text-muted">
                Lets you honestly claim
              </div>
              <div className="flex flex-wrap gap-1">
                {project.unlocks.map((u) => (
                  <span key={u} className="rounded bg-accent/10 px-1.5 py-0.5 text-[11px] text-accent">
                    {u}
                  </span>
                ))}
              </div>
            </div>
          )}

          <ol className="space-y-2">
            {project.steps.map((s, i) => (
              <li key={i} className="rounded border border-line bg-canvas p-2">
                <div className="text-xs font-medium text-ink">
                  {i + 1}. {s.action}
                </div>
                {s.proves && (
                  <div className="mt-0.5 text-[11px] text-muted">
                    Proves: {s.proves}
                  </div>
                )}
                {s.bullet && (
                  <div className="mt-1 border-l-2 border-accent/40 pl-2 text-[11px] text-ink">
                    → {s.bullet}
                  </div>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
