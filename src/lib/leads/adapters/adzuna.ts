import { z } from "zod";
import { fetchJson, parseOrThrow, sleep } from "../fetch";
import type { RawPosting } from "../types";

/**
 * Adzuna official API — free breadth backstop. Descriptions are TRUNCATED
 * snippets (~500 chars): leads are marked jdComplete=false and the UI routes
 * users to the source posting instead of one-click tailor.
 * Env-gated: needs ADZUNA_APP_ID + ADZUNA_APP_KEY.
 */

export function adzunaEnabled(): boolean {
  return Boolean(process.env.ADZUNA_APP_ID && process.env.ADZUNA_APP_KEY);
}

const resultSchema = z.object({
  id: z.string(),
  title: z.string(),
  company: z.object({ display_name: z.string().optional().nullable() }).optional().nullable(),
  location: z.object({ display_name: z.string().optional().nullable() }).optional().nullable(),
  redirect_url: z.string(),
  description: z.string().optional().nullable(),
  created: z.string().optional().nullable(),
});

const respSchema = z.object({ results: z.array(resultSchema).default([]) });

export async function fetchAdzuna(queries: string[]): Promise<RawPosting[]> {
  const id = process.env.ADZUNA_APP_ID;
  const key = process.env.ADZUNA_APP_KEY;
  if (!id || !key) return [];
  const out: RawPosting[] = [];
  for (const q of queries) {
    const url =
      `https://api.adzuna.com/v1/api/jobs/us/search/1?app_id=${id}&app_key=${key}` +
      `&what=${encodeURIComponent(q)}&max_days_old=1&results_per_page=50&content-type=application/json`;
    const resp = parseOrThrow(respSchema, await fetchJson(url), `adzuna:${q}`);
    for (const r of resp.results) {
      out.push({
        externalId: r.id,
        title: r.title,
        company: r.company?.display_name ?? "Unknown",
        locations: r.location?.display_name ? [r.location.display_name] : [],
        remote: null,
        url: r.redirect_url,
        jdText: r.description?.trim() || null,
        jdComplete: false, // Adzuna descriptions are truncated by design
        postedAtClaim: r.created ? new Date(r.created) : null,
      });
    }
    await sleep(2500); // 25 req/min free tier — stay far under
  }
  return out;
}
