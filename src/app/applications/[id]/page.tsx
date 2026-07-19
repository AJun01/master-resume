import { readArtifactText } from "@/lib/storage/artifacts";
import Link from "next/link";
import { notFound } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  jdAnalyses,
  resumeVersions,
  statusEvents,
  emailEvents,
} from "@/lib/db/schema";
import { ownedApplication } from "@/lib/db/scoped";
import { StatusBadge } from "@/components/StatusBadge";
import { VariantBadge } from "@/components/applications/VariantBadge";
import { StatusControl } from "@/components/applications/StatusControl";
import { ApplicationWorkspace } from "@/components/applications/ApplicationWorkspace";
import { QaPanel } from "@/components/tailor/QaPanel";
import { LearningProjectPanel } from "@/components/applications/LearningProjectPanel";
import { ApplicationDraftPanel } from "@/components/applications/ApplicationDraftPanel";
import { SuggestionsPanel } from "@/components/tailor/SuggestionsPanel";
import { DiffPanel } from "@/components/tailor/DiffPanel";
import { loadMaster } from "@/lib/master/validate";
import { detectHeadroom, RETAILOR_STRUCTURAL_MISMATCH } from "@/lib/tailor/objective";
import { resolveTailor } from "@/lib/resume/resolve";
import { rewordDiffs } from "@/lib/quality/diff-check";
import { tailorResultSchema } from "@/lib/claude/tailor";
import type {
  QaReport,
  WordDiff,
  TailorResponse,
  Suggestion,
} from "@/lib/ui/types";
import { fmtDate, daysSince, scoreColor } from "@/lib/ui/format";

export const dynamic = "force-dynamic";

export default async function ApplicationDetail({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const app = await ownedApplication(id);
  if (!app) notFound();

  const [versions, analyses, events, emails] = await Promise.all([
    db
      .select()
      .from(resumeVersions)
      .where(eq(resumeVersions.applicationId, id))
      .orderBy(desc(resumeVersions.version)),
    db
      .select()
      .from(jdAnalyses)
      .where(eq(jdAnalyses.applicationId, id))
      .orderBy(desc(jdAnalyses.createdAt))
      .limit(1),
    db
      .select()
      .from(statusEvents)
      .where(eq(statusEvents.applicationId, id))
      .orderBy(desc(statusEvents.createdAt)),
    db
      .select()
      .from(emailEvents)
      .where(eq(emailEvents.applicationId, id))
      .orderBy(desc(emailEvents.processedAt)),
  ]);

  const latest = versions[0];
  let previewHtml = "";
  if (latest) {
    try {
      previewHtml = await readArtifactText(latest.htmlPath);
    } catch {
      previewHtml = "";
    }
  }
  const analysis = analyses[0];
  const sinceApplied = daysSince(app.appliedAt);

  // Re-derive the tailor QA report, strategy, diffs, and omissions from the
  // stored Pass-2 result + QA report (no extra columns needed).
  const qaReport = (latest?.qaReport as QaReport | null) ?? null;
  const suggestions = (latest?.suggestions as Suggestion[] | null) ?? [];

  // Learning Project gating — show ONLY on a genuine structural gap: core
  // must-haves the JD wants that the master truly LACKS (not just buried). This
  // is the same signal the re-tailor loop uses to decide the role can't be made
  // to fit by reselection. A good/recoverable fit → nothing to learn → hidden.
  let learningGaps: string[] = [];
  let showLearningProject = false;
  const missing = qaReport?.keywordCoverage.missingMustHave ?? [];
  if (missing.length) {
    try {
      const m = await loadMaster();
      const headroom = detectHeadroom(missing, m, ""); // missing are already not-in-resume
      learningGaps = headroom.absentKeywords; // genuinely missing = what to learn
      const totalMust = analysis?.mustHaveKeywords.length || missing.length || 1;
      showLearningProject =
        headroom.absentKeywords.length / totalMust >= RETAILOR_STRUCTURAL_MISMATCH;
    } catch {
      /* master unavailable — leave the panel hidden */
    }
  }

  let diffs: WordDiff[] = [];
  let omissions: TailorResponse["tailor"]["omissions"] = [];
  let strategy = "";
  if (latest?.tailoredResult) {
    const parsed = tailorResultSchema.safeParse(latest.tailoredResult);
    if (parsed.success) {
      strategy = parsed.data.overall_strategy ?? "";
      omissions = parsed.data.omissions ?? [];
      try {
        const master = await loadMaster();
        diffs = rewordDiffs(resolveTailor(master, parsed.data));
      } catch {
        diffs = [];
      }
    }
  }

  return (
    <div className="mx-auto max-w-[1500px] px-6 py-6">
      <Link href="/applications" className="text-xs text-muted hover:underline">
        ← All applications
      </Link>

      {/* Header */}
      <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold">{app.company}</h1>
            <VariantBadge variant={app.variant} />
          </div>
          <p className="text-sm text-muted">{app.roleTitle}</p>
        </div>
        <div className="flex items-center gap-3">
          <StatusBadge status={app.status} />
          <StatusControl applicationId={app.id} current={app.status} />
        </div>
      </div>

      {/* Summary stats */}
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="ATS Score" value={`${app.atsScore ?? "—"}`} className={scoreColor(app.atsScore)} />
        <Stat label="Change vs baseline" value={app.changeRatio != null ? `${Math.round(app.changeRatio * 100)}%` : "—"} />
        <Stat label="Channel" value={app.referralSource} />
        <Stat
          label="Applied"
          value={app.appliedAt ? `${fmtDate(app.appliedAt)}${sinceApplied != null ? ` (${sinceApplied}d)` : ""}` : "Not yet"}
        />
      </div>

      {sinceApplied != null && sinceApplied >= 21 && app.status === "applied" && (
        <div className="mt-3 rounded border-l-2 border-warn bg-warn/5 px-3 py-2 text-sm text-warn">
          No response in {sinceApplied} days — likely ghosted. Consider following
          up or marking it closed.
        </div>
      )}

      {/* Two equal halves: resume preview (left) · everything else (right) */}
      <div className="mt-6 grid grid-cols-1 items-start gap-8 lg:grid-cols-2">
        {/* Left half: resume preview/editor, sticky and full-height */}
        <div className="lg:sticky lg:top-6 lg:self-start">
          {latest && previewHtml ? (
            <ApplicationWorkspace
              resumeVersionId={latest.id}
              initialHtml={previewHtml}
              version={latest.version}
              qaPassed={latest.qaPassed}
            />
          ) : (
            <div className="rounded-md border border-line bg-surface p-6 text-sm text-muted">
              No rendered resume on disk.
            </div>
          )}
        </div>

        {/* Right half: QA + strategy + diff + analysis + timeline + versions + emails */}
        <div className="space-y-6">
          {qaReport && <QaPanel qa={qaReport} rescoreApplicationId={app.id} />}

          {latest && showLearningProject && (
            <LearningProjectPanel applicationId={app.id} gaps={learningGaps} />
          )}

          <ApplicationDraftPanel applicationId={app.id} />

          {suggestions.length > 0 && (
            <SuggestionsPanel suggestions={suggestions} />
          )}

          {strategy && (
            <Panel title="Strategy">
              <p className="text-sm">{strategy}</p>
            </Panel>
          )}

          {(diffs.length > 0 || omissions.length > 0) && (
            <DiffPanel diffs={diffs} omissions={omissions} />
          )}

          {analysis && (
            <Panel title="JD Analysis">
              <p className="text-xs text-muted">
                {analysis.seniority} · {analysis.roleArchetype}
              </p>
              <div className="mt-2 text-xs font-medium">Must-have</div>
              <div className="mt-1 flex flex-wrap gap-1">
                {analysis.mustHaveKeywords.map((k) => (
                  <span
                    key={k}
                    className="rounded bg-canvas px-1.5 py-0.5 text-[11px]"
                  >
                    {k}
                  </span>
                ))}
              </div>
            </Panel>
          )}

          <Panel title="Status timeline">
            <ol className="space-y-2">
              {events.map((e) => (
                <li key={e.id} className="text-sm">
                  <div className="flex items-center gap-2">
                    <StatusBadge status={e.toStatus} />
                    <span className="text-xs text-muted">{fmtDate(e.createdAt)}</span>
                    <span className="text-[10px] uppercase text-muted">
                      {e.source}
                    </span>
                  </div>
                  {e.note && (
                    <p className="ml-1 mt-0.5 text-xs text-muted">{e.note}</p>
                  )}
                </li>
              ))}
            </ol>
          </Panel>

          {versions.length > 0 && (
            <Panel title="Versions">
              <div className="-mx-4 -mb-4 overflow-hidden border-t border-line text-sm">
                <table className="w-full">
                  <thead className="border-b border-line bg-canvas text-left text-xs uppercase text-muted">
                    <tr>
                      <th className="px-4 py-2">Ver</th>
                      <th className="px-4 py-2">ATS</th>
                      <th className="px-4 py-2">Change</th>
                      <th className="px-4 py-2">QA</th>
                      <th className="px-4 py-2">PDF</th>
                      <th className="px-4 py-2">Created</th>
                    </tr>
                  </thead>
                  <tbody>
                    {versions.map((v) => (
                      <tr key={v.id} className="border-b border-line last:border-0">
                        <td className="px-4 py-2">v{v.version}</td>
                        <td className={`px-4 py-2 ${scoreColor(v.atsScore)}`}>
                          {v.atsScore ?? "—"}
                        </td>
                        <td className="px-4 py-2 text-muted">
                          {v.changeRatio != null
                            ? `${Math.round(v.changeRatio * 100)}%`
                            : "—"}
                        </td>
                        <td className="px-4 py-2">
                          {v.qaPassed ? (
                            <span className="text-accent">passed</span>
                          ) : (
                            <span className="text-danger">blocked</span>
                          )}
                        </td>
                        <td className="px-4 py-2 text-xs text-muted">
                          {v.pdfPath ? "✓" : "—"}
                        </td>
                        <td className="px-4 py-2 text-xs text-muted">
                          {fmtDate(v.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}

          {emails.length > 0 && (
            <Panel title="Linked emails">
              <ul className="space-y-2">
                {emails.map((m) => (
                  <li key={m.id} className="text-sm">
                    <div className="font-medium">{m.subject}</div>
                    <div className="text-xs text-muted">
                      {m.parsedStatus} ·{" "}
                      {m.confidence != null
                        ? `${Math.round(m.confidence * 100)}%`
                        : "—"}{" "}
                      · {fmtDate(m.receivedAt)}
                    </div>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}

function Panel({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-md border border-line bg-surface p-4">
      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
        {title}
      </h2>
      {children}
    </div>
  );
}

function Stat({
  label,
  value,
  className = "",
}: {
  label: string;
  value: string;
  className?: string;
}) {
  return (
    <div className="rounded-md border border-line bg-surface p-3">
      <div className="text-xs text-muted">{label}</div>
      <div className={`mt-0.5 text-sm font-medium ${className}`}>{value}</div>
    </div>
  );
}
