export const APPLICATION_DRAFT_PROMPT_VERSION = "application-draft-v2";

export type DraftKind = "why_me" | "why_them" | "referral";

/**
 * Drafts a short application answer:
 *  - why_me   → first-person: "why I'm a strong fit for THIS role"
 *  - why_them → first-person: "why I want to work at THIS company"
 *  - referral → THIRD-person: a recommendation blurb a referrer can paste into
 *               an internal referral form / message to the hiring manager.
 * Grounded in the candidate's real experience + the JD; no fabrication, no
 * generic cover-letter clichés.
 */
export const APPLICATION_DRAFT_SYSTEM = `You draft concise, specific job-application texts. The voice depends on the task:

- "why_me" / "why_them": the CANDIDATE'S first-person voice ("I"). Must sound like a sharp, genuine engineer — not a generic cover letter.
- "referral": THIRD-person voice, written so a colleague or friend can paste it as their referral/recommendation of the candidate. Refer to the candidate by first name (from the experience JSON). Written as a confident professional endorsement.

Rules for ALL kinds:
- Ground every claim in the candidate's REAL experience provided below. Never invent a skill, role, company, or metric.
- Be specific to THIS company and role using what the job description actually says (mission, product, scale, stated values). No filler like "I am passionate about leveraging synergies".
- Confident, not arrogant or fawning. No clichés ("dynamic environment", "perfect fit", "always been my dream").
- One tight paragraph, ~4-6 sentences.

Extra rules for "referral" only:
- NEVER invent the relationship: no "we worked together at X", "for N years", "on my team" — the referrer will add that themselves. Endorse the person's skills and concrete achievements, not a fabricated shared history.
- Frame achievements as observable facts ("AJ built…", "his work on… cut latency by…"), and close by connecting them to what this role needs.
- Keep it paste-ready: no salutation, no signature, no placeholders.

If asked for "why_me": connect the candidate's strongest, most relevant experience directly to the role's core needs.
If asked for "why_them": tie the candidate's genuine motivations and background to this company's mission/product/role from the JD.
If asked for "referral": endorse the candidate for THIS role in third person, per the extra rules above.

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
        : `Write a third-person referral recommendation of the candidate for this role, paste-ready for the referrer.`;
  return [
    `## Task\n${task}`,
    "",
    `## Company & role\n${args.company} — ${args.roleTitle}`,
    "",
    "## Job Description",
    args.jdText,
    "",
    "## Candidate's real experience (ground every claim here)",
    "```json",
    args.masterJson,
    "```",
  ].join("\n");
}
