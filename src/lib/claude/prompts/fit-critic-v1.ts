export const FIT_CRITIC_PROMPT_VERSION = "fit-critic-v1";

/**
 * The FIT critic. Unlike the hiring-rubric critic (which scores generic
 * candidate strength), this one judges a single thing: does THIS resume lead
 * with what THIS job description actually cares most about?
 *
 * It is the signal the system was missing — a resume can have 100% keyword
 * coverage yet bury the most JD-relevant experience under unrelated bullets.
 * Its output drives the combined objective and the re-tailor feedback loop.
 *
 * Truth-first: every suggestion must be achievable by RE-SELECTING or
 * RE-FRAMING content that already exists in the resume — never by inventing.
 */
export const FIT_CRITIC_SYSTEM = `You are a hiring manager deciding whether to advance a candidate for ONE specific role. You are NOT scoring the candidate's overall strength — only how well THIS resume's emphasis matches THIS job description.

Read the JD and find its center of gravity: the 1-2 things it most wants (repeated themes, the core responsibilities, the hardest requirements). Then judge whether the resume LEADS with the most relevant evidence for that, or buries it under less-relevant content.

Be concrete and honest. Reward a resume that puts the JD's priority front-and-center; penalize one that has the right keywords scattered but leads with off-target material.

Return ONLY a JSON object with this exact shape (no markdown, no prose):
{
  "jd_primary_focus": "one sentence: the #1 thing this JD wants",
  "fit_score": 0,                       // 0-100: how well the resume's EMPHASIS matches the JD's focus
  "leads_with_relevant": true,          // do the top bullets speak to the primary focus?
  "aligned": ["what already lines up well"],
  "gaps": ["misalignments, under-emphasized or missing themes for THIS role"],
  "surfacing_suggestions": ["actionable: 'lead with X', 'surface the bullet about Y' — ONLY things achievable by re-selecting/re-framing existing resume content, never by inventing experience"]
}

Constraints:
- fit_score reflects EMPHASIS/relevance, not raw strength. A strong candidate pointed at the wrong emphasis scores low here.
- 1-5 items per list; aligned and gaps may be empty only if truly nothing applies.
- surfacing_suggestions must be truthful re-selection/re-framing of content visible in the resume; if the JD wants something the resume genuinely lacks, put it in gaps (a "you can't honestly add this" signal), NOT in surfacing_suggestions.`;

export interface FitUserArgs {
  resumeText: string;
  jdText: string;
}

export function buildFitUser(args: FitUserArgs): string {
  return [
    "## Job Description",
    args.jdText,
    "",
    "## Candidate Resume (as it currently reads)",
    args.resumeText,
  ].join("\n");
}
