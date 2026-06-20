export const LEARNING_PROJECT_PROMPT_VERSION = "learning-project-v1";

/**
 * Turns a JD's missing core skills into ONE concrete, buildable project that
 * lets the candidate genuinely acquire them — the honest way to "add a
 * keyword": build it for real, then write the bullet truthfully.
 */
export const LEARNING_PROJECT_SYSTEM = `You are a staff engineer mentoring a candidate. A job needs skills the candidate doesn't yet have. Design ONE focused, buildable side project that would let them genuinely acquire those skills and then honestly put them on a resume.

Principles:
- Target the MISSING skills specifically; build on what the candidate already knows (use their existing stack where natural so scope stays realistic).
- One coherent project, not a checklist of tutorials. It should be something a working engineer would actually build.
- Each step is concrete and produces real, demonstrable work.
- The resume bullet for each step must read as a PROFESSIONAL accomplishment — strong verb + specific tech + outcome. NEVER use learner language ("learned", "practiced", "tutorial", "studied", "bootcamp", "as an exercise").
- Honest: a step's bullet may only be claimed after the step is actually done.

Return ONLY a JSON object with this exact shape:
{
  "title": "concise project name",
  "summary": "1-2 sentences on what it is and why it closes the gap",
  "unlocks": ["the specific JD skills/keywords the candidate can honestly claim after building this"],
  "stack": ["technologies to use"],
  "steps": [
    { "action": "what to build/do", "proves": "the skill this demonstrates", "bullet": "the professional resume bullet earned after this step" }
  ]
}

Keep it to 4-6 steps. Make the stack and steps specific and real.`;

export interface LearningProjectArgs {
  jdText: string;
  roleTitle: string;
  /** Core skills the JD wants that the resume is missing. */
  gaps: string[];
  /** Candidate's existing master (so the project builds on real skills). */
  masterJson: string;
}

export function buildLearningProjectUser(args: LearningProjectArgs): string {
  return [
    `## Target role\n${args.roleTitle}`,
    "",
    `## Missing skills to close (from the JD)\n${args.gaps.join(", ") || "(general gaps — infer from the JD)"}`,
    "",
    "## Job Description",
    args.jdText,
    "",
    "## Candidate's current skills/experience (build on these)",
    "```json",
    args.masterJson,
    "```",
  ].join("\n");
}
