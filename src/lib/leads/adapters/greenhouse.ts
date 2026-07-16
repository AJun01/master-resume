import { z } from "zod";
import { htmlToPlainText } from "../../resume/html-text";
import { fetchJson, parseOrThrow, sleep } from "../fetch";
import type { RawPosting } from "../types";

/**
 * Greenhouse public board API (official, keyless).
 * List WITHOUT content (big boards ship MBs of HTML otherwise); fetch details
 * only for ids the caller says are new (`needDetails`). `updated_at` is the
 * only timestamp and refreshes on ANY edit — stored as a claim, never trusted
 * as "posted" (research doc §5.1).
 */

const listSchema = z.object({
  jobs: z.array(
    z.object({
      id: z.number(),
      title: z.string(),
      updated_at: z.string().optional().nullable(),
      absolute_url: z.string(),
      location: z.object({ name: z.string() }).optional().nullable(),
    }),
  ),
});

const detailSchema = z.object({
  id: z.number(),
  content: z.string().default(""),
});

export async function fetchGreenhouse(
  token: string,
  company: string,
  needDetails: (externalId: string) => boolean,
): Promise<RawPosting[]> {
  const list = parseOrThrow(
    listSchema,
    await fetchJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(token)}/jobs`),
    `greenhouse:${token}`,
  );

  const out: RawPosting[] = [];
  for (const j of list.jobs) {
    const externalId = String(j.id);
    let jdText: string | null = null;
    if (needDetails(externalId)) {
      await sleep(300); // politeness between detail hits
      try {
        const detail = parseOrThrow(
          detailSchema,
          await fetchJson(
            `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(token)}/jobs/${j.id}`,
          ),
          `greenhouse:${token}:${j.id}`,
        );
        // content is HTML-escaped HTML — unescape, then strip to text.
        jdText = htmlToPlainText(unescapeHtml(detail.content)).trim() || null;
      } catch {
        jdText = null; // detail failure degrades to a snippet-less lead
      }
    }
    const location = j.location?.name ?? "";
    out.push({
      externalId,
      title: j.title,
      company,
      locations: location ? [location] : [],
      remote: /remote/i.test(location) ? true : null,
      url: j.absolute_url,
      jdText,
      jdComplete: jdText != null,
      postedAtClaim: j.updated_at ? new Date(j.updated_at) : null,
    });
  }
  return out;
}

function unescapeHtml(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}
