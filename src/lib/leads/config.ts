/** Job-leads knobs (client-safe: pure env parsing, no db/queue imports). */

const num = (v: string | undefined, d: number) => {
  const n = v ? Number(v) : NaN;
  return Number.isFinite(n) ? n : d;
};

/** pg-boss queue name — separate from the tailor queue on purpose: a slow
 * fetch round must never block paid tailor runs. */
export const LEADS_QUEUE = "leads_refresh";

/** Final shortlist size per day ("精选 20"). */
export const LEADS_PICK_COUNT = num(process.env.LEADS_PICK_COUNT, 20);

/** How many lexical-top candidates get the (paid) LLM fit score per refresh. */
export const LEADS_LLM_TOP_N = num(process.env.LEADS_LLM_TOP_N, 50);

/** Upstream posted-claim freshness window (wide-in; strict-out is first-seen). */
export const LEADS_FRESH_HOURS = num(process.env.LEADS_FRESH_HOURS, 48);

/** Aggregator query strings (comma-separated). */
export function leadsSearchQueries(): string[] {
  const raw = process.env.LEADS_SEARCH_QUERIES ?? "software engineer";
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** UTC batch date key (YYYY-MM-DD) — one batch per user per day. */
export function batchDateKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}
