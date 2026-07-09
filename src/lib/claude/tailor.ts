import { z } from "zod";
import { MOCK_USAGE, callStructured, mockEnabled } from "./client";
import {
  TAILOR_PROMPT_VERSION_V2,
  TAILOR_SYSTEM,
  buildTailorUserV2Parts,
  type TailorFeedback,
} from "./prompts/tailor-v2";
import type { Master } from "../master/schema";
import type { JdAnalysis } from "../ats/jd-analyzer";
import { archetypeToRole } from "../ats/jd-analyzer";

// Map common model drift in the `action` field back to a valid enum value
// (the model sometimes emits "include", "add", "modify", etc.). Unknown values
// default to "keep" — the conservative choice (verbatim master text).
const ACTION_ALIASES: Record<string, "keep" | "reorder" | "reword" | "exclude"> = {
  keep: "keep", include: "keep", add: "keep", retain: "keep", unchanged: "keep",
  reorder: "reorder", move: "reorder",
  reword: "reword", modify: "reword", edit: "reword", rewrite: "reword", update: "reword",
  exclude: "exclude", remove: "exclude", omit: "exclude", drop: "exclude", delete: "exclude",
};

export const tailoredBulletSchema = z.object({
  source_id: z.string(),
  action: z.preprocess(
    (v) => (typeof v === "string" ? (ACTION_ALIASES[v.toLowerCase()] ?? "keep") : v),
    z.enum(["keep", "reorder", "reword", "exclude"]),
  ),
  // Optional: keep/reorder/exclude text is restored from the master in resolve,
  // so the model only needs to emit text for reword. Defaulting to "" lets it
  // omit text for unchanged bullets, which keeps the output well under the cap
  // as the master grows.
  text: z.string().default(""),
  bold_terms: z.array(z.string()).default([]),
  change_reason: z.string().default(""),
});

/**
 * skills_order should be { groupKey: string[] }. The model sometimes returns an
 * object (or other shape) per group; coerce anything non-array to [] so resolve
 * falls back to the master's skill order (low-stakes, never breaks the run).
 */
const skillsOrderSchema = z.preprocess((v) => {
  if (!v || typeof v !== "object") return {};
  const out: Record<string, string[]> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    out[k] = Array.isArray(val)
      ? (val.filter((x) => typeof x === "string") as string[])
      : [];
  }
  return out;
}, z.record(z.array(z.string())).default({}));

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
  skills_order: skillsOrderSchema,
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
  if (mockEnabled()) {
    // An empty tailor result makes resolve() fall back to the full verified
    // baseline (every bullet → its master text) — exactly the conservative
    // default. So the mock run renders the real baseline resume, no model call.
    const result = tailorResultSchema.parse({
      overall_strategy:
        "[MOCK] Baseline preserved — ANTHROPIC_MOCK=1, no model call.",
    });
    return {
      result,
      promptVersion: `${TAILOR_PROMPT_VERSION_V2}+mock`,
      usage: MOCK_USAGE.tailor,
    };
  }
  const roleKey = archetypeToRole(analysis.role_archetype);
  const priorityHints =
    master.tailor_fields?.role_priority_defaults?.[roleKey] ?? [];

  // Prompt caching: the rules + master JSON prefix is identical across
  // validation retries, re-tailor passes, and runs — it's the dominant input
  // cost (master is ~18K tokens), so cache hits cut it by ~90%.
  const { prefix, rest } = buildTailorUserV2Parts({
    masterJson: JSON.stringify(master),
    jdText: jd,
    jdAnalysisJson: JSON.stringify(analysis),
    priorityHints,
    feedback,
  });
  // Optional experiment knob: TAILOR_THINKING_BUDGET=4000 enables a capped
  // extended-thinking budget on the tailor pass only (bills as output tokens).
  // Measure objective-score delta vs cost before adopting; default off.
  const thinkingBudget = Number(process.env.TAILOR_THINKING_BUDGET) || 0;

  const { data, usage } = await callStructured({
    system: TAILOR_SYSTEM,
    cachedUser: prefix,
    user: rest,
    thinkingBudget,
    schema: tailorResultSchema,
    temperature: 0,
    // Headroom for a large master. Output is dominated by the per-bullet list;
    // with text omitted for unchanged bullets this is plenty. (Raised from 16K
    // after sonnet-5 hit the ceiling; the compactness reminder in the prompt +
    // the max_tokens-aware retry in callStructured are the real guard.)
    maxTokens: 20000,
  });

  return { result: data, promptVersion: TAILOR_PROMPT_VERSION_V2, usage };
}
