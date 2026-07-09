import Anthropic from "@anthropic-ai/sdk";
import fs from "node:fs";
import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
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

/**
 * Mock mode (roadmap P5): with ANTHROPIC_MOCK=1 the four model-backed pipeline
 * steps (analyze / tailor / critic / fit) return canned outputs instead of
 * calling Anthropic — no API key needed, no tokens spent. resolve/render/QA and
 * every DB/queue/quota/billing path still run for real, so the whole system can
 * be smoke-tested and load-tested end-to-end for free. See the per-step short
 * circuits in ats/jd-analyzer, claude/tailor, ats/hiring-critic, ats/fit-critic.
 */
export function mockEnabled(): boolean {
  return process.env.ANTHROPIC_MOCK === "1";
}

/**
 * Canned token usage per mock call — realistic magnitudes so the usage ledger,
 * per-user quotas, and the hard token ceiling still accrue and can be exercised
 * under ANTHROPIC_MOCK (a mock run "costs" ~13K tokens even with critics off).
 */
export const MOCK_USAGE = {
  analyze: { input: 1500, output: 400 },
  tailor: { input: 8000, output: 3000 },
  critic: { input: 2000, output: 500 },
  fit: { input: 2000, output: 500 },
} as const;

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
 * PER-JOB abort signal (pre-beta hardening §2). The old process-global
 * `activeSignal` capped the worker at one job: any abort killed every run in
 * the process. The signal now rides an AsyncLocalStorage context — the worker
 * wraps each job in `runWithAbortSignal(signal, …)` and every model call in
 * that async subtree (and only that subtree) sees its own signal, which makes
 * worker concurrency > 1 safe. When the user cancels, in-flight and subsequent
 * Claude calls in that job abort instead of silently burning tokens.
 */
const abortStore = new AsyncLocalStorage<AbortSignal>();

/** Run `fn` with `signal` as the ambient abort signal for its async subtree. */
export function runWithAbortSignal<T>(
  signal: AbortSignal,
  fn: () => Promise<T>,
): Promise<T> {
  return abortStore.run(signal, fn);
}

/** The ambient signal for the current async context (null outside a job). */
function activeAbortSignal(): AbortSignal | null {
  return abortStore.getStore() ?? null;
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
  /**
   * Extended-thinking token budget for THIS call. Default 0 = disabled (this
   * pipeline is deterministic structured extraction; sonnet-5's adaptive
   * default once burned ~17K output tokens/call on invisible thinking).
   * Set > 0 to experiment — thinking bills as output, so budget it.
   */
  thinkingBudget?: number;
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
    const signal = activeAbortSignal();
    if (signal?.aborted) {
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

    // STREAMING, not create(): a long tailor generation (5-10K output tokens)
    // can exceed the SDK's fixed request timeout. With create() that meant
    // timeout → auto-retry → timeout … while Anthropic billed EVERY attempt
    // in full (once observed as 6 × 120s ≈ $1+ for zero output). A stream
    // keeps data flowing, so there is no dead-air timeout and exactly one
    // billed attempt. Client aborts still propagate via the signal.
    const msgStream = claude.messages.stream(
      {
        model,
        max_tokens: maxTokens,
        // Newer models (sonnet-5+) enable adaptive extended thinking BY
        // DEFAULT. Thinking tokens bill as output and were observed eating
        // ~17K of a 20K budget on the tailor call (truncating the actual
        // JSON). Default off; opt in per call with an explicit budget.
        thinking:
          opts.thinkingBudget && opts.thinkingBudget > 0
            ? { type: "enabled", budget_tokens: opts.thinkingBudget }
            : { type: "disabled" },
        system: [
          {
            type: "text",
            text: opts.system,
            cache_control: { type: "ephemeral" },
          },
        ],
        messages: [{ role: "user", content }],
      },
      { signal: signal ?? undefined, timeout: 600_000 },
    );
    const resp = await msgStream.finalMessage();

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

    // Every model call is visible in the server terminal — token burn is
    // never a black box. `attempt>0` lines flag schema-validation retries.
    const callCost = estimateCostUSD({
      input: Math.round(effectiveInput),
      output: u?.output_tokens ?? 0,
    });
    // Content block anatomy in the log line: if a thinking block is eating
    // the output budget, `blocks=` exposes it immediately.
    const blockSummary = resp.content
      .map((c) =>
        c.type === "text"
          ? `text(${(c as { text: string }).text.length}ch)`
          : c.type,
      )
      .join(",");
    console.log(
      `[claude] ${model} attempt=${attempt} in=${u?.input_tokens ?? 0}` +
        ` cacheWrite=${u?.cache_creation_input_tokens ?? 0}` +
        ` cacheRead=${u?.cache_read_input_tokens ?? 0}` +
        ` out=${u?.output_tokens ?? 0} stop=${resp.stop_reason}` +
        ` blocks=${blockSummary} ~$${callCost.toFixed(3)}`,
    );

    const textPart = resp.content.find((c) => c.type === "text");
    const raw = textPart && "text" in textPart ? textPart.text : "";

    // DEBUG CAPTURE: any failed attempt dumps the full raw response to
    // data/debug/ (git- and watcher-ignored) so failures are inspectable
    // instead of guessed at.
    const dumpFailure = (reason: string) => {
      try {
        const dir = path.join(process.cwd(), "data", "debug");
        fs.mkdirSync(dir, { recursive: true });
        const file = path.join(
          dir,
          `claude-fail-${new Date().toISOString().replace(/[:.]/g, "-")}-a${attempt}.json`,
        );
        fs.writeFileSync(
          file,
          JSON.stringify(
            {
              reason,
              model,
              attempt,
              stop_reason: resp.stop_reason,
              usage: u,
              blocks: resp.content.map((c) => ({
                type: c.type,
                preview:
                  c.type === "text"
                    ? undefined
                    : JSON.stringify(c).slice(0, 500),
              })),
              rawText: raw,
            },
            null,
            2,
          ),
          "utf8",
        );
        console.error(`[claude] attempt failed (${reason}) — raw response dumped to ${file}`);
      } catch {
        // debug capture must never break the run
      }
    };

    // Output hit the max_tokens ceiling → the JSON is truncated. Parsing is
    // pointless, and a generic "invalid JSON" retry hint makes the model
    // repeat the same overlong answer. Tell it exactly how to compress.
    if (resp.stop_reason === "max_tokens") {
      dumpFailure("max_tokens");
      lastErr = new Error(
        "Your previous response was CUT OFF at the output token limit — it was too long, not malformed. " +
          "Return the SAME JSON but compact: omit every optional or empty field (e.g. `text` for keep/reorder/exclude items), " +
          "keep every free-text field (change_reason, strategy, reasons) under 15 words, and output nothing but the JSON object.",
      );
      continue;
    }

    try {
      const json = JSON.parse(extractJson(raw));
      const parsed = opts.schema.safeParse(json);
      if (parsed.success) return { data: parsed.data, usage };
      lastErr = new Error(
        `Schema validation failed: ${parsed.error.issues
          .map((i) => `${i.path.join(".")}: ${i.message}`)
          .join("; ")}`,
      );
      dumpFailure("schema-validation");
    } catch (e) {
      lastErr = new Error(`JSON parse failed: ${(e as Error).message}`);
      dumpFailure("json-parse");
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
