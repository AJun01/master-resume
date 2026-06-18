import fs from "node:fs";
import path from "node:path";
import { getSqlite, checkpoint, DB_PATH } from "./index";

export const BACKUP_DIR = path.join(process.cwd(), "data", "backups");
const KEEP_BACKUPS = 20;
const AUTO_BACKUP_MIN_INTERVAL_MS = 30 * 60 * 1000; // 30 min

/** Tables included in JSON snapshots (order matters for FK-safe restore). */
const TABLES = [
  "applications",
  "jd_analyses",
  "resume_versions",
  "status_events",
  "email_events",
  "settings",
] as const;

function timestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

/**
 * Binary backup using SQLite's online backup API. This safely captures the
 * full database INCLUDING any data still in the WAL — unlike a naive file copy
 * of app.db, which can miss un-checkpointed writes.
 */
export async function backupDatabase(): Promise<string> {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  checkpoint(); // fold WAL into main db first
  const dest = path.join(BACKUP_DIR, `app-${timestamp()}.db`);
  await getSqlite().backup(dest);
  rotateBackups();
  return dest;
}

function rotateBackups(): void {
  try {
    const files = fs
      .readdirSync(BACKUP_DIR)
      .filter((f) => f.startsWith("app-") && f.endsWith(".db"))
      .map((f) => ({ f, t: fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const stale of files.slice(KEEP_BACKUPS)) {
      fs.rmSync(path.join(BACKUP_DIR, stale.f), { force: true });
    }
  } catch {
    // non-fatal
  }
}

/** Most recent backup file mtime, or 0 if none. */
function latestBackupMtime(): number {
  try {
    const files = fs
      .readdirSync(BACKUP_DIR)
      .filter((f) => f.startsWith("app-") && f.endsWith(".db"))
      .map((f) => fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs);
    return files.length ? Math.max(...files) : 0;
  } catch {
    return 0;
  }
}

/**
 * Auto-backup invoked on server boot. Skips if the DB is empty or a backup was
 * already made recently. Never throws (best-effort safety net).
 */
export async function autoBackupOnBoot(): Promise<void> {
  try {
    const sqlite = getSqlite();
    const row = sqlite
      .prepare("SELECT COUNT(*) AS n FROM applications")
      .get() as { n: number };
    if (!row || row.n === 0) return;
    if (Date.now() - latestBackupMtime() < AUTO_BACKUP_MIN_INTERVAL_MS) return;
    await backupDatabase();
  } catch {
    // best-effort
  }
}

export interface Snapshot {
  exportedAt: string;
  version: 1;
  tables: Record<string, unknown[]>;
}

/** Human-readable, git-friendly JSON dump of all tables. */
export function exportSnapshot(): Snapshot {
  const sqlite = getSqlite();
  const tables: Record<string, unknown[]> = {};
  for (const t of TABLES) {
    tables[t] = sqlite.prepare(`SELECT * FROM ${t}`).all();
  }
  return { exportedAt: new Date().toISOString(), version: 1, tables };
}

/** Write a JSON snapshot to data/snapshots and return its path. */
export function writeSnapshotFile(): string {
  const dir = path.join(process.cwd(), "data", "snapshots");
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, `snapshot-${timestamp()}.json`);
  fs.writeFileSync(dest, JSON.stringify(exportSnapshot(), null, 2), "utf8");
  return dest;
}

/**
 * Restore from a JSON snapshot. Replaces all rows in a single transaction.
 * A safety backup of the current DB is taken first.
 */
export async function importSnapshot(snapshot: Snapshot): Promise<void> {
  if (!snapshot?.tables) throw new Error("Invalid snapshot: missing tables");
  await backupDatabase(); // safety net before overwrite
  const sqlite = getSqlite();

  const tx = sqlite.transaction(() => {
    sqlite.pragma("foreign_keys = OFF");
    // Delete children first, then parents.
    for (const t of [...TABLES].reverse()) {
      sqlite.prepare(`DELETE FROM ${t}`).run();
    }
    for (const t of TABLES) {
      const rows = (snapshot.tables[t] ?? []) as Record<string, unknown>[];
      for (const row of rows) {
        const cols = Object.keys(row);
        if (!cols.length) continue;
        const placeholders = cols.map(() => "?").join(", ");
        const stmt = sqlite.prepare(
          `INSERT INTO ${t} (${cols.join(", ")}) VALUES (${placeholders})`,
        );
        stmt.run(...cols.map((c) => row[c] as never));
      }
    }
    sqlite.pragma("foreign_keys = ON");
  });

  tx();
  checkpoint();
}

/**
 * Restore by overwriting the live DB file from a .db backup. Pure filesystem
 * op — run this with the dev/prod server STOPPED so no connection holds the
 * file open. Stale WAL/SHM are removed so the restored file is authoritative.
 */
export function restoreFromDbFile(srcPath: string): void {
  if (!fs.existsSync(srcPath)) {
    throw new Error(`Backup file not found: ${srcPath}`);
  }
  fs.copyFileSync(srcPath, DB_PATH);
  for (const ext of ["-wal", "-shm"]) {
    const p = DB_PATH + ext;
    if (fs.existsSync(p)) fs.rmSync(p, { force: true });
  }
}
