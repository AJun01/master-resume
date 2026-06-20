import { TAILOR_SYSTEM } from "./tailor-v1";

/**
 * tailor-v2 supersedes tailor-v1 by adding an OPTIONAL revision channel.
 *
 * The system prompt (the conservative micro-tuning contract) is reused
 * verbatim from v1 — the truth/fact/budget rules are unchanged. When no
 * feedback is passed, the user message is byte-for-byte the v1 layout, so a
 * first-attempt tailor behaves exactly like before.
 *
 * When feedback IS passed (a re-tailor pass), we append a REVISION block that
 * lets the model improve toward the combined objective (ATS + rubric critic)
 * but ONLY by re-selecting and re-framing content that already exists in the
 * master. It must never introduce a fact, number, skill, or claim absent from
 * the master — the QA gate re-runs on the result and any fabrication/over-budget
 * is a hard blocker that discards this attempt.
 */
export const TAILOR_PROMPT_VERSION_V2 = "tailor-v2";
export { TAILOR_SYSTEM };

export interface TailorFeedback {
  /** Must-have keywords that exist in the master but weren't surfaced. */
  recoverableKeywords: string[];
  /** Rubric critic's actionable gaps (advice; only act on what's truthful). */
  rubricGaps: string[];
  /** Prior attempt's combined objective, 0..100 (for context only). */
  priorObjectivePct: number;
}

export interface BuildArgsV2 {
  masterJson: string;
  jdText: string;
  jdAnalysisJson: string;
  priorityHints: string[];
  feedback?: TailorFeedback;
}

export function buildTailorUserV2(args: BuildArgsV2): string {
  const base = [
    "## Master Resume JSON (baseline — your default is to KEEP this)",
    "```json",
    args.masterJson,
    "```",
    "",
    "## JD Analysis (structured)",
    "```json",
    args.jdAnalysisJson,
    "```",
    "",
    "## Priority hints for this role archetype (starting point only)",
    args.priorityHints.length ? args.priorityHints.join(", ") : "(none)",
    "",
    "## Job Description (full text)",
    args.jdText,
  ];

  if (!args.feedback) return base.join("\n");

  const fb = args.feedback;
  const revision = [
    "",
    "## REVISION PASS (improve on your previous attempt)",
    `Your previous attempt reached a combined ATS+rubric objective of ~${Math.round(
      fb.priorObjectivePct,
    )}/100. Improve it ONLY by re-selecting and re-framing content that is ALREADY in the master above. This is a conservative revision, not a rewrite.`,
    "",
    "STRICT RULES FOR THIS PASS (in addition to all HARD RULES):",
    "- Do NOT introduce any company, title, technology, skill, project, number, or metric that is not already in the master JSON.",
    "- Prefer reordering and including genuine evidence (incl. the extended pool) over rewording. Stay within the change budget.",
    "- Every change still needs a concrete change_reason citing the JD keyword it targets.",
    "- If a gap below cannot be addressed truthfully from the master, LEAVE IT — do not force it. An honest omission is correct.",
  ];

  if (fb.recoverableKeywords.length) {
    revision.push(
      "",
      "Recoverable must-have keywords — these ARE supported somewhere in the master but did not appear in your last output. Surface the genuine bullet/skill that backs each (reorder, include an extended bullet, or align wording truthfully):",
      ...fb.recoverableKeywords.map((k) => `  - ${k}`),
    );
  }
  if (fb.rubricGaps.length) {
    revision.push(
      "",
      "Rubric reviewer notes — address ONLY if the master genuinely supports it (e.g. surface an existing open-source/complex project or a real production detail). Never fabricate to satisfy these:",
      ...fb.rubricGaps.map((g) => `  - ${g}`),
    );
  }

  return [...base, ...revision].join("\n");
}
