/**
 * Manual-tailor sandbox naming rules (client-safe, pure — unit-tested).
 *
 * AJ's manual convention in ~/Desktop/Resume:
 *   Resume_Yujun_Liu_2.13.26.pdf   (month.day.2-digit-year)
 *   Resume_Yujun_Liu_5.25.pdf      (month.day, year implied by mtime)
 *   Resume_Yujun_Liu_10:7.pdf      (one-off "month:day" variant — tolerated)
 *   Resume_Yujun_Liu.pdf           (undated original)
 * Prints from the sandbox are always named with TODAY in M.D.YY form.
 */

export const SANDBOX_BASENAME =
  process.env.SANDBOX_BASENAME ?? "Resume_Yujun_Liu";

export interface VersionFile {
  file: string;
  /** best-effort resolved date (suffix parse, mtime fallback filled by caller). */
  date: Date | null;
  /** raw suffix for display ("2.13.26"), or null for the undated file. */
  label: string | null;
}

/** Parse one filename against the convention. Returns null when it's not a
 * dated sibling of `base` (other resumes in the folder are ignored). */
export function parseVersionFile(
  name: string,
  base: string = SANDBOX_BASENAME,
  mtimeYear?: number,
): VersionFile | null {
  if (!name.endsWith(".pdf")) return null;
  const stem = name.slice(0, -4);
  if (stem === base) return { file: name, date: null, label: null };
  if (!stem.startsWith(base + "_")) return null;
  const suffix = stem.slice(base.length + 1);
  const m = suffix.match(/^(\d{1,2})[.:](\d{1,2})(?:\.(\d{2}))?$/);
  if (!m) return null;
  const [, mo, day, yy] = m;
  const month = Number(mo);
  const d = Number(day);
  if (month < 1 || month > 12 || d < 1 || d > 31) return null;
  const year = yy ? 2000 + Number(yy) : (mtimeYear ?? new Date().getFullYear());
  return {
    file: name,
    date: new Date(Date.UTC(year, month - 1, d)),
    label: suffix,
  };
}

/** Today's print filename per the convention: Resume_Yujun_Liu_7.16.26.pdf */
export function printFileName(
  now: Date = new Date(),
  base: string = SANDBOX_BASENAME,
): string {
  const m = now.getMonth() + 1;
  const d = now.getDate();
  const yy = String(now.getFullYear() % 100).padStart(2, "0");
  return `${base}_${m}.${d}.${yy}.pdf`;
}

/** Filename allow-list for the file-serving route (no traversal, pdf only). */
export function isSafeVersionName(name: string): boolean {
  return (
    !name.includes("/") &&
    !name.includes("\\") &&
    !name.includes("..") &&
    /^[\w .:()-]+\.pdf$/.test(name)
  );
}
