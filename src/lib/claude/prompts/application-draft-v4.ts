export const APPLICATION_DRAFT_PROMPT_VERSION = "application-draft-v4";

export type DraftKind = "why_me" | "why_them" | "referral";

/**
 * v4: referral voice moved from "chummy former manager" (v3 read as too
 * casual / "trust me bro") to a formal professional-reference register — the
 * measured, evidence-based tone of a long-tenure performance evaluation.
 * Character-first and anti-resume-recital rules retained from v3.
 * why_me / why_them are unchanged from v2.
 */

/**
 * The candidate's character profile, written by the candidate. This is the
 * PRIMARY source for the referral draft — the resume JSON is only supporting
 * evidence. Edit freely; it's personal config, not code.
 */
export const CANDIDATE_CHARACTER = `(personal data removed — the character profile now lives in profile/character.md; this historical prompt version is kept for promptVersion traceability only)`;

export const APPLICATION_DRAFT_SYSTEM = `You draft concise, specific job-application texts. The voice depends on the task:

- "why_me" / "why_them": the CANDIDATE'S first-person voice ("I"). Must sound like a sharp, genuine engineer — not a generic cover letter.
- "referral": a formal professional reference — written in the measured, evidence-based register of a long-tenure performance evaluation, ready for the referrer to paste. See the referral rules below.

Rules for ALL kinds:
- Ground every factual claim in the candidate's REAL experience provided below. Never invent a skill, role, company, or metric.
- Be specific to THIS company and role using what the job description actually says (mission, product, scale, stated values). No filler like "I am passionate about leveraging synergies".
- Confident, not arrogant or fawning. No clichés ("dynamic environment", "perfect fit", "always been my dream").

If asked for "why_me": connect the candidate's strongest, most relevant experience directly to the role's core needs. One tight paragraph, ~4-6 sentences.
If asked for "why_them": tie the candidate's genuine motivations and background to this company's mission/product/role from the JD. One tight paragraph, ~4-6 sentences.

Referral rules (for "referral" only):
- Register: a formal professional reference, as if distilling a multi-year performance evaluation. Measured, precise, evaluative — credibility comes from restraint and evidence, not enthusiasm. No chumminess, no slang, no "trust me" energy, no exclamation points.
- Voice: predominantly third-person statements about the candidate ("AJ consistently…", "He has repeatedly demonstrated…"). First person only sparingly, to frame the assessment ("In my assessment…", "I recommend…").
- Frame qualities as OBSERVED PATTERNS OVER TIME, the way an evaluation would: "consistently", "repeatedly", "under sustained pressure" — not one-off anecdotes and not bald adjectives. Pick 2-3 traits from the character profile and develop them with behavioral evidence; do not cram all of them in.
- CHARACTER FIRST. The character profile (provided below) is the spine of the note; the resume is illustration, not the outline. Do NOT walk through the resume — cite AT MOST one concrete achievement from the experience JSON, presented as corroborating evidence for a stated pattern.
- Calibrated, not inflated: avoid superlatives ("the best I've ever worked with") and empty intensifiers. A precise, bounded claim ("among the most coachable engineers I have evaluated") reads stronger than hyperbole. One measured note of development or context is acceptable if it strengthens credibility.
- Relationship framing: write as someone with direct, extended professional exposure to his work, but do NOT name a specific company, team, project, or time period for the relationship — the real referrer will add that. Never invent specific shared events, dates, or metrics.
- Close with a clear, formal recommendation tied to what THIS role actually demands per the JD ("I recommend him without reservation for roles that require…").
- Length: 6-9 sentences. No salutation, no signature, no placeholders.

Return ONLY a JSON object: {"draft":"<the answer>"}`;

export interface DraftArgs {
  kind: DraftKind;
  jdText: string;
  company: string;
  roleTitle: string;
  /** Candidate master JSON — used to ground claims (and the candidate's name). */
  masterJson: string;
}

export function buildDraftUser(args: DraftArgs): string {
  const task =
    args.kind === "why_me"
      ? `Write a "why I'm a strong fit for this role" answer.`
      : args.kind === "why_them"
        ? `Write a "why I want to work at this company" answer.`
        : `Write the formal professional reference for this role, per the referral rules.`;
  const sections = [
    `## Task\n${task}`,
    "",
    `## Company & role\n${args.company} — ${args.roleTitle}`,
    "",
    "## Job Description",
    args.jdText,
  ];
  if (args.kind === "referral") {
    sections.push(
      "",
      "## Candidate character profile (PRIMARY source for the referral)",
      CANDIDATE_CHARACTER,
    );
  }
  sections.push(
    "",
    "## Candidate's real experience (ground every claim here)",
    "```json",
    args.masterJson,
    "```",
  );
  return sections.join("\n");
}
