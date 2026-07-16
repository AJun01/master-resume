import { z } from "zod";
import { callStructured, mockEnabled } from "../claude/client";
import {
  LEAD_SCORE_PROMPT_VERSION,
  LEAD_SCORE_SYSTEM,
  buildLeadScoreUser,
} from "../claude/prompts/lead-score-v1";
import type { Master } from "../master/schema";

/** LLM fit score for one lead (top-N after the lexical prefilter). */

const schema = z.object({
  fit_score: z.number().min(0).max(100),
  reasons: z.array(z.string()).max(3).default([]),
  hard_blockers: z.array(z.string()).max(2).default([]),
});

export type LeadScoreOutput = z.infer<typeof schema>;

export interface LlmScoreResult {
  data: LeadScoreOutput;
  usage: { input: number; output: number };
  promptVersion: string;
}

/** Compact profile summary — stable across leads in one batch, so it rides
 * the cachedUser slot and hits Anthropic's prompt cache for calls 2..N. */
export function buildProfileSummary(master: Master): string {
  const skills = Object.values(master.skills)
    .map((g) => `${g.label}: ${g.items.join(", ")}`)
    .join("\n");
  const roles = master.experience
    .map((e) => `- ${e.title} @ ${e.company} (${e.start}–${e.end})`)
    .join("\n");
  return `SKILLS:\n${skills}\n\nEXPERIENCE:\n${roles}`;
}

export async function scoreLead(input: {
  profileSummary: string;
  jobTitle: string;
  company: string;
  jdText: string;
}): Promise<LlmScoreResult> {
  if (mockEnabled()) {
    return {
      data: {
        fit_score: 50 + (hashCode(input.jobTitle + input.company) % 45),
        reasons: ["mock score"],
        hard_blockers: [],
      },
      usage: { input: 800, output: 60 },
      promptVersion: LEAD_SCORE_PROMPT_VERSION,
    };
  }
  const { data, usage } = await callStructured({
    system: LEAD_SCORE_SYSTEM,
    cachedUser: `CANDIDATE PROFILE (verified):\n${input.profileSummary}`,
    user: buildLeadScoreUser({ ...input, profileSummary: "(see above)" }),
    schema,
    maxTokens: 400,
  });
  return { data, usage, promptVersion: LEAD_SCORE_PROMPT_VERSION };
}

function hashCode(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}
