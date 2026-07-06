import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import * as schema from "./schema";

/**
 * Single SQLite connection shared across the app. The file lives in ./data,
 * created on first use. Schema is applied idempotently via ensureSchema() so
 * there is no separate migration step for this single-user tool.
 */

function resolveDbPath(): string {
  const url = process.env.DATABASE_URL ?? "file:./data/app.db";
  const rel = url.replace(/^file:/, "");
  return path.isAbsolute(rel) ? rel : path.join(process.cwd(), rel);
}

type DrizzleDb = ReturnType<typeof drizzle<typeof schema>>;

let _db: DrizzleDb | null = null;
let _sqlite: Database.Database | null = null;

export const DB_PATH = resolveDbPath();

/**
 * Lazily open the SQLite connection on first query. Deferring the open keeps
 * the DB from being touched at module-import time (which breaks Next.js build
 * page-data collection with SQLITE_BUSY when many route modules import it).
 *
 * Durability config (local single-user tool — correctness over throughput):
 *  - WAL journal for crash-safety
 *  - synchronous = FULL so a committed write is fsync'd to disk (survives
 *    power loss, not just app crashes)
 *  - wal_autocheckpoint keeps the -wal file from growing unbounded and folds
 *    data back into app.db regularly
 *  - on process exit we run a TRUNCATE checkpoint so app.db is self-contained
 */
function initDb(): DrizzleDb {
  if (_db) return _db;
  const dbPath = DB_PATH;
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  const sqlite = new Database(dbPath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("synchronous = FULL");
  sqlite.pragma("busy_timeout = 5000");
  sqlite.pragma("wal_autocheckpoint = 64");
  sqlite.pragma("foreign_keys = ON");
  ensureSchema(sqlite);

  _sqlite = sqlite;
  registerExitHook();

  _db = drizzle(sqlite, { schema });

  // Best-effort auto-backup of the previous session's data, once per process.
  // Dynamic import avoids a static cycle and keeps better-sqlite3 out of any
  // non-node bundle (it only loads here, in the Node server runtime).
  void import("./backup")
    .then((m) => m.autoBackupOnBoot())
    .catch(() => {});

  return _db;
}

/** Fold the WAL back into app.db so the main file is complete & self-contained. */
export function checkpoint(): void {
  if (!_sqlite) return;
  try {
    _sqlite.pragma("wal_checkpoint(TRUNCATE)");
  } catch {
    // best-effort; safe to ignore
  }
}

/** Raw better-sqlite3 handle (for the online backup API). Opens if needed. */
export function getSqlite(): Database.Database {
  initDb();
  return _sqlite!;
}

function registerExitHook() {
  // Guard on globalThis (not a module-level var) so it registers ONCE per
  // process: Next dev's HMR re-evaluates this module and per-route bundles
  // instantiate it separately, which would otherwise re-add exit/SIGINT/SIGTERM
  // listeners on every reload (the "MaxListenersExceededWarning: 11 exit
  // listeners" leak). globalThis persists across both.
  const g = globalThis as typeof globalThis & { __dbExitHook?: boolean };
  if (g.__dbExitHook) return;
  g.__dbExitHook = true;
  const flush = () => checkpoint();
  process.once("exit", flush);
  process.once("SIGINT", () => {
    flush();
    process.exit(0);
  });
  process.once("SIGTERM", () => {
    flush();
    process.exit(0);
  });
}

/** Proxy that initializes the connection on first property access. */
export const db = new Proxy({} as DrizzleDb, {
  get(_target, prop, receiver) {
    const real = initDb();
    const value = Reflect.get(real as object, prop, receiver);
    return typeof value === "function" ? value.bind(real) : value;
  },
});

export { schema };

/**
 * Create tables/indexes if they don't exist. Kept in sync with schema.ts.
 * Using IF NOT EXISTS keeps this safe to run on every boot.
 */
function ensureSchema(conn: Database.Database) {
  conn.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE,
      name TEXT,
      created_at INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000)
    );

    CREATE TABLE IF NOT EXISTS applications (
      id TEXT PRIMARY KEY,
      company TEXT NOT NULL,
      company_normalized TEXT NOT NULL,
      role_title TEXT NOT NULL,
      role_normalized TEXT NOT NULL,
      jd_text TEXT NOT NULL,
      jd_url TEXT,
      jd_posted_at INTEGER,
      status TEXT NOT NULL DEFAULT 'tailored',
      variant TEXT NOT NULL DEFAULT 'tailored',
      referral_source TEXT NOT NULL DEFAULT 'direct',
      ats_score INTEGER,
      keyword_coverage TEXT,
      change_ratio REAL,
      applied_at INTEGER,
      ghosted_at INTEGER,
      notes TEXT,
      created_at INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000),
      updated_at INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS app_company_role_unique
      ON applications (company_normalized, role_normalized);
    CREATE INDEX IF NOT EXISTS app_status_idx ON applications (status);

    CREATE TABLE IF NOT EXISTS jd_analyses (
      id TEXT PRIMARY KEY,
      application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
      must_have_keywords TEXT NOT NULL,
      nice_to_have_keywords TEXT NOT NULL,
      seniority TEXT NOT NULL,
      role_archetype TEXT NOT NULL,
      title_suggestion TEXT,
      company_one_liner TEXT,
      raw_analysis TEXT,
      created_at INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000)
    );

    CREATE TABLE IF NOT EXISTS resume_versions (
      id TEXT PRIMARY KEY,
      application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
      version INTEGER NOT NULL DEFAULT 1,
      dir_path TEXT NOT NULL,
      html_path TEXT NOT NULL,
      pdf_path TEXT,
      txt_path TEXT,
      tailored_result TEXT,
      qa_report TEXT,
      ats_score INTEGER,
      change_ratio REAL,
      qa_warnings TEXT,
      qa_passed INTEGER NOT NULL DEFAULT 0,
      prompt_version TEXT,
      is_final INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000)
    );
    CREATE INDEX IF NOT EXISTS rv_app_idx ON resume_versions (application_id);

    CREATE TABLE IF NOT EXISTS status_events (
      id TEXT PRIMARY KEY,
      application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
      from_status TEXT,
      to_status TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'manual',
      note TEXT,
      created_at INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000)
    );
    CREATE INDEX IF NOT EXISTS se_app_idx ON status_events (application_id);

    CREATE TABLE IF NOT EXISTS email_events (
      id TEXT PRIMARY KEY,
      gmail_message_id TEXT NOT NULL UNIQUE,
      gmail_thread_id TEXT,
      subject TEXT,
      sender TEXT,
      snippet TEXT,
      parsed_company TEXT,
      parsed_status TEXT,
      confidence REAL,
      interview_date INTEGER,
      raw_parse TEXT,
      application_id TEXT REFERENCES applications(id) ON DELETE SET NULL,
      match_state TEXT NOT NULL DEFAULT 'unmatched',
      received_at INTEGER,
      processed_at INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000)
    );
    CREATE INDEX IF NOT EXISTS ee_app_idx ON email_events (application_id);
    CREATE INDEX IF NOT EXISTS ee_match_idx ON email_events (match_state);

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT,
      updated_at INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000)
    );
  `);

  // Additive columns introduced after the initial schema. CREATE TABLE IF NOT
  // EXISTS won't alter an existing table, so add any missing columns here.
  // ADD COLUMN with no default is safe on existing rows (NULL-filled).
  addColumnIfMissing(conn, "resume_versions", "critic_score", "REAL");
  addColumnIfMissing(conn, "resume_versions", "critic_report", "TEXT");
  addColumnIfMissing(conn, "resume_versions", "objective", "REAL");
  addColumnIfMissing(conn, "resume_versions", "suggestions", "TEXT");
  addColumnIfMissing(conn, "resume_versions", "attempts", "INTEGER");

  // Multi-tenant groundwork (roadmap P1): top-level tables gain an owner.
  // Nullable for migration compatibility; existing rows are backfilled to the
  // bootstrap local user so scoping can be enforced uniformly later.
  addColumnIfMissing(conn, "applications", "user_id", "TEXT");
  addColumnIfMissing(conn, "email_events", "user_id", "TEXT");
  conn.exec(`
    INSERT OR IGNORE INTO users (id, name) VALUES ('user_local', 'Local User');
    UPDATE applications SET user_id = 'user_local' WHERE user_id IS NULL;
    UPDATE email_events SET user_id = 'user_local' WHERE user_id IS NULL;
  `);
}

/** Add a column to a table only if it doesn't already exist (idempotent). */
function addColumnIfMissing(
  conn: Database.Database,
  table: string,
  column: string,
  ddl: string,
) {
  const cols = conn
    .prepare(`PRAGMA table_info(${table})`)
    .all() as Array<{ name: string }>;
  if (cols.some((c) => c.name === column)) return;
  conn.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl};`);
}
