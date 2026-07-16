import { z } from "zod";
import { htmlToPlainText } from "../../resume/html-text";
import { fetchJson, parseOrThrow } from "../fetch";
import type { RawPosting } from "../types";

/**
 * Ashby public job-board API (official, keyless). Single call includes
 * `descriptionHtml` + `publishedAt` + `isRemote`.
 */

const jobSchema = z.object({
  id: z.string(),
  title: z.string(),
  location: z.string().optional().nullable(),
  secondaryLocations: z
    .array(z.object({ location: z.string() }))
    .optional()
    .nullable(),
  publishedAt: z.string().optional().nullable(),
  isRemote: z.boolean().optional().nullable(),
  jobUrl: z.string(),
  descriptionHtml: z.string().optional().nullable(),
});

const listSchema = z.object({ jobs: z.array(jobSchema) });

export async function fetchAshby(
  token: string,
  company: string,
): Promise<RawPosting[]> {
  const list = parseOrThrow(
    listSchema,
    await fetchJson(
      `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(token)}?includeCompensation=true`,
    ),
    `ashby:${token}`,
  );

  return list.jobs.map((j) => {
    const locations = [
      ...(j.location ? [j.location] : []),
      ...(j.secondaryLocations?.map((s) => s.location) ?? []),
    ];
    const jdText = j.descriptionHtml
      ? htmlToPlainText(j.descriptionHtml).trim() || null
      : null;
    return {
      externalId: j.id,
      title: j.title,
      company,
      locations,
      remote: j.isRemote ?? null,
      url: j.jobUrl,
      jdText,
      jdComplete: Boolean(jdText),
      postedAtClaim: j.publishedAt ? new Date(j.publishedAt) : null,
    };
  });
}
