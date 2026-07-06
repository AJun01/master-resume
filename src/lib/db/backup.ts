import fs from "node:fs";
import path from "node:path";
import { db, schema } from "./index";

/**
 * Portable JSON snapshots (Postgres era). Binary sqlite backups and WAL
 * checkpoints are gone — Neon owns physical durability (PITR). Snapshots
 * remain the user-controlled, git-friendly export/restore path and are
 * dialect-neutral by construction.
 */

const SNAPSHOT_DIR = path.join(process.cwd(), "data", "snapshots");
const KEEP_SNAPSHOTS = 20;

/** Tables in FK-safe insert order (reverse for delete). */
const TABLES = [
  "users",
  "applications",
  "jd_analyses",
  "resume_versions",
  "status_events",
  "email_events",
  "settings",
] as const;

const TABLE_MAP = {
  users: schema.users,
  applications: schema.applications,
  jd_analyses: schema.jdAnalyses,
  resume_versions: schema.resumeVersions,
  status_events: schema.statusEvents,
  email_events: schema.emailEvents,
  settings: schema.settings,
} as const;

function timestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

export interface Snapshot {
  exportedAt: string;
  version: 2;
  tables: Record<string, unknown[]>;
}

/** Full JSON dump of all tables. */
export async function exportSnapshot(): Promise<Snapshot> {
  const tables: Record<string, unknown[]> = {};
  for (const t of TABLES) {
    tables[t] = await db.select().from(TABLE_MAP[t]);
  }
  return { exportedAt: new Date().toISOString(), version: 2, tables };
}

/** Write a JSON snapshot to data/snapshots and return its path. */
export async function writeSnapshotFile(): Promise<string> {
  fs.mkdirSync(SNAPSHOT_DIR, { recursive: true });
  const dest = path.join(SNAPSHOT_DIR, `snapshot-${timestamp()}.json`);
  fs.writeFileSync(dest, JSON.stringify(await exportSnapshot(), null, 2), "utf8");
  rotateSnapshots();
  return dest;
}

/** Kept as the "backup" entry point for API/scripts: now a JSON snapshot. */
export async function backupDatabase(): Promise<string> {
  return writeSnapshotFile();
}

function rotateSnapshots(): void {
  try {
    const files = fs
      .readdirSync(SNAPSHOT_DIR)
      .filter((f) => f.startsWith("snapshot-") && f.endsWith(".json"))
      .map((f) => ({ f, t: fs.statSync(path.join(SNAPSHOT_DIR, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const stale of files.slice(KEEP_SNAPSHOTS)) {
      fs.rmSync(path.join(SNAPSHOT_DIR, stale.f), { force: true });
    }
  } catch {
    // non-fatal
  }
}

/** Revive ISO date strings for timestamp columns on import. */
function reviveRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    out[k] =
      typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(v)
        ? new Date(v)
        : v;
  }
  return out;
}

/**
 * Restore from a JSON snapshot: replaces all rows. A safety snapshot of the
 * current DB is written first.
 */
export async function importSnapshot(snapshot: Snapshot): Promise<void> {
  if (!snapshot?.tables) throw new Error("Invalid snapshot: missing tables");
  await writeSnapshotFile(); // safety net before overwrite

  await db.transaction(async (tx) => {
    for (const t of [...TABLES].reverse()) {
      await tx.delete(TABLE_MAP[t]);
    }
    for (const t of TABLES) {
      const rows = (snapshot.tables[t] ?? []) as Record<string, unknown>[];
      for (const row of rows) {
        if (!Object.keys(row).length) continue;
        await tx
          .insert(TABLE_MAP[t])
          .values(reviveRow(row) as never)
          .onConflictDoNothing();
      }
    }
  });
}
