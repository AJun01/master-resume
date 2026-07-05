import fs from "node:fs";
import path from "node:path";

/**
 * Personal content lives in a git-ignored `profile/` directory so app code
 * (shared, mergeable) stays separate from the user's own data:
 *
 *   profile/master.json   — content SOT (bullets, facts, metrics)
 *   profile/resume.html   — visual SOT reference
 *   profile/style.css     — visual SOT stylesheet
 *   profile/character.md  — referral character profile (optional)
 *
 * Override the location with PROFILE_DIR. Server-only (node:fs).
 */
export const PROFILE_DIR = process.env.PROFILE_DIR
  ? path.resolve(process.env.PROFILE_DIR)
  : path.join(process.cwd(), "profile");

const LEGACY_FILES = ["master.json", "resume.html", "style.css"];

let ensured = false;

/**
 * Make sure the profile exists. Pre-profile layouts (personal files at the
 * repo root) are migrated automatically by copying — root copies are left in
 * place so nothing is destructive; delete them once verified.
 */
export function ensureProfile(): void {
  if (ensured) return;
  if (!fs.existsSync(path.join(PROFILE_DIR, "master.json"))) {
    const legacyMaster = path.join(process.cwd(), "master.json");
    if (fs.existsSync(legacyMaster)) {
      fs.mkdirSync(PROFILE_DIR, { recursive: true });
      for (const f of LEGACY_FILES) {
        const src = path.join(process.cwd(), f);
        const dest = path.join(PROFILE_DIR, f);
        if (fs.existsSync(src) && !fs.existsSync(dest)) {
          fs.copyFileSync(src, dest);
        }
      }
      console.log(
        `[profile] Migrated legacy root files into ${PROFILE_DIR}. ` +
          "Root copies were left in place — remove them once you've verified the app runs.",
      );
    } else {
      throw new Error(
        `No profile found at ${PROFILE_DIR}. Run \`npm run profile:init\`, then fill in ` +
          "profile/master.json, profile/resume.html, profile/style.css (and optionally profile/character.md).",
      );
    }
  }
  ensured = true;
}

/** Absolute path of a file inside the profile (ensures the profile exists). */
export function profilePath(file: string): string {
  ensureProfile();
  return path.join(PROFILE_DIR, file);
}

/**
 * The referral character profile, if the user has written one. Optional —
 * referral drafts fall back to resume-only evidence without it.
 */
export function loadCharacterProfile(): string | null {
  try {
    const text = fs.readFileSync(profilePath("character.md"), "utf8").trim();
    return text.length ? text : null;
  } catch {
    return null;
  }
}
