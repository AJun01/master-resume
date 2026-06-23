import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";

let client: Anthropic | null = null;

export function getClaude(): Anthropic {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      "ANTHROPIC_API_KEY is not set. Add it to .env.local (see .env.local.example).",
    );
  }
  // maxRetries: the SDK retries 429/5xx/overloaded (529) with exponential
  // backoff. Bump above the default (2) so a transient Anthropic overload is
  // absorbed instead of failing the tailor run. Longer overall timeout to match.
  if (!client)
    client = new Anthropic({ apiKey, maxRetries: 5, timeout: 120_000 });
  return client;
}

export const DEFAULT_MODEL =
  process.env.ANTHROPIC_MODEL || "claude-sonnet-4-20250514";

/** Strip markdown fences and extract the outermost JSON object/array. */
export function extractJson(text: string): string {
  let t = text.trim();
  t = t.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "");
  const firstObj = t.indexOf("{");
  const firstArr = t.indexOf("[");
  const start =
    firstArr === -1
      ? firstObj
      : firstObj === -1
        ? firstArr
        : Math.min(firstObj, firstArr);
  if (start === -1) return t.trim();
  const openChar = t[start];
  const closeChar = openChar === "{" ? "}" : "]";
  const end = t.lastIndexOf(closeChar);
  if (end === -1 || end < start) return t.slice(start).trim();
  return t.slice(start, end + 1).trim();
}

interface CallOptions<S extends z.ZodTypeAny> {
  system: string;
  user: string;
  schema: S;
  model?: string;
  maxTokens?: number;
  /** temperature 0 for deterministic structured output. */
  temperature?: number;
}

/**
 * Call Claude expecting structured JSON validated by a zod schema.
 * Retries once with a stricter instruction if parsing/validation fails.
 */
export async function callStructured<S extends z.ZodTypeAny>(
  opts: CallOptions<S>,
): Promise<{ data: z.infer<S>; usage: { input: number; output: number } }> {
  const claude = getClaude();
  const model = opts.model ?? DEFAULT_MODEL;
  const maxTokens = opts.maxTokens ?? 8000;

  let lastErr: Error | null = null;
  let usage = { input: 0, output: 0 };

  const MAX_ATTEMPTS = 3;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    // On a retry, feed back the EXACT validation errors so the model fixes the
    // specific fields it got wrong (not just "return valid JSON").
    const userContent =
      attempt === 0
        ? opts.user
        : `${opts.user}\n\nIMPORTANT: Your previous response failed schema validation with these errors:\n${lastErr?.message}\n\nReturn ONLY a corrected JSON object that fixes those exact issues — no prose, no markdown fences. Use only the allowed enum values and the exact field types (e.g. arrays where arrays are required).`;

    // NOTE: `temperature` is intentionally omitted. Newer Claude models
    // (e.g. claude-opus-4-8) deprecate it and reject the request if sent.
    // The `opts.temperature` field is kept for callers but not forwarded.
    const resp = await claude.messages.create({
      model,
      max_tokens: maxTokens,
      system: opts.system,
      messages: [{ role: "user", content: userContent }],
    });

    usage = {
      input: usage.input + (resp.usage?.input_tokens ?? 0),
      output: usage.output + (resp.usage?.output_tokens ?? 0),
    };

    const textPart = resp.content.find((c) => c.type === "text");
    const raw = textPart && "text" in textPart ? textPart.text : "";

    try {
      const json = JSON.parse(extractJson(raw));
      const parsed = opts.schema.safeParse(json);
      if (parsed.success) return { data: parsed.data, usage };
      lastErr = new Error(
        `Schema validation failed: ${parsed.error.issues
          .map((i) => `${i.path.join(".")}: ${i.message}`)
          .join("; ")}`,
      );
    } catch (e) {
      lastErr = new Error(`JSON parse failed: ${(e as Error).message}`);
    }
  }

  throw lastErr ?? new Error("Claude structured call failed");
}

/** Rough USD cost estimate for Sonnet-class pricing (input/output per Mtok). */
export function estimateCostUSD(usage: {
  input: number;
  output: number;
}): number {
  const inPerM = 3;
  const outPerM = 15;
  return (
    (usage.input / 1_000_000) * inPerM + (usage.output / 1_000_000) * outPerM
  );
}
