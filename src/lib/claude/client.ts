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

/**
 * Abort signal for the CURRENT tailor run (single-user app: at most one run
 * at a time, enforced by the /api/tailor lock). When the browser disconnects
 * or the user cancels, every in-flight and subsequent Claude call in that run
 * aborts instead of silently burning tokens in the background.
 */
let activeSignal: AbortSignal | null = null;
export function setActiveAbortSignal(signal: AbortSignal | null): void {
  activeSignal = signal;
}

interface CallOptions<S extends z.ZodTypeAny> {
  system: string;
  user: string;
  schema: S;
  model?: string;
  maxTokens?: number;
  /** temperature 0 for deterministic structured output. */
  temperature?: number;
  /**
   * Optional STABLE user-prompt prefix (e.g. the master resume JSON) sent as
   * its own content block marked with cache_control. Identical prefixes hit
   * Anthropic's prompt cache (~90% cheaper to read) across retries, re-tailor
   * passes, and runs within the cache TTL. Keep everything variable (JD,
   * feedback, retry error notes) in `user`, which stays after the prefix.
   */
  cachedUser?: string;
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
    if (activeSignal?.aborted) {
      throw new Error("Run aborted by client — skipping remaining model calls.");
    }
    // System prompts are stable per call type → always cache-eligible (blocks
    // under the model's minimum cacheable size are simply not cached).
    const content: Anthropic.TextBlockParam[] = [];
    if (opts.cachedUser) {
      content.push({
        type: "text",
        text: opts.cachedUser,
        cache_control: { type: "ephemeral" },
      });
    }
    content.push({ type: "text", text: userContent });

    const resp = await claude.messages.create(
      {
        model,
        max_tokens: maxTokens,
        system: [
          {
            type: "text",
            text: opts.system,
            cache_control: { type: "ephemeral" },
          },
        ],
        messages: [{ role: "user", content }],
      },
      { signal: activeSignal ?? undefined },
    );

    // Fold cache traffic into the input figure at its billed rate so the
    // cost estimate stays honest: cache writes bill at 1.25×, reads at 0.1×.
    const u = resp.usage;
    const effectiveInput =
      (u?.input_tokens ?? 0) +
      1.25 * (u?.cache_creation_input_tokens ?? 0) +
      0.1 * (u?.cache_read_input_tokens ?? 0);
    usage = {
      input: usage.input + Math.round(effectiveInput),
      output: usage.output + (u?.output_tokens ?? 0),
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
