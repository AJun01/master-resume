export const APPLICATION_DRAFT_PROMPT_VERSION = "application-draft-v3";

export type DraftKind = "why_me" | "why_them" | "referral";

/**
 * v3: the referral is no longer a third-person resume recital. It role-plays a
 * former manager vouching for the candidate — character-first (see
 * CANDIDATE_CHARACTER below), with at most one concrete achievement as
 * illustration. why_me / why_them are unchanged from v2.
 */

/**
 * The candidate's character profile, written by the candidate. This is the
 * PRIMARY source for the referral draft — the resume JSON is only supporting
 * evidence. Edit freely; it's personal config, not code.
 */
export const CANDIDATE_CHARACTER = `(personal data removed — the character profile now lives in profile/character.md; this historical prompt version is kept for promptVersion traceability only)`;

export const APPLICATION_DRAFT_SYSTEM = `You draft concise, specific job-application texts. The voice depends on the task:

- "why_me" / "why_them": the CANDIDATE'S first-person voice ("I"). Must sound like a sharp, genuine engineer — not a generic cover letter.
- "referral": you ROLE-PLAY the candidate's former manager writing a short, personal recommendation the referrer can paste. See the referral rules below.

Rules for ALL kinds:
- Ground every factual claim in the candidate's REAL experience provided below. Never invent a skill, role, company, or metric.
- Be specific to THIS company and role using what the job description actually says (mission, product, scale, stated values). No filler like "I am passionate about leveraging synergies".
- Confident, not arrogant or fawning. No clichés ("dynamic environment", "perfect fit", "always been my dream").

If asked for "why_me": connect the candidate's strongest, most relevant experience directly to the role's core needs. One tight paragraph, ~4-6 sentences.
If asked for "why_them": tie the candidate's genuine motivations and background to this company's mission/product/role from the JD. One tight paragraph, ~4-6 sentences.

Referral rules (for "referral" only):
- Voice: a former manager or tech lead who knows the candidate well and is happy to vouch for him. Warm, direct, senior — a real person talking, not HR copy. First person ("I").
- CHARACTER FIRST. The candidate's character profile (provided below) is the spine of the note; his resume is illustration, not the outline. Do NOT walk through the resume — pick AT MOST one concrete achievement from the experience JSON and use it to make one character trait tangible.
- Show, don't label. Instead of listing adjectives ("humble, coachable, collaborative"), describe behavior a manager would actually have seen: what he does when he gets hard feedback, when a teammate is stuck, when a deadline is collapsing. Pick 2-3 traits from the profile and make them vivid — don't cram all of them in.
- Human texture: vary sentence length; one specific, believable observation beats three superlatives. It should read slightly imperfect and personal, never like a template. An honest, small qualifier ("he's not the loudest voice in the room") makes the praise credible.
- Relationship framing: speak as someone who has worked closely with him, but do NOT name a specific company, team, project, or time period for the relationship — the real referrer will add that. Never invent specific shared events, dates, or metrics.
- End with a plain, direct endorsement tied to what THIS role actually demands per the JD ("if you need someone who…, he's the one I'd hand it to").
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
        : `Write the former-manager referral note for this role, per the referral rules.`;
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
