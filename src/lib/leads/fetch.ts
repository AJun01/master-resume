import { z } from "zod";

/**
 * Polite HTTP for lead adapters (server-only): honest UA, hard timeout,
 * single retry with jitter for transient failures. Every adapter validates
 * responses with zod so upstream schema drift fails loudly per-source
 * (one broken board must never break the whole batch — the pipeline
 * try/catches per source).
 */

const UA = "resume-tailor-leads/1.0 (+job feed; contact: site owner)";
const TIMEOUT_MS = 30_000;

export async function fetchJson(url: string, init?: RequestInit): Promise<unknown> {
  const attempt = async () => {
    const res = await fetch(url, {
      ...init,
      headers: { "User-Agent": UA, Accept: "application/json", ...init?.headers },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
    return res.json();
  };
  try {
    return await attempt();
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // One retry for transient shapes only; 4xx are deterministic.
    if (/HTTP 4\d\d/.test(msg)) throw e;
    await sleep(1000 + Math.random() * 2000);
    return attempt();
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Parse with zod and throw a compact, source-attributable error. */
export function parseOrThrow<S extends z.ZodTypeAny>(
  schema: S,
  data: unknown,
  label: string,
): z.infer<S> {
  const res = schema.safeParse(data);
  if (!res.success) {
    const first = res.error.issues[0];
    throw new Error(
      `${label}: response schema drift (${first?.path.join(".")}: ${first?.message})`,
    );
  }
  return res.data;
}
