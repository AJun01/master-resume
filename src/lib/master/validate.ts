import { currentUserId } from "../auth/current-user";
import { getProfileContent } from "../profile/store";
import { masterSchema, type Master, type MasterBullet } from "./schema";

const cached = new Map<string, { cacheKey: string; data: Master }>();

/**
 * Load and validate the current user's master.json (local profile/ dir for
 * the bootstrap user, user_profiles row otherwise — see profile/store.ts).
 * Cached per user by the store's cache token, so manual edits are picked up
 * without a server restart while repeated tailor calls avoid re-parsing.
 */
export async function loadMaster(userId?: string): Promise<Master> {
  const uid = userId ?? (await currentUserId());
  const content = await getProfileContent(uid);
  const hit = cached.get(uid);
  if (hit && hit.cacheKey === content.cacheKey) return hit.data;

  let parsed: unknown;
  try {
    parsed = JSON.parse(content.masterRaw);
  } catch (e) {
    throw new Error(`master.json is not valid JSON: ${(e as Error).message}`);
  }

  const result = masterSchema.safeParse(parsed);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  - ${i.path.join(".") || "<root>"}: ${i.message}`)
      .join("\n");
    throw new Error(`master.json failed schema validation:\n${issues}`);
  }

  cached.set(uid, { cacheKey: content.cacheKey, data: result.data });
  return result.data;
}

/** Flatten every bullet across experience + projects with section metadata. */
export function allBullets(
  master: Master,
): Array<{ bullet: MasterBullet; section: "experience" | "project"; ownerId: string }> {
  const out: Array<{
    bullet: MasterBullet;
    section: "experience" | "project";
    ownerId: string;
  }> = [];
  for (const exp of master.experience) {
    for (const b of exp.bullets) {
      out.push({ bullet: b, section: "experience", ownerId: exp.company });
    }
  }
  for (const proj of master.projects) {
    for (const b of proj.bullets) {
      out.push({ bullet: b, section: "project", ownerId: proj.id });
    }
  }
  return out;
}

/** Index every bullet by id for O(1) lookup during tailoring / QA. */
export function bulletIndex(master: Master): Map<string, MasterBullet> {
  const idx = new Map<string, MasterBullet>();
  for (const { bullet } of allBullets(master)) idx.set(bullet.id, bullet);
  return idx;
}

/** Collect every metric string in the master (for fact-check grounding). */
export function allMetrics(master: Master): string[] {
  const set = new Set<string>();
  for (const { bullet } of allBullets(master)) {
    for (const m of bullet.metrics) set.add(m);
  }
  return [...set];
}

/** Flat set of skill items (used to forbid invented skills in tailoring). */
export function allSkillItems(master: Master): Set<string> {
  const set = new Set<string>();
  for (const group of Object.values(master.skills)) {
    for (const item of group.items) set.add(item.toLowerCase());
  }
  return set;
}
