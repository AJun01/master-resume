import { z } from "zod";
import { MOCK_USAGE, callStructured, mockEnabled } from "../claude/client";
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
  if (mockEnabled()) {
    const evaluation = fitEvaluationSchema.parse({
      jd_primary_focus: "[mock] canned JD focus (ANTHROPIC_MOCK=1)",
      fit_score: 75,
      leads_with_relevant: true,
    });
    return {
      evaluation,
      fitNormalized: evaluation.fit_score / 100,
      promptVersion: `${FIT_CRITIC_PROMPT_VERSION}+mock`,
      usage: MOCK_USAGE.fit,
    };
  }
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
