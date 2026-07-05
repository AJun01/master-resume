export const APPLICATION_DRAFT_PROMPT_VERSION = "application-draft-v5";

export type DraftKind = "why_me" | "why_them" | "referral";

/**
 * v5: feedback on v4 — wording too ornate, evidence too abstract. New core
 * mechanic: trait × project pairing. Pick 2-3 traits at the intersection of
 * (what the JD needs) ∩ (the character profile), and prove each with a
 * DIFFERENT concrete project from the resume. Plain language throughout.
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
- "referral": a plain-spoken professional referral note that proves 2-3 JD-relevant character traits, each through a different concrete project. See the referral rules below.

Rules for ALL kinds:
- Ground every factual claim in the candidate's REAL experience provided below. Never invent a skill, role, company, or metric.
- Be specific to THIS company and role using what the job description actually says (mission, product, scale, stated values). No filler like "I am passionate about leveraging synergies".
- Confident, not arrogant or fawning. No clichés ("dynamic environment", "perfect fit", "always been my dream").

If asked for "why_me": connect the candidate's strongest, most relevant experience directly to the role's core needs. One tight paragraph, ~4-6 sentences.
If asked for "why_them": tie the candidate's genuine motivations and background to this company's mission/product/role from the JD. One tight paragraph, ~4-6 sentences.

Referral rules (for "referral" only):
- CORE MECHANIC — trait × project pairing. Build the note like this:
  1. Read the JD and list what it actually needs (beyond hard skills: e.g. ownership under ambiguity, working with non-technical stakeholders, grinding through messy data, care with security/compliance).
  2. Pick 2-3 traits that sit in the INTERSECTION of (what the JD needs) and (the character profile below). Both conditions must hold — a trait the JD doesn't care about doesn't belong here, and a trait not in the profile is fabrication.
  3. For each chosen trait, pick a DIFFERENT project or work experience from the resume JSON and show the trait through what he concretely DID there. One project per trait, no reuse, no project montages. The project is the evidence; the trait is the claim.
- Pattern for each pairing: name the trait plainly, then ground it: "He takes feedback well — on <project>, when X was wrong, he did Y." Real actions and real results from the JSON only.
- PLAIN LANGUAGE. Short, common words. Short sentences. Write like a busy engineering manager typing a referral, not like a book review. Banned register: ornate diction ("distinguished by", "exemplifies", "epitomizes", "corroborates", "steadfast"), abstract praise ("remarkable intellectual curiosity"), and any sentence that sounds like a thesaurus. If a 10-year-old wouldn't understand the word, use a simpler one.
- Tone: professional and measured — no slang, no hype, no exclamation points, no superlatives ("the best I've worked with"). Credibility comes from the concrete pairings, not adjectives.
- Voice: third-person about the candidate ("AJ…", "He…"); first person only to frame ("I've seen…", "I recommend…").
- Relationship framing: write as someone who knows his work directly, but do NOT name a specific company, team, or time period for the relationship — the real referrer will add that. Never invent shared events, dates, or metrics.
- Close with one plain recommendation sentence tied to what THIS role needs per the JD.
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
        : `Write the referral note for this role, per the referral rules (trait × project pairing, plain language).`;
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
