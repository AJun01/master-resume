import { z } from "zod";
import { fetchJson, parseOrThrow, sleep } from "../fetch";
import type { RawPosting } from "../types";

/**
 * JSearch (RapidAPI, Google-for-Jobs index) — breadth source with FULL job
 * descriptions (unlike Adzuna's snippets), so its leads support one-click
 * tailor. Env-gated: no JSEARCH_API_KEY → adapter reports itself disabled.
 * Button-model volume (a handful of queries once a day) fits the free tier.
 */

export function jsearchEnabled(): boolean {
  return Boolean(process.env.JSEARCH_API_KEY);
}

const jobSchema = z.object({
  job_id: z.string(),
  job_title: z.string(),
  employer_name: z.string(),
  job_city: z.string().optional().nullable(),
  job_state: z.string().optional().nullable(),
  job_country: z.string().optional().nullable(),
  job_is_remote: z.boolean().optional().nullable(),
  job_apply_link: z.string(),
  job_description: z.string().optional().nullable(),
  job_posted_at_datetime_utc: z.string().optional().nullable(),
});

const respSchema = z.object({ data: z.array(jobSchema).default([]) });

export async function fetchJsearch(queries: string[]): Promise<RawPosting[]> {
  const key = process.env.JSEARCH_API_KEY;
  if (!key) return [];
  const out: RawPosting[] = [];
  for (const q of queries) {
    const url =
      `https://jsearch.p.rapidapi.com/search?query=${encodeURIComponent(q)}` +
      `&date_posted=today&num_pages=1`;
    const resp = parseOrThrow(
      respSchema,
      await fetchJson(url, {
        headers: {
          "X-RapidAPI-Key": key,
          "X-RapidAPI-Host": "jsearch.p.rapidapi.com",
        },
      }),
      `jsearch:${q}`,
    );
    for (const j of resp.data) {
      const loc = [j.job_city, j.job_state, j.job_country]
        .filter(Boolean)
        .join(", ");
      out.push({
        externalId: j.job_id,
        title: j.job_title,
        company: j.employer_name,
        locations: loc ? [loc] : [],
        remote: j.job_is_remote ?? null,
        url: j.job_apply_link,
        jdText: j.job_description?.trim() || null,
        jdComplete: Boolean(j.job_description && j.job_description.length > 800),
        postedAtClaim: j.job_posted_at_datetime_utc
          ? new Date(j.job_posted_at_datetime_utc)
          : null,
      });
    }
    await sleep(1200); // free-tier politeness between queries
  }
  return out;
}
