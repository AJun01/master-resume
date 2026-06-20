import { z } from "zod";
import { callStructured } from "./client";
import {
  TAILOR_PROMPT_VERSION_V2,
  TAILOR_SYSTEM,
  buildTailorUserV2,
  type TailorFeedback,
} from "./prompts/tailor-v2";
import type { Master } from "../master/schema";
import type { JdAnalysis } from "../ats/jd-analyzer";
import { archetypeToRole } from "../ats/jd-analyzer";

export const tailoredBulletSchema = z.object({
  source_id: z.string(),
  action: z.enum(["keep", "reorder", "reword", "exclude"]),
  text: z.string(),
  bold_terms: z.array(z.string()).default([]),
  change_reason: z.string().default(""),
});

export const tailoredExperienceSchema = z.object({
  company: z.string(),
  include: z.boolean().default(true),
  title: z.string(),
  bullets: z.array(tailoredBulletSchema),
});

export const tailoredProjectSchema = z.object({
  id: z.string(),
  include: z.boolean().default(true),
  bullets: z.array(tailoredBulletSchema),
});

export const tailorResultSchema = z.object({
  overall_strategy: z.string().default(""),
  skills_order: z.record(z.array(z.string())).default({}),
  experience: z.array(tailoredExperienceSchema).default([]),
  projects: z.array(tailoredProjectSchema).default([]),
  omissions: z
    .array(
      z.object({
        source_id: z.string(),
        section: z.string(),
        reason: z.string(),
      }),
    )
    .default([]),
});

export type TailorResult = z.infer<typeof tailorResultSchema>;
export type TailoredBullet = z.infer<typeof tailoredBulletSchema>;

export async function tailorResume(
  master: Master,
  jd: string,
  analysis: JdAnalysis,
  feedback?: TailorFeedback,
): Promise<{
  result: TailorResult;
  promptVersion: string;
  usage: { input: number; output: number };
}> {
  const roleKey = archetypeToRole(analysis.role_archetype);
  const priorityHints =
    master.tailor_fields?.role_priority_defaults?.[roleKey] ?? [];

  const { data, usage } = await callStructured({
    system: TAILOR_SYSTEM,
    user: buildTailorUserV2({
      masterJson: JSON.stringify(master),
      jdText: jd,
      jdAnalysisJson: JSON.stringify(analysis),
      priorityHints,
      feedback,
    }),
    schema: tailorResultSchema,
    temperature: 0,
    maxTokens: 8000,
  });

  return { result: data, promptVersion: TAILOR_PROMPT_VERSION_V2, usage };
}
