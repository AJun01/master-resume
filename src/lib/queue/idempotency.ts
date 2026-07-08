import { createHash } from "node:crypto";

/**
 * Idempotency key (roadmap P3 item 4): a duplicate tailor request — same user,
 * same job description, same master resume version — returns the existing job
 * instead of paying for the pipeline again.
 *
 * key = sha256( userId · normalizedJD · masterVersion )
 *
 * - normalizedJD collapses whitespace + lowercases so trivial copy/paste
 *   differences (trailing newline, double spaces) still dedupe. It deliberately
 *   does NOT strip punctuation — a genuinely different JD must produce a
 *   different key.
 * - masterVersion is a content hash of the user's master.json (see
 *   masterVersionHash), so editing the resume correctly invalidates the dedupe:
 *   re-tailoring the same JD against a changed master is a *different* request.
 */
export function computeIdempotencyKey(
  userId: string,
  jdText: string,
  masterVersion: string,
): string {
  const h = createHash("sha256");
  // Length-prefixed join so field boundaries can't be forged by content that
  // happens to contain the delimiter.
  h.update(`${userId.length}:${userId}`);
  const jd = normalizeJdForKey(jdText);
  h.update(`|${jd.length}:${jd}`);
  h.update(`|${masterVersion.length}:${masterVersion}`);
  return `idem_${h.digest("hex").slice(0, 40)}`;
}

/** Whitespace-collapsed, lowercased JD for stable keying. */
export function normalizeJdForKey(jdText: string): string {
  return jdText.replace(/\s+/g, " ").trim().toLowerCase();
}

/** Stable content hash of the user's master.json (the "master version"). */
export function masterVersionHash(masterRaw: string): string {
  return createHash("sha256").update(masterRaw).digest("hex").slice(0, 16);
}
