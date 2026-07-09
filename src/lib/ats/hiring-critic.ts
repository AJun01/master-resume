import { z } from "zod";
import { MOCK_USAGE, callStructured, mockEnabled } from "../claude/client";
import {
  HIRING_CRITIC_PROMPT_VERSION,
  HIRING_CRITIC_SYSTEM,
  buildCriticUser,
  type CriticUserArgs,
} from "../claude/prompts/hiring-critic-v1";

/**
 * hiring-agent-style rubric critic — the OBJECTIVE FUNCTION for tailoring,
 * beyond ATS keyword coverage. Advisory only; never a QA blocker.
 *
 * Category maxes (must match the prompt). The model is instructed to respect
 * these, but we ALSO clamp in code — never trust the model's arithmetic
 * (mirrors hiring-agent's score.py, which re-caps every category).
 */
export const CRITIC_CATEGORY_MAX = {
  open_source: 35,
  self_projects: 30,
  production: 25,
  technical_skills: 10,
} as const;

export const CRITIC_MAX_CATEGORY_TOTAL = 100; // 35 + 30 + 25 + 10
export const CRITIC_MAX_BONUS = 20;
/** Final score is clamped to this range (categories + bonus - deductions). */
export const CRITIC_MIN_FINAL = -20;
export const CRITIC_MAX_FINAL = 120;

const categoryScoreSchema = z.object({
  score: z.number().min(0),
  max: z.number().positive(),
  evidence: z.string().min(1),
});

export const criticEvaluationSchema = z.object({
  scores: z.object({
    open_source: categoryScoreSchema,
    self_projects: categoryScoreSchema,
    production: categoryScoreSchema,
    technical_skills: categoryScoreSchema,
  }),
  bonus_points: z.object({
    total: z.number().min(0),
    breakdown: z.string().default(""),
  }),
  deductions: z.object({
    total: z.number().min(0),
    reasons: z.string().default(""),
  }),
  key_strengths: z.array(z.string()).min(1).max(5),
  areas_for_improvement: z.array(z.string()).min(1).max(5),
});

export type CriticEvaluation = z.infer<typeof criticEvaluationSchema>;

export type CriticCategory = keyof typeof CRITIC_CATEGORY_MAX;

export interface CriticScore {
  /** Per-category points after clamping to category max. */
  categories: Record<CriticCategory, number>;
  /** Sum of clamped category points (0..100). */
  categoryTotal: number;
  /** Clamped bonus (0..20). */
  bonus: number;
  /** Deductions (>= 0), applied negatively. */
  deductions: number;
  /** Final score, clamped to [-20, 120]. */
  total: number;
  /** total normalized to 0..1 over [-20, 120] — for the combined objective. */
  normalized: number;
}

/**
 * Apply hiring-agent's caps in code: clamp each category to its max, bonus to
 * 20, and the final to [-20, 120]. Defensive against model over-scoring.
 */
export function clampCriticScore(ev: CriticEvaluation): CriticScore {
  const categories = {} as Record<CriticCategory, number>;
  let categoryTotal = 0;
  for (const key of Object.keys(CRITIC_CATEGORY_MAX) as CriticCategory[]) {
    const raw = ev.scores[key].score;
    const capped = Math.max(0, Math.min(raw, CRITIC_CATEGORY_MAX[key]));
    categories[key] = capped;
    categoryTotal += capped;
  }

  const bonus = Math.max(0, Math.min(ev.bonus_points.total, CRITIC_MAX_BONUS));
  const deductions = Math.max(0, ev.deductions.total);

  const rawTotal = categoryTotal + bonus - deductions;
  const total = Math.max(CRITIC_MIN_FINAL, Math.min(rawTotal, CRITIC_MAX_FINAL));
  const normalized =
    (total - CRITIC_MIN_FINAL) / (CRITIC_MAX_FINAL - CRITIC_MIN_FINAL);

  return { categories, categoryTotal, bonus, deductions, total, normalized };
}

export interface CriticResult {
  evaluation: CriticEvaluation;
  score: CriticScore;
  promptVersion: string;
  usage: { input: number; output: number };
}

/**
 * Score a rendered resume with the rubric critic. The caller passes the plain
 * text from `renderResumeText`. Returns the raw evaluation (with evidence and
 * areas_for_improvement, consumed by the suggestions channel) plus the clamped,
 * normalized score used as part of the combined objective.
 */
export async function scoreWithCritic(
  args: CriticUserArgs,
  opts?: { model?: string },
): Promise<CriticResult> {
  if (mockEnabled()) {
    // Canned mid-range rubric (~half of each category max) — a plausible,
    // deterministic score so the objective/re-tailor logic has real numbers.
    const cat = (max: number) => ({
      score: Math.round(max / 2),
      max,
      evidence: "[mock] canned rubric evidence",
    });
    const evaluation: CriticEvaluation = {
      scores: {
        open_source: cat(CRITIC_CATEGORY_MAX.open_source),
        self_projects: cat(CRITIC_CATEGORY_MAX.self_projects),
        production: cat(CRITIC_CATEGORY_MAX.production),
        technical_skills: cat(CRITIC_CATEGORY_MAX.technical_skills),
      },
      bonus_points: { total: 5, breakdown: "[mock]" },
      deductions: { total: 0, reasons: "" },
      key_strengths: ["[mock] canned strength"],
      areas_for_improvement: ["[mock] canned improvement"],
    };
    return {
      evaluation,
      score: clampCriticScore(evaluation),
      promptVersion: `${HIRING_CRITIC_PROMPT_VERSION}+mock`,
      usage: MOCK_USAGE.critic,
    };
  }
  const { data, usage } = await callStructured({
    system: HIRING_CRITIC_SYSTEM,
    user: buildCriticUser(args),
    schema: criticEvaluationSchema,
    temperature: 0,
    maxTokens: 2000,
    model: opts?.model,
  });

  return {
    evaluation: data,
    score: clampCriticScore(data),
    promptVersion: HIRING_CRITIC_PROMPT_VERSION,
    usage,
  };
}
