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
// v2.1: appended a trailing compactness reminder to the user prompt (rest
// section only — the cached prefix is untouched) after sonnet-5 repeatedly
// hit the output-token ceiling by echoing text for unchanged bullets.
export const TAILOR_PROMPT_VERSION_V2 = "tailor-v2.1";
export { TAILOR_SYSTEM };

export interface TailorFeedback {
  /** Must-have keywords that exist in the master but weren't surfaced. */
  recoverableKeywords: string[];
  /** Rubric critic's actionable gaps (advice; only act on what's truthful). */
  rubricGaps: string[];
  /** Prior attempt's combined objective, 0..100 (for context only). */
  priorObjectivePct: number;
  /** Fit critic: the JD's primary focus (lead with this). */
  jdPrimaryFocus?: string;
  /** Fit critic: re-selection/re-framing to better match the JD's emphasis. */
  surfacingSuggestions?: string[];
}

export interface BuildArgsV2 {
  masterJson: string;
  jdText: string;
  jdAnalysisJson: string;
  priorityHints: string[];
  feedback?: TailorFeedback;
}

/**
 * Split build for prompt caching: `prefix` contains only run-invariant content
 * (rules + master JSON) and is sent as a cache_control block; `rest` carries
 * everything JD-/attempt-specific. Concatenated they render the exact same
 * prompt text as before the split — promptVersion is unchanged deliberately.
 */
export function buildTailorUserV2Parts(args: BuildArgsV2): {
  prefix: string;
  rest: string;
} {
  const prefix = [
    "## OUTPUT SIZE RULE (important)",
    "For bullets you keep/reorder/exclude, OMIT the `text` field (or set it to \"\") — the master text is restored automatically. ONLY include `text` for `reword` bullets. Still list every bullet with its `source_id` and `action`. This keeps the response complete and within limits.",
    "",
    "## DENSITY BUDGET (one page — strict)",
    "Total INCLUDED bullets across all work + projects must stay within 20-23 (the verified single-page baseline). The master's extended pool is large: pull in an extended bullet ONLY by EXCLUDING a weaker included bullet (swap, don't add). Never let the included total grow past 23.",
    "",
    "## Master Resume JSON (baseline — your default is to KEEP this)",
    "```json",
    args.masterJson,
    "```",
    "",
  ].join("\n");
  return { prefix, rest: buildTailorRest(args) };
}

export function buildTailorUserV2(args: BuildArgsV2): string {
  const { prefix, rest } = buildTailorUserV2Parts(args);
  return prefix + rest;
}

function buildTailorRest(args: BuildArgsV2): string {
  const base = [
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

  // Trailing reminder (recency-weighted): sonnet-class models drift into
  // echoing full text for unchanged bullets, blowing the output cap.
  const compactness = [
    "",
    "## FINAL REMINDER — COMPACT OUTPUT",
    "Emit ONLY the JSON object, no prose. For every keep/reorder/exclude bullet OMIT `text` (or use \"\"). Keep each change_reason under 15 words. A response that exceeds the output limit is discarded — compactness is a hard requirement.",
  ];

  if (!args.feedback) return [...base, ...compactness].join("\n");

  const fb = args.feedback;
  const revision = [
    "",
    "## REVISION PASS (improve on your previous attempt)",
    `Your previous attempt reached a combined objective of ~${Math.round(
      fb.priorObjectivePct,
    )}/100. Improve it ONLY by re-selecting and re-framing content that is ALREADY in the master above. This is a conservative revision, not a rewrite.`,
  ];

  if (fb.jdPrimaryFocus) {
    revision.push(
      "",
      "JD PRIMARY FOCUS (lead with this):",
      `  ${fb.jdPrimaryFocus}`,
      "Ensure the FIRST bullets of the most relevant experience speak to this focus. Re-order and re-select so your strongest evidence for it leads — surfacing relevant extended bullets and demoting/excluding off-target ones (within the change budget).",
    );
  }
  if (fb.surfacingSuggestions?.length) {
    revision.push(
      "",
      "Surface these (re-select / re-frame verified content only — never invent):",
      ...fb.surfacingSuggestions.map((s) => `  - ${s}`),
    );
  }

  revision.push(
    "",
    "STRICT RULES FOR THIS PASS (in addition to all HARD RULES):",
    "- Do NOT introduce any company, title, technology, skill, project, number, or metric that is not already in the master JSON.",
    "- Prefer reordering and including genuine evidence (incl. the extended pool) over rewording. Stay within the change budget.",
    "- Every change still needs a concrete change_reason citing the JD keyword it targets.",
    "- If a gap below cannot be addressed truthfully from the master, LEAVE IT — do not force it. An honest omission is correct.",
  );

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

  return [...base, ...revision, ...compactness].join("\n");
}
