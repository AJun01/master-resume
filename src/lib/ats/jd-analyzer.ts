import { z } from "zod";
import { MOCK_USAGE, callStructured, mockEnabled } from "../claude/client";
import {
  JD_ANALYZER_PROMPT_VERSION,
  JD_ANALYZER_SYSTEM,
  buildJdAnalyzerUser,
} from "../claude/prompts/jd-analyzer-v2";

export const jdAnalysisSchema = z.object({
  company: z.string().default(""),
  role_title: z.string().default(""),
  must_have_keywords: z.array(z.string()).default([]),
  nice_to_have_keywords: z.array(z.string()).default([]),
  seniority: z
    .enum(["intern", "junior", "mid", "senior", "staff"])
    .default("mid"),
  role_archetype: z
    .enum(["backend", "frontend", "fullstack", "ai_ml", "fde", "infra", "data"])
    .default("fullstack"),
  title_suggestion: z.string().default(""),
  company_one_liner: z.string().default(""),
  jd_posted_at: z.string().nullable().default(null),
});

export type JdAnalysis = z.infer<typeof jdAnalysisSchema>;

export async function analyzeJd(jd: string): Promise<{
  analysis: JdAnalysis;
  promptVersion: string;
  usage: { input: number; output: number };
}> {
  if (mockEnabled()) {
    // Empty must-have keywords → keyword coverage is trivially complete, so the
    // canned baseline resume sails through the QA gate for a clean smoke run.
    const analysis = jdAnalysisSchema.parse({
      seniority: "mid",
      role_archetype: "fullstack",
      title_suggestion: "Software Engineer",
      company_one_liner: "[mock] canned JD analysis (ANTHROPIC_MOCK=1)",
    });
    return {
      analysis,
      promptVersion: `${JD_ANALYZER_PROMPT_VERSION}+mock`,
      usage: MOCK_USAGE.analyze,
    };
  }
  const { data, usage } = await callStructured({
    system: JD_ANALYZER_SYSTEM,
    user: buildJdAnalyzerUser(jd),
    schema: jdAnalysisSchema,
    temperature: 0,
    maxTokens: 2000,
  });
  return { analysis: data, promptVersion: JD_ANALYZER_PROMPT_VERSION, usage };
}

/** Map JD archetype to the closest master target-role key. */
export function archetypeToRole(a: JdAnalysis["role_archetype"]): string {
  switch (a) {
    case "ai_ml":
      return "AI Engineer";
    case "fde":
      return "FDE";
    case "frontend":
    case "fullstack":
      return "FSE (Full Stack - FE/BE)";
    case "backend":
    case "infra":
    case "data":
      return "SWE";
    default:
      return "SWE";
  }
}
