import { z } from "zod";
import { callStructured } from "../claude/client";
import {
  FIT_CRITIC_PROMPT_VERSION,
  FIT_CRITIC_SYSTEM,
  buildFitUser,
} from "../claude/prompts/fit-critic-v1";

/**
 * The FIT critic: scores how well the resume's EMPHASIS matches THIS JD (does it
 * lead with the most relevant evidence?), independent of generic strength.
 * Advisory only; feeds the combined objective and the re-tailor loop.
 */
export const fitEvaluationSchema = z.object({
  jd_primary_focus: z.string().default(""),
  fit_score: z.number().min(0).max(100),
  leads_with_relevant: z.boolean().default(false),
  aligned: z.array(z.string()).default([]),
  gaps: z.array(z.string()).default([]),
  surfacing_suggestions: z.array(z.string()).default([]),
});

export type FitEvaluation = z.infer<typeof fitEvaluationSchema>;

export interface FitResult {
  evaluation: FitEvaluation;
  /** fit_score normalized to 0..1 — the objective's emphasis-alignment term. */
  fitNormalized: number;
  promptVersion: string;
  usage: { input: number; output: number };
}

export async function scoreFit(
  args: { resumeText: string; jdText: string },
  opts?: { model?: string },
): Promise<FitResult> {
  const { data, usage } = await callStructured({
    system: FIT_CRITIC_SYSTEM,
    user: buildFitUser(args),
    schema: fitEvaluationSchema,
    temperature: 0,
    maxTokens: 1500,
    model: opts?.model,
  });

  return {
    evaluation: data,
    fitNormalized: Math.max(0, Math.min(1, data.fit_score / 100)),
    promptVersion: FIT_CRITIC_PROMPT_VERSION,
    usage,
  };
}
