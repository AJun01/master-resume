import { z } from "zod";
import { callStructured } from "./client";
import {
  PARSE_EMAIL_PROMPT_VERSION,
  PARSE_EMAIL_SYSTEM,
  buildParseEmailUser,
} from "./prompts/parse-email-v1";

export const emailParseSchema = z.object({
  is_recruiting: z.boolean().default(false),
  company: z.string().default(""),
  inferred_status: z
    .enum([
      "applied",
      "screening",
      "phone_screen",
      "technical",
      "onsite",
      "offer",
      "rejected",
      "none",
    ])
    .default("none"),
  confidence: z.number().min(0).max(1).default(0),
  interview_date: z.string().nullable().default(null),
  raw_signals: z.array(z.string()).default([]),
});

export type EmailParse = z.infer<typeof emailParseSchema>;

export async function parseEmail(args: {
  subject: string;
  from: string;
  body: string;
}): Promise<{ parse: EmailParse; promptVersion: string }> {
  const { data } = await callStructured({
    system: PARSE_EMAIL_SYSTEM,
    user: buildParseEmailUser(args),
    schema: emailParseSchema,
    temperature: 0,
    maxTokens: 1000,
  });
  return { parse: data, promptVersion: PARSE_EMAIL_PROMPT_VERSION };
}
