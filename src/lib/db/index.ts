import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "./schema";
import {
  appPoolMax,
  pgConnectionString,
  poolConnectTimeoutMs,
  poolIdleTimeoutMs,
  poolSsl,
  shouldRunMigrations,
} from "./conn";

/**
 * Postgres (Neon) connection shared across the app. Schema is applied
 * idempotently via ensureSchema() on first use, so there is no separate
 * migration step for development (drizzle-kit remains available for
 * generated migrations once deployments exist).
 *
 * Ported from better-sqlite3 (roadmap P1): WAL pragmas, checkpointing, and
 * binary backups are gone — Neon owns durability (PITR); JSON snapshots in
 * backup.ts remain as the portable export path.
 */

type DrizzleDb = ReturnType<typeof drizzle<typeof schema>>;

let _db: DrizzleDb | null = null;
let _pool: Pool | null = null;
let _ready: Promise<void> | null = null;

function initDb(): DrizzleDb {
  if (_db) return _db;
  _pool = new Pool({
    connectionString: pgConnectionString(),
    // Pre-beta hardening §1: LOW per-instance pool (web default 3, worker 5 —
    // see conn.ts). Serverless multiplies instances, so point the web tier's
    // DATABASE_URL at Neon's pooled (-pooler) endpoint in deployments.
    max: appPoolMax(),
    idleTimeoutMillis: poolIdleTimeoutMs(),
    connectionTimeoutMillis: poolConnectTimeoutMs(),
    ssl: poolSsl(),
  });
  // Idempotent schema creation once per process — unless this tier opted out
  // (`DB_AUTO_MIGRATE=0` on serverless web: the worker/deploy step owns DDL,
  // so cold starts never race migrations). Solo dev default: unchanged.
  const pool = _pool;
  _ready = shouldRunMigrations()
    ? ensureSchema(pool).catch((e) => {
        console.error("[db] ensureSchema failed:", e);
        throw e;
      })
    : Promise.resolve();
  // Gate every query behind schema readiness so a cold boot's first query
  // can never race table creation (sqlite's synchronous boot made this free;
  // Postgres needs the explicit latch).
  //
  // MUST be a Proxy over the real Pool instance — drizzle's node-postgres
  // driver decides how to run `db.transaction` with `client instanceof Pool`:
  // instanceof → it checks out ONE dedicated client for BEGIN…COMMIT (and
  // releases it in finally); otherwise it pushes each statement through
  // `.query()`, where a pool can land BEGIN, the statements, and COMMIT on
  // DIFFERENT connections — statements silently escape (or never commit) the
  // transaction. A plain object literal cast to Pool failed exactly that way
  // (caught by the credits `--db` walk: an uncommitted hold insert surfaced
  // after its release). A Proxy keeps the Pool prototype chain, so
  // `instanceof` passes and transactions are real.
  const gated = new Proxy(pool, {
    get(target, prop) {
      if (prop === "query") {
        return async (...args: unknown[]) => {
          await _ready;
          return (target.query as (...a: unknown[]) => unknown)(...args);
        };
      }
      if (prop === "connect") {
        return async () => {
          await _ready;
          return target.connect();
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  _db = drizzle(gated, { schema });
  return _db;
}

/** Await schema readiness (first boot creates tables before first query). */
export async function ready(): Promise<void> {
  initDb();
  await _ready;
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

/** Raw pool for scripts (data migration, snapshots). Opens if needed. */
export function getPool(): Pool {
  initDb();
  return _pool!;
}

/**
 * Create tables/indexes if they don't exist. Kept in sync with schema.ts.
 * IF NOT EXISTS keeps this safe on every boot; ALTERs are additive.
 */
async function ensureSchema(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE,
      name TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS applications (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      company TEXT NOT NULL,
      company_normalized TEXT NOT NULL,
      role_title TEXT NOT NULL,
      role_normalized TEXT NOT NULL,
      jd_text TEXT NOT NULL,
      jd_url TEXT,
      jd_posted_at TIMESTAMPTZ,
      status TEXT NOT NULL DEFAULT 'tailored',
      variant TEXT NOT NULL DEFAULT 'tailored',
      referral_source TEXT NOT NULL DEFAULT 'direct',
      ats_score INTEGER,
      keyword_coverage JSONB,
      change_ratio REAL,
      applied_at TIMESTAMPTZ,
      ghosted_at TIMESTAMPTZ,
      notes TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    DROP INDEX IF EXISTS app_company_role_unique;
    CREATE UNIQUE INDEX IF NOT EXISTS app_user_company_role_unique
      ON applications (user_id, company_normalized, role_normalized);
    CREATE INDEX IF NOT EXISTS app_status_idx ON applications (status);
    CREATE INDEX IF NOT EXISTS app_user_idx ON applications (user_id);

    CREATE TABLE IF NOT EXISTS jd_analyses (
      id TEXT PRIMARY KEY,
      application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
      must_have_keywords JSONB NOT NULL,
      nice_to_have_keywords JSONB NOT NULL,
      seniority TEXT NOT NULL,
      role_archetype TEXT NOT NULL,
      title_suggestion TEXT,
      company_one_liner TEXT,
      raw_analysis JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS resume_versions (
      id TEXT PRIMARY KEY,
      application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
      version INTEGER NOT NULL DEFAULT 1,
      dir_path TEXT NOT NULL,
      html_path TEXT NOT NULL,
      pdf_path TEXT,
      txt_path TEXT,
      tailored_result JSONB,
      qa_report JSONB,
      ats_score INTEGER,
      change_ratio REAL,
      qa_warnings JSONB,
      qa_passed BOOLEAN NOT NULL DEFAULT false,
      prompt_version TEXT,
      critic_score REAL,
      critic_report JSONB,
      objective REAL,
      suggestions JSONB,
      attempts INTEGER,
      is_final BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS rv_app_idx ON resume_versions (application_id);
    -- Hardening §2: one resume version per queue job (redelivery upserts).
    ALTER TABLE resume_versions ADD COLUMN IF NOT EXISTS job_id TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS rv_job_unique ON resume_versions (job_id);

    CREATE TABLE IF NOT EXISTS status_events (
      id TEXT PRIMARY KEY,
      application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
      from_status TEXT,
      to_status TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'manual',
      note TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS se_app_idx ON status_events (application_id);

    CREATE TABLE IF NOT EXISTS email_events (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      gmail_message_id TEXT NOT NULL UNIQUE,
      gmail_thread_id TEXT,
      subject TEXT,
      sender TEXT,
      snippet TEXT,
      parsed_company TEXT,
      parsed_status TEXT,
      confidence REAL,
      interview_date TIMESTAMPTZ,
      raw_parse JSONB,
      application_id TEXT REFERENCES applications(id) ON DELETE SET NULL,
      match_state TEXT NOT NULL DEFAULT 'unmatched',
      received_at TIMESTAMPTZ,
      processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS ee_app_idx ON email_events (application_id);
    CREATE INDEX IF NOT EXISTS ee_match_idx ON email_events (match_state);

    CREATE TABLE IF NOT EXISTS invites (
      code TEXT PRIMARY KEY,
      issued_by TEXT,
      uses_left INTEGER NOT NULL DEFAULT 1,
      expires_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS user_profiles (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      master JSONB,
      resume_html TEXT,
      style_css TEXT,
      character_md TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS tailor_jobs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued',
      input JSONB NOT NULL,
      progress JSONB,
      result JSONB,
      error TEXT,
      retryable BOOLEAN,
      attempts INTEGER NOT NULL DEFAULT 0,
      cancel_requested BOOLEAN NOT NULL DEFAULT false,
      application_id TEXT,
      resume_version_id TEXT,
      started_at TIMESTAMPTZ,
      finished_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS tj_user_idem_idx ON tailor_jobs (user_id, idempotency_key);
    CREATE INDEX IF NOT EXISTS tj_user_status_idx ON tailor_jobs (user_id, status);
    CREATE INDEX IF NOT EXISTS tj_status_idx ON tailor_jobs (status);

    CREATE TABLE IF NOT EXISTS job_dead_letter (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      queue TEXT NOT NULL,
      input JSONB NOT NULL,
      error TEXT,
      attempts INTEGER,
      failed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      resolved_at TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS dlq_user_idx ON job_dead_letter (user_id);
    CREATE INDEX IF NOT EXISTS dlq_job_idx ON job_dead_letter (job_id);

    CREATE TABLE IF NOT EXISTS usage_ledger (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      job_id TEXT,
      application_id TEXT,
      resume_version_id TEXT,
      model TEXT,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      cost_usd REAL NOT NULL DEFAULT 0,
      attempts INTEGER,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS ul_user_created_idx ON usage_ledger (user_id, created_at);
    -- Hardening §2: one usage row per job. Dedupe first (a pre-fix pg-boss
    -- double-completion could have double-counted) so the index can't fail.
    DELETE FROM usage_ledger a USING usage_ledger b
      WHERE a.job_id = b.job_id AND a.job_id IS NOT NULL AND a.ctid > b.ctid;
    CREATE UNIQUE INDEX IF NOT EXISTS ul_job_unique ON usage_ledger (job_id);

    CREATE TABLE IF NOT EXISTS credit_ledger (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      credits INTEGER NOT NULL,
      job_id TEXT,
      stripe_session_id TEXT,
      note TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS cl_user_idx ON credit_ledger (user_id);
    -- NULLs are distinct in Postgres unique indexes, so grants/purchases (NULL
    -- job_id) and debits/grants (NULL session) coexist; only a real id is unique.
    CREATE UNIQUE INDEX IF NOT EXISTS cl_job_debit_unique ON credit_ledger (job_id);
    CREATE UNIQUE INDEX IF NOT EXISTS cl_session_unique ON credit_ledger (stripe_session_id);

    CREATE TABLE IF NOT EXISTS credit_holds (
      job_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      credits INTEGER NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS ch_user_idx ON credit_holds (user_id);

    CREATE TABLE IF NOT EXISTS lead_sources (
      id TEXT PRIMARY KEY,
      company TEXT NOT NULL,
      ats_type TEXT NOT NULL,
      token TEXT NOT NULL,
      enabled BOOLEAN NOT NULL DEFAULT true,
      last_ok_at TIMESTAMPTZ,
      consecutive_failures INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ls_ats_token_unique ON lead_sources (ats_type, token);

    CREATE TABLE IF NOT EXISTS job_leads (
      id TEXT PRIMARY KEY,
      source_kind TEXT NOT NULL,
      source_id TEXT,
      external_id TEXT NOT NULL,
      company TEXT NOT NULL,
      title TEXT NOT NULL,
      locations JSONB,
      remote BOOLEAN,
      url TEXT NOT NULL,
      jd_text TEXT,
      jd_complete BOOLEAN NOT NULL DEFAULT false,
      posted_at_claim TIMESTAMPTZ,
      first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      closed_at TIMESTAMPTZ,
      canonical_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS jl_source_external_unique ON job_leads (source_kind, external_id);
    CREATE INDEX IF NOT EXISTS jl_canonical_idx ON job_leads (canonical_hash);
    CREATE INDEX IF NOT EXISTS jl_first_seen_idx ON job_leads (first_seen_at);

    CREATE TABLE IF NOT EXISTS lead_scores (
      lead_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      lexical_score REAL NOT NULL DEFAULT 0,
      llm_score REAL,
      reasons JSONB,
      status TEXT NOT NULL DEFAULT 'new',
      application_id TEXT,
      batch_date TEXT NOT NULL,
      rank INTEGER,
      scored_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS lsc_lead_user_unique ON lead_scores (lead_id, user_id);
    CREATE INDEX IF NOT EXISTS lsc_user_batch_idx ON lead_scores (user_id, batch_date);

    CREATE TABLE IF NOT EXISTS lead_batches (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      batch_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued',
      progress TEXT,
      error TEXT,
      leads_found INTEGER,
      leads_picked INTEGER,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      finished_at TIMESTAMPTZ
    );
    CREATE UNIQUE INDEX IF NOT EXISTS lb_user_date_unique ON lead_batches (user_id, batch_date);

    INSERT INTO users (id, name) VALUES ('user_local', 'Local User')
      ON CONFLICT (id) DO NOTHING;
    UPDATE applications SET user_id = 'user_local' WHERE user_id IS NULL;
    UPDATE email_events SET user_id = 'user_local' WHERE user_id IS NULL;
  `);
}
