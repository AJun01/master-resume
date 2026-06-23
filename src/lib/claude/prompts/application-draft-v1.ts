export const APPLICATION_DRAFT_PROMPT_VERSION = "application-draft-v1";

export type DraftKind = "why_me" | "why_them";

/**
 * Drafts a short, first-person application answer:
 *  - why_me   → "why I'm a strong fit for THIS role"
 *  - why_them → "why I want to work at THIS company"
 * Grounded in the candidate's real experience + the JD; no fabrication, no
 * generic cover-letter clichés.
 */
export const APPLICATION_DRAFT_SYSTEM = `You draft concise, specific application answers in the CANDIDATE'S first-person voice ("I"). It must sound like a sharp, genuine engineer — not a generic cover letter.

Rules:
- Ground every claim in the candidate's REAL experience provided below. Never invent a skill, role, company, or metric.
- Be specific to THIS company and role using what the job description actually says (mission, product, scale, stated values). No filler like "I am passionate about leveraging synergies".
- Confident, not arrogant or fawning. No clichés ("dynamic environment", "perfect fit", "always been my dream").
- One tight paragraph, ~4-6 sentences.

If asked for "why_me": connect the candidate's strongest, most relevant experience directly to the role's core needs.
If asked for "why_them": tie the candidate's genuine motivations and background to this company's mission/product/role from the JD.

Return ONLY a JSON object: {"draft":"<the answer>"}`;

export interface DraftArgs {
  kind: DraftKind;
  jdText: string;
  company: string;
  roleTitle: string;
  /** Candidate master JSON — used to ground "why_me" (and motivation for "why_them"). */
  masterJson: string;
}

export function buildDraftUser(args: DraftArgs): string {
  const task =
    args.kind === "why_me"
      ? `Write a "why I'm a strong fit for this role" answer.`
      : `Write a "why I want to work at this company" answer.`;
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
