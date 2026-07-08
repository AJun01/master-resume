import fs from "node:fs";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { userProfiles } from "../db/schema";
import { LOCAL_USER_ID } from "../auth/current-user";
import { PROFILE_DIR, profilePath } from "./paths";

/**
 * Per-user profile content resolution (roadmap P1).
 *
 * Two backends behind one call:
 *  - LOCAL DIR — the bootstrap local user keeps the git-ignored `profile/`
 *    directory as an editor-friendly source of truth (mtime-cached), exactly
 *    the pre-multi-tenant behavior.
 *  - DB ROW — every other user (and deployments, where no directory exists)
 *    reads their `user_profiles` row (updatedAt-cached).
 *
 * `pushLocalProfileToDb()` copies the directory into the local user's row so
 * a deployment can be seeded from a dev machine.
 */

export interface ProfileContent {
  /** Raw master.json text — parsed & validated by loadMaster. */
  masterRaw: string;
  styleCss: string;
  characterMd: string | null;
  resumeHtml: string | null;
  /** Changes whenever the underlying content changes (cache token). */
  cacheKey: string;
}

export interface ProfilePatch {
  masterRaw?: string;
  styleCss?: string;
  characterMd?: string;
  resumeHtml?: string;
}

const cache = new Map<string, ProfileContent>();

function localDirAvailable(): boolean {
  try {
    return fs.existsSync(profilePath("master.json"));
  } catch {
    return false;
  }
}

function readLocalDir(): ProfileContent {
  const read = (f: string): string | null => {
    try {
      return fs.readFileSync(profilePath(f), "utf8");
    } catch {
      return null;
    }
  };
  const masterRaw = read("master.json");
  const styleCss = read("style.css");
  if (masterRaw == null || styleCss == null) {
    throw new Error(
      `profile/ is missing master.json or style.css (${PROFILE_DIR}). Run \`npm run profile:init\`.`,
    );
  }
  const mtime = (f: string): number => {
    try {
      return fs.statSync(profilePath(f)).mtimeMs;
    } catch {
      return 0;
    }
  };
  return {
    masterRaw,
    styleCss,
    characterMd: read("character.md"),
    resumeHtml: read("resume.html"),
    cacheKey: `dir:${mtime("master.json")}:${mtime("style.css")}:${mtime("character.md")}`,
  };
}

async function readDbRow(userId: string): Promise<ProfileContent> {
  const [row] = await db
    .select()
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId))
    .limit(1);
  if (!row || row.master == null || !row.styleCss) {
    throw new Error(
      `No profile stored for user ${userId}. ` +
        "Seed it (local user: `npm run profile:push`; others: account setup, roadmap P2).",
    );
  }
  return {
    masterRaw: JSON.stringify(row.master),
    styleCss: row.styleCss,
    characterMd: row.characterMd,
    resumeHtml: row.resumeHtml,
    cacheKey: `db:${new Date(row.updatedAt).getTime()}`,
  };
}

/** True when this user's profile is backed by the local `profile/` directory. */
export function usesLocalDir(userId: string): boolean {
  return userId === LOCAL_USER_ID && localDirAvailable();
}

/** Resolve a user's profile content (see module doc for backend selection). */
export async function getProfileContent(userId: string): Promise<ProfileContent> {
  if (usesLocalDir(userId)) {
    const fresh = readLocalDir();
    const cached = cache.get(userId);
    if (cached && cached.cacheKey === fresh.cacheKey) return cached;
    cache.set(userId, fresh);
    return fresh;
  }
  // DB rows change rarely; a tiny TTL would save a query, but profile reads
  // happen once per pipeline run — correctness over cleverness for now.
  const content = await readDbRow(userId);
  cache.set(userId, content);
  return content;
}

/**
 * Persist a partial profile update using the same backend rule as reads:
 * local user with a `profile/` directory → write the patched files; everyone
 * else → upsert their `user_profiles` row (only the provided fields).
 *
 * Deliberately does NOT validate masterRaw — validation lives in the API
 * layer (single place, better error reporting). Callers must pass
 * already-vetted content.
 */
export async function saveProfileContent(
  userId: string,
  patch: ProfilePatch,
): Promise<void> {
  if (usesLocalDir(userId)) {
    const files: Array<[keyof ProfilePatch, string]> = [
      ["masterRaw", "master.json"],
      ["styleCss", "style.css"],
      ["characterMd", "character.md"],
      ["resumeHtml", "resume.html"],
    ];
    for (const [key, file] of files) {
      const value = patch[key];
      if (value !== undefined) fs.writeFileSync(profilePath(file), value, "utf8");
    }
  } else {
    const set: Partial<typeof userProfiles.$inferInsert> = { updatedAt: new Date() };
    if (patch.masterRaw !== undefined) set.master = JSON.parse(patch.masterRaw);
    if (patch.styleCss !== undefined) set.styleCss = patch.styleCss;
    if (patch.characterMd !== undefined) set.characterMd = patch.characterMd;
    if (patch.resumeHtml !== undefined) set.resumeHtml = patch.resumeHtml;
    await db
      .insert(userProfiles)
      .values({ userId, ...set })
      .onConflictDoUpdate({ target: userProfiles.userId, set });
  }
  cache.delete(userId);
}

/** Upsert the local directory's content into a user's DB row. */
export async function pushLocalProfileToDb(
  userId: string = LOCAL_USER_ID,
): Promise<void> {
  const c = readLocalDir();
  await db
    .insert(userProfiles)
    .values({
      userId,
      master: JSON.parse(c.masterRaw),
      resumeHtml: c.resumeHtml,
      styleCss: c.styleCss,
      characterMd: c.characterMd,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: userProfiles.userId,
      set: {
        master: JSON.parse(c.masterRaw),
        resumeHtml: c.resumeHtml,
        styleCss: c.styleCss,
        characterMd: c.characterMd,
        updatedAt: new Date(),
      },
    });
  cache.delete(userId);
}
