import { z } from "zod";
import { fetchJson, parseOrThrow } from "../fetch";
import type { RawPosting } from "../types";

/**
 * Lever public postings API (official, keyless). One call returns full plain
 * descriptions (`descriptionPlain`) — no per-job detail fetch needed.
 * `createdAt` (epoch ms) is comparatively honest but still only a claim.
 */

const postingSchema = z.object({
  id: z.string(),
  text: z.string(), // title
  createdAt: z.number().optional().nullable(),
  hostedUrl: z.string(),
  descriptionPlain: z.string().optional().nullable(),
  categories: z
    .object({
      location: z.string().optional().nullable(),
      allLocations: z.array(z.string()).optional().nullable(),
      commitment: z.string().optional().nullable(),
    })
    .optional()
    .nullable(),
  workplaceType: z.string().optional().nullable(),
});

const listSchema = z.array(postingSchema);

export async function fetchLever(
  token: string,
  company: string,
): Promise<RawPosting[]> {
  const list = parseOrThrow(
    listSchema,
    await fetchJson(`https://api.lever.co/v0/postings/${encodeURIComponent(token)}?mode=json`),
    `lever:${token}`,
  );

  return list.map((p) => {
    const locations =
      p.categories?.allLocations?.filter(Boolean) ??
      (p.categories?.location ? [p.categories.location] : []);
    return {
      externalId: p.id,
      title: p.text,
      company,
      locations,
      remote:
        p.workplaceType === "remote"
          ? true
          : p.workplaceType
            ? false
            : /remote/i.test(locations.join(" ")) || null,
      url: p.hostedUrl,
      jdText: p.descriptionPlain?.trim() || null,
      jdComplete: Boolean(p.descriptionPlain?.trim()),
      postedAtClaim: p.createdAt ? new Date(p.createdAt) : null,
    };
  });
}
