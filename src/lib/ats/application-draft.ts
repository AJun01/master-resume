import { z } from "zod";
import { callStructured } from "../claude/client";
import {
  APPLICATION_DRAFT_PROMPT_VERSION,
  APPLICATION_DRAFT_SYSTEM,
  buildDraftUser,
  type DraftArgs,
} from "../claude/prompts/application-draft-v1";

export const draftSchema = z.object({ draft: z.string() });
export type ApplicationDraft = z.infer<typeof draftSchema>;

/** Generate a "why me" / "why them" application answer, grounded in the JD + master. */
export async function generateApplicationDraft(args: DraftArgs): Promise<{
  draft: string;
  promptVersion: string;
  usage: { input: number; output: number };
}> {
  const { data, usage } = await callStructured({
    system: APPLICATION_DRAFT_SYSTEM,
    user: buildDraftUser(args),
    schema: draftSchema,
    temperature: 0,
    maxTokens: 1200,
  });
  return {
    draft: data.draft,
    promptVersion: APPLICATION_DRAFT_PROMPT_VERSION,
    usage,
  };
}
