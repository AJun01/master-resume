/**
 * One-time data migration: sqlite (data/app.db) → Postgres (DATABASE_URL).
 *
 * Reads the legacy sqlite file directly and inserts row-by-row with
 * ON CONFLICT DO NOTHING, so it is idempotent and safe to re-run. The sqlite
 * file is never modified — it remains your rollback.
 *
 * Usage: set DATABASE_URL=postgres://… in .env, then `npm run db:migrate-data`.
 */
import "./env.mts";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { getPool, ready } from "../src/lib/db";

const SQLITE_PATH = path.join(process.cwd(), "data", "app.db");

/** ms-integer timestamp columns per table (converted to ISO for timestamptz). */
const TS_COLS = new Set([
  "created_at", "updated_at", "jd_posted_at", "applied_at", "ghosted_at",
  "interview_date", "received_at", "processed_at",
]);
const BOOL_COLS = new Set(["qa_passed", "is_final"]);

const TABLES = [
  "users",
  "applications",
  "jd_analyses",
  "resume_versions",
  "status_events",
  "email_events",
  "settings",
];

function convert(col: string, v: unknown): unknown {
  if (v == null) return null;
  if (TS_COLS.has(col) && typeof v === "number") return new Date(v).toISOString();
  if (BOOL_COLS.has(col)) return Boolean(v);
  return v; // strings (incl. JSON text — PG coerces unknown params to jsonb)
}

if (!fs.existsSync(SQLITE_PATH)) {
  console.error(`No sqlite database at ${SQLITE_PATH} — nothing to migrate.`);
  process.exit(1);
}

await ready(); // creates the PG schema if missing
const pool = getPool();
const sqlite = new Database(SQLITE_PATH, { readonly: true });

let grandTotal = 0;
for (const table of TABLES) {
  const exists = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?")
    .get(table);
  if (!exists) {
    console.log(`${table}: not present in sqlite, skipped`);
    continue;
  }
  const rows = sqlite.prepare(`SELECT * FROM ${table}`).all() as Record<
    string,
    unknown
  >[];
  let inserted = 0;
  for (const row of rows) {
    const cols = Object.keys(row);
    const vals = cols.map((c) => convert(c, row[c]));
    const placeholders = cols.map((_, i) => `$${i + 1}`).join(", ");
    const res = await pool.query(
      `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${placeholders})
       ON CONFLICT DO NOTHING`,
      vals,
    );
    inserted += res.rowCount ?? 0;
  }
  grandTotal += inserted;
  console.log(`${table}: ${inserted}/${rows.length} rows migrated`);
}

// Verify counts side by side.
console.log("\nverification (sqlite → postgres):");
let mismatch = false;
for (const table of TABLES) {
  const s = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?")
    .get(table)
    ? (sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n
    : 0;
  const p = Number((await pool.query(`SELECT COUNT(*) AS n FROM ${table}`)).rows[0].n);
  const ok = p >= s ? "✓" : "✗";
  if (p < s) mismatch = true;
  console.log(`  ${table}: ${s} → ${p} ${ok}`);
}
sqlite.close();
await pool.end();

console.log(
  mismatch
    ? "\nMIGRATION INCOMPLETE — some tables have fewer rows in Postgres."
    : `\nDone. ${grandTotal} rows inserted. The sqlite file was left untouched as rollback.`,
);
process.exit(mismatch ? 1 : 0);
