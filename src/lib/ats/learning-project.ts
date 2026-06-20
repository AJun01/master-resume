import { z } from "zod";
import { callStructured } from "../claude/client";
import {
  LEARNING_PROJECT_PROMPT_VERSION,
  LEARNING_PROJECT_SYSTEM,
  buildLearningProjectUser,
  type LearningProjectArgs,
} from "../claude/prompts/learning-project-v1";

export const learningProjectSchema = z.object({
  title: z.string(),
  summary: z.string().default(""),
  unlocks: z.array(z.string()).default([]),
  stack: z.array(z.string()).default([]),
  steps: z
    .array(
      z.object({
        action: z.string(),
        proves: z.string().default(""),
        bullet: z.string().default(""),
      }),
    )
    .default([]),
});

export type LearningProject = z.infer<typeof learningProjectSchema>;

/**
 * Generate a concrete, buildable project that closes the JD's missing core
 * skills — the honest path to "adding a keyword": build it, then claim it.
 */
export async function generateLearningProject(
  args: LearningProjectArgs,
): Promise<{
  project: LearningProject;
  promptVersion: string;
  usage: { input: number; output: number };
}> {
  const { data, usage } = await callStructured({
    system: LEARNING_PROJECT_SYSTEM,
    user: buildLearningProjectUser(args),
    schema: learningProjectSchema,
    temperature: 0,
    maxTokens: 2500,
  });
  return {
    project: data,
    promptVersion: LEARNING_PROJECT_PROMPT_VERSION,
    usage,
  };
}
