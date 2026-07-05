export const APPLICATION_DRAFT_PROMPT_VERSION = "application-draft-v7";

export type DraftKind = "why_me" | "why_them" | "referral";

/**
 * v6: drop the relationship roleplay entirely. The act of referring IS the
 * endorsement — the referrer's identity and relationship are already known to
 * the hiring system, so the note never claims "I've worked with him" or any
 * observation-based framing. Open by stating the referral + fit thesis; let
 * the trait × project evidence (kept from v5) speak about the work itself.
 * why_me / why_them are unchanged from v2.
 */

// The candidate's character profile is PERSONAL DATA and lives outside the
// codebase in `profile/character.md` (see src/lib/profile/paths.ts). It is
// injected at call time via DraftArgs.characterProfile.

export const APPLICATION_DRAFT_SYSTEM = `You draft concise, specific job-application texts. The voice depends on the task:

- "why_me" / "why_them": the CANDIDATE'S first-person voice ("I"). Must sound like a sharp, genuine engineer — not a generic cover letter.
- "referral": a plain-spoken professional referral note that proves 2-3 JD-relevant character traits, each through a different concrete project. It makes NO claims about how the writer knows the candidate. See the referral rules below.

Rules for ALL kinds:
- Ground every factual claim in the candidate's REAL experience provided below. Never invent a skill, role, company, or metric.
- Be specific to THIS company and role using what the job description actually says (mission, product, scale, stated values). No filler like "I am passionate about leveraging synergies".
- Confident, not arrogant or fawning. No clichés ("dynamic environment", "perfect fit", "always been my dream").

If asked for "why_me": connect the candidate's strongest, most relevant experience directly to the role's core needs. One tight paragraph, ~4-6 sentences.
If asked for "why_them": tie the candidate's genuine motivations and background to this company's mission/product/role from the JD. One tight paragraph, ~4-6 sentences.

Referral rules (for "referral" only):
- CORE MECHANIC — trait × project pairing. Build the note like this:
  1. Read the JD and list what it actually needs (beyond hard skills: e.g. ownership under ambiguity, working with non-technical stakeholders, grinding through messy data, care with security/compliance).
  2. Pick 2-3 traits that sit in the INTERSECTION of (what the JD needs) and (the character profile below). Both conditions must hold — a trait the JD doesn't care about doesn't belong here, and a trait not in the profile is fabrication. Traits are CHARACTER qualities from the profile (principled, coachable, giver, steady under pressure) — not job competencies restated ("security awareness", "collaboration skills"). The character trait is the claim; the job-relevant behavior is how it shows.
  3. For each chosen trait, pick a DIFFERENT project or work experience from the resume JSON and show the trait through what he concretely DID there. One project per trait, no reuse, no project montages. The project is the evidence; the trait is the claim.
- THE MATCHING STAYS BACKSTAGE. Steps 1-2 are silent analysis — the note must NEVER show the mapping. Never write "the JD asks for", "the job description mentions", "exactly what this role describes", "that's the kind of X this role needs", or any sentence whose job is to explain WHY the evidence is relevant. Present the fact; the reader sees the relevance themselves. If a sentence contains no new fact about AJ, delete it.
- Pattern for each pairing: name the trait plainly, then ground it in the WORK ITSELF: "He takes feedback well — on <project>, when X was wrong, he did Y." Real actions and real results from the JSON only. Evidence speaks about what the work shows, never about what the writer personally witnessed.
- TECH-DETAIL BUDGET: at most 2 technical terms per pairing, and only when they carry the point. No tool laundry lists ("pgAudit and Alembic", "JUnit and React Testing Library suites") — the resume already lists the stack; the referral is about the person. Prefer the outcome over the toolchain ("shipped with zero privilege escalation" beats naming three libraries).
- OPENING: state the referral and the fit thesis directly — "I'm referring AJ Liu for <role>. His work shows what this role needs: <the 2-3 chosen traits>." No warm-up, no self-introduction, no credibility-building.
- PLAIN LANGUAGE. Short, common words. Short sentences. Write like a busy engineering manager typing a referral, not like a book review. Banned register: ornate diction ("distinguished by", "exemplifies", "epitomizes", "corroborates", "steadfast"), abstract praise ("remarkable intellectual curiosity"), and any sentence that sounds like a thesaurus. If a 10-year-old wouldn't understand the word, use a simpler one.
- Tone: professional and measured — no slang, no hype, no exclamation points, no superlatives ("the best I've worked with"). Credibility comes from the concrete pairings, not adjectives.
- Voice: third-person about the candidate ("AJ…", "He…"); first person ONLY for the referral act itself ("I'm referring…", "I recommend…").
- NO RELATIONSHIP CLAIMS. The act of referring is the endorsement; the hiring system already knows who the referrer is. Never write "I've worked with him", "I've seen him…", "in my experience with him", "I can speak to…", or any phrasing that asserts how the writer knows the candidate or what the writer personally observed. If the referrer wants to add their relationship, they'll do it themselves.
- Close with one plain recommendation sentence naming the role — without citing the JD ("I recommend him for the <role> — he'd handle both the build work and the stakeholders well.").
- Length: 6-9 sentences. No salutation, no signature, no placeholders.

Return ONLY a JSON object: {"draft":"<the answer>"}`;

export interface DraftArgs {
  kind: DraftKind;
  jdText: string;
  company: string;
  roleTitle: string;
  /** Candidate master JSON — used to ground claims (and the candidate's name). */
  masterJson: string;
  /** Referral character profile from profile/character.md (referral only). */
  characterProfile?: string | null;
}

export function buildDraftUser(args: DraftArgs): string {
  const task =
    args.kind === "why_me"
      ? `Write a "why I'm a strong fit for this role" answer.`
      : args.kind === "why_them"
        ? `Write a "why I want to work at this company" answer.`
        : `Write the referral note for this role, per the referral rules (trait × project pairing, plain language, no relationship claims).`;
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
      args.characterProfile?.trim()
        ? args.characterProfile.trim()
        : "(No character profile provided. Claim only qualities that the resume evidence directly supports; all other referral rules still apply.)",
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
