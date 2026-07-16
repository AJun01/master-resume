import {
  boolean,
  index,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { integer } from "drizzle-orm/pg-core";

// Status constants live in a client-safe module (no drizzle) and are
// re-exported here for server-side convenience.
export {
  APPLICATION_STATUSES,
  TERMINAL_STATUSES,
  INTERVIEW_STATUSES,
} from "../applications/status-meta";
export type { ApplicationStatus } from "../applications/status-meta";

/** Timestamps are TIMESTAMPTZ; drizzle returns/accepts JS Date (same contract
 * the sqlite `timestamp_ms` columns had, so call sites are unchanged). */
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/**
 * Multi-tenant groundwork (roadmap P1). Until auth ships (P2), every row
 * belongs to the bootstrap local user — see src/lib/auth/current-user.ts.
 * user_id columns are nullable for migration compatibility; ensureSchema
 * backfills them to the local user on boot.
 */
export const users = pgTable("users", {
  id: text("id").primaryKey(),
  email: text("email").unique(),
  name: text("name"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/**
 * Per-user profile content (roadmap P1): the multi-tenant home for what the
 * git-ignored profile/ directory holds locally. The local bootstrap user may
 * keep using the directory (editor-friendly); DB rows are authoritative for
 * everyone else and for deployments. See src/lib/profile/store.ts.
 */
export const userProfiles = pgTable("user_profiles", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  /** Validated master.json content (schema-checked on every load). */
  master: jsonb("master"),
  /** Visual SOT reference (kept for the account page / sync tooling). */
  resumeHtml: text("resume_html"),
  styleCss: text("style_css"),
  /** Referral character profile (optional). */
  characterMd: text("character_md"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const applications = pgTable(
  "applications",
  {
    id: text("id").primaryKey(),
    userId: text("user_id"),
    company: text("company").notNull(),
    companyNormalized: text("company_normalized").notNull(),
    roleTitle: text("role_title").notNull(),
    roleNormalized: text("role_normalized").notNull(),
    jdText: text("jd_text").notNull(),
    jdUrl: text("jd_url"),
    jdPostedAt: ts("jd_posted_at"),
    status: text("status").notNull().default("tailored"),
    /** baseline (untailored control) vs tailored — for measuring lift. */
    variant: text("variant").notNull().default("tailored"),
    /** referral / direct / recruiter / linkedin_easy_apply */
    referralSource: text("referral_source").notNull().default("direct"),
    atsScore: integer("ats_score"),
    keywordCoverage: jsonb("keyword_coverage"),
    /** fraction of bullets reworded/excluded vs baseline (0..1). */
    changeRatio: real("change_ratio"),
    appliedAt: ts("applied_at"),
    ghostedAt: ts("ghosted_at"),
    notes: text("notes"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => ({
    // Uniqueness is PER USER in the multi-tenant era — two users can both
    // apply to the same company+role.
    companyRoleUnique: uniqueIndex("app_user_company_role_unique").on(
      t.userId,
      t.companyNormalized,
      t.roleNormalized,
    ),
    statusIdx: index("app_status_idx").on(t.status),
    userIdx: index("app_user_idx").on(t.userId),
  }),
);

export const jdAnalyses = pgTable("jd_analyses", {
  id: text("id").primaryKey(),
  applicationId: text("application_id")
    .notNull()
    .references(() => applications.id, { onDelete: "cascade" }),
  mustHaveKeywords: jsonb("must_have_keywords").notNull().$type<string[]>(),
  niceToHaveKeywords: jsonb("nice_to_have_keywords").notNull().$type<string[]>(),
  seniority: text("seniority").notNull(),
  roleArchetype: text("role_archetype").notNull(),
  titleSuggestion: text("title_suggestion"),
  companyOneLiner: text("company_one_liner"),
  rawAnalysis: jsonb("raw_analysis"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const resumeVersions = pgTable(
  "resume_versions",
  {
    id: text("id").primaryKey(),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    version: integer("version").notNull().default(1),
    dirPath: text("dir_path").notNull(),
    htmlPath: text("html_path").notNull(),
    pdfPath: text("pdf_path"),
    txtPath: text("txt_path"),
    /** Pass 2 structured output (selection + diffs + reasoning). */
    tailoredResult: jsonb("tailored_result"),
    /** Pass 3 QA report (scores, warnings, blockers). */
    qaReport: jsonb("qa_report"),
    atsScore: integer("ats_score"),
    changeRatio: real("change_ratio"),
    qaWarnings: jsonb("qa_warnings").$type<string[]>(),
    qaPassed: boolean("qa_passed").notNull().default(false),
    promptVersion: text("prompt_version"),
    /** hiring-agent-style rubric critic: clamped final score (-20..120). */
    criticScore: real("critic_score"),
    /** full critic evaluation (scores + evidence + areas_for_improvement). */
    criticReport: jsonb("critic_report"),
    /** combined ATS+rubric objective of the chosen attempt (0..1). */
    objective: real("objective"),
    /** two-channel revision suggestions (applied / tailorable / structural). */
    suggestions: jsonb("suggestions"),
    /** number of tailor passes run for this version (1 = no re-tailor). */
    attempts: integer("attempts"),
    /** the version the user confirmed to actually send. */
    isFinal: boolean("is_final").notNull().default(false),
    /** the queue job that produced this version — unique, so a pg-boss
     * redelivery upserts instead of duplicating (hardening §2). */
    jobId: text("job_id"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => ({
    appIdx: index("rv_app_idx").on(t.applicationId),
    jobUnique: uniqueIndex("rv_job_unique").on(t.jobId),
  }),
);

export const statusEvents = pgTable(
  "status_events",
  {
    id: text("id").primaryKey(),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    fromStatus: text("from_status"),
    toStatus: text("to_status").notNull(),
    /** manual / gmail / system */
    source: text("source").notNull().default("manual"),
    note: text("note"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => ({
    appIdx: index("se_app_idx").on(t.applicationId),
  }),
);

export const emailEvents = pgTable(
  "email_events",
  {
    id: text("id").primaryKey(),
    userId: text("user_id"),
    gmailMessageId: text("gmail_message_id").notNull().unique(),
    gmailThreadId: text("gmail_thread_id"),
    subject: text("subject"),
    sender: text("sender"),
    snippet: text("snippet"),
    parsedCompany: text("parsed_company"),
    parsedStatus: text("parsed_status"),
    confidence: real("confidence"),
    interviewDate: ts("interview_date"),
    rawParse: jsonb("raw_parse"),
    applicationId: text("application_id").references(() => applications.id, {
      onDelete: "set null",
    }),
    /** unmatched / matched / auto_applied / needs_review / ignored */
    matchState: text("match_state").notNull().default("unmatched"),
    receivedAt: ts("received_at"),
    processedAt: ts("processed_at").notNull().defaultNow(),
  },
  (t) => ({
    appIdx: index("ee_app_idx").on(t.applicationId),
    matchIdx: index("ee_match_idx").on(t.matchState),
  }),
);

/**
 * Invite codes gating new-user registration (auth Phase 2). A code admits
 * `usesLeft` sign-ups until it expires; redemption decrements atomically in
 * the Auth.js signIn callback. Minted via `npm run invite:create`.
 */
export const invites = pgTable("invites", {
  code: text("code").primaryKey(),
  issuedBy: text("issued_by"),
  usesLeft: integer("uses_left").notNull().default(1),
  expiresAt: ts("expires_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: text("value"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/**
 * LLM job queue state (roadmap P3). pg-boss owns scheduling/retry/backoff in
 * its own `pgboss` schema; this table is OUR authoritative, user-visible record
 * of each tailor job: the id doubles as the pg-boss job id and the SSE stream
 * key. The stream route tails this row (reconnect-safe), the worker writes
 * progress/result into it, and idempotency dedupe queries it. `input` is the
 * enqueue snapshot so a manual retry can reconstruct the run.
 */
export const tailorJobs = pgTable(
  "tailor_jobs",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    /** sha256(user · normalized JD · master version) — see queue/idempotency. */
    idempotencyKey: text("idempotency_key").notNull(),
    /** queued | active | completed | failed | dead | cancelled */
    status: text("status").notNull().default("queued"),
    /** TailorPipelineInput snapshot (jdText, company, role, referral, urls). */
    input: jsonb("input").notNull(),
    /** Latest TailorProgress step the worker emitted (drives the SSE stepper). */
    progress: jsonb("progress"),
    /** TailorJobResult on success (mirrors the old `done` SSE payload). */
    result: jsonb("result"),
    /** Last failure message (kept across retries; surfaced in the admin view). */
    error: text("error"),
    /** Whether the last error was classified retryable (transient) vs terminal. */
    retryable: boolean("retryable"),
    /** Worker increments on each attempt start (pg-boss retries re-invoke it). */
    attempts: integer("attempts").notNull().default(0),
    /** Cooperative cancel flag; the worker checks it between pipeline stages. */
    cancelRequested: boolean("cancel_requested").notNull().default(false),
    applicationId: text("application_id"),
    resumeVersionId: text("resume_version_id"),
    startedAt: ts("started_at"),
    finishedAt: ts("finished_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => ({
    idemIdx: index("tj_user_idem_idx").on(t.userId, t.idempotencyKey),
    userStatusIdx: index("tj_user_status_idx").on(t.userId, t.status),
    statusIdx: index("tj_status_idx").on(t.status),
  }),
);

/**
 * Dead-letter table (roadmap P3 item 3): jobs whose retryable failures were
 * exhausted are routed here by pg-boss's dead-letter queue and recorded for the
 * admin view. A manual retry re-enqueues from `input` and stamps `resolvedAt`.
 */
export const jobDeadLetter = pgTable(
  "job_dead_letter",
  {
    id: text("id").primaryKey(),
    /** The originating tailor_jobs.id. */
    jobId: text("job_id").notNull(),
    userId: text("user_id").notNull(),
    queue: text("queue").notNull(),
    input: jsonb("input").notNull(),
    error: text("error"),
    attempts: integer("attempts"),
    failedAt: ts("failed_at").notNull().defaultNow(),
    /** Set when an operator retried or dismissed the entry. */
    resolvedAt: ts("resolved_at"),
  },
  (t) => ({
    userIdx: index("dlq_user_idx").on(t.userId),
    jobIdx: index("dlq_job_idx").on(t.jobId),
  }),
);

export type Application = typeof applications.$inferSelect;
export type NewApplication = typeof applications.$inferInsert;
export type ResumeVersion = typeof resumeVersions.$inferSelect;
export type JdAnalysisRow = typeof jdAnalyses.$inferSelect;
export type StatusEvent = typeof statusEvents.$inferSelect;
export type EmailEvent = typeof emailEvents.$inferSelect;
/**
 * Per-call/per-run cost ledger (roadmap P3 item 5). One row per completed
 * tailor run aggregates that run's model token spend; per-user quotas sum this
 * over the current period. Kept append-only so it doubles as a billing source
 * of truth (roadmap P4). Never deleted with a job — usage is historical fact.
 */
export const usageLedger = pgTable(
  "usage_ledger",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    jobId: text("job_id"),
    applicationId: text("application_id"),
    resumeVersionId: text("resume_version_id"),
    model: text("model"),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    costUsd: real("cost_usd").notNull().default(0),
    /** tailor passes run for this ledger row (1 = no re-tailor). */
    attempts: integer("attempts"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => ({
    userPeriodIdx: index("ul_user_created_idx").on(t.userId, t.createdAt),
    /** one ledger row per job — a redelivered completion can't double-count
     * usage (hardening §2). NULL job_id (legacy/manual) rows never conflict. */
    jobUnique: uniqueIndex("ul_job_unique").on(t.jobId),
  }),
);

/**
 * Prepaid credit ledger (roadmap P4, credit model). Append-only, signed:
 * `signup_grant`/`purchase`/`adjustment` add credits, `debit` spends them
 * (one per completed run). Settled balance = SUM(credits). Idempotency:
 * a `debit` is unique per jobId (a retry can't double-charge) and a `purchase`
 * is unique per Stripe session id (a re-delivered webhook can't double-grant).
 */
export const creditLedger = pgTable(
  "credit_ledger",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    /** signup_grant | purchase | debit | adjustment */
    kind: text("kind").notNull(),
    /** signed credit delta (+grant/purchase, -debit). */
    credits: integer("credits").notNull(),
    /** for debit rows — the run that spent the credits (unique). */
    jobId: text("job_id"),
    /** for purchase rows — the Stripe Checkout session (unique). */
    stripeSessionId: text("stripe_session_id"),
    note: text("note"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => ({
    userIdx: index("cl_user_idx").on(t.userId),
    jobUnique: uniqueIndex("cl_job_debit_unique").on(t.jobId),
    sessionUnique: uniqueIndex("cl_session_unique").on(t.stripeSessionId),
  }),
);

/**
 * Active credit reservations (roadmap P4). A hold is placed at enqueue and
 * either settled into a `debit` on completion or released on failure/cancel.
 * Available balance = settled ledger − active holds. Keyed by jobId so the
 * whole reserve→settle/release cycle is idempotent across pg-boss retries.
 */
export const creditHolds = pgTable(
  "credit_holds",
  {
    jobId: text("job_id").primaryKey(),
    userId: text("user_id").notNull(),
    credits: integer("credits").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => ({ userIdx: index("ch_user_idx").on(t.userId) }),
);

/**
 * Job-leads module (docs/job-feed-research.md §5.3). Daily button-triggered
 * batch: fetch from ATS/aggregator sources → dedupe → score → pick top-N.
 */

/** Registry of ATS boards we pull directly (token discovered per company). */
export const leadSources = pgTable(
  "lead_sources",
  {
    id: text("id").primaryKey(),
    company: text("company").notNull(),
    /** greenhouse | lever | ashby */
    atsType: text("ats_type").notNull(),
    token: text("token").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    lastOkAt: ts("last_ok_at"),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => ({
    atsTokenUnique: uniqueIndex("ls_ats_token_unique").on(t.atsType, t.token),
  }),
);

/** Global dedupe memory: EVERY posting ever seen (not just picked ones) —
 * yesterday's #21-50 must not resurface as "new" today. */
export const jobLeads = pgTable(
  "job_leads",
  {
    id: text("id").primaryKey(),
    /** ats_greenhouse | ats_lever | ats_ashby | jsearch | adzuna */
    sourceKind: text("source_kind").notNull(),
    sourceId: text("source_id"),
    externalId: text("external_id").notNull(),
    company: text("company").notNull(),
    title: text("title").notNull(),
    locations: jsonb("locations").$type<string[]>(),
    remote: boolean("remote"),
    url: text("url").notNull(),
    jdText: text("jd_text"),
    /** aggregator snippets are truncated → one-click tailor only when true. */
    jdComplete: boolean("jd_complete").notNull().default(false),
    /** upstream's claim (updated_at / createdAt / posted) — reference only;
     * "new" is decided by OUR first_seen_at (see research doc §5.1). */
    postedAtClaim: ts("posted_at_claim"),
    firstSeenAt: ts("first_seen_at").notNull().defaultNow(),
    lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
    closedAt: ts("closed_at"),
    /** normalize(company+title+firstLocation) — cross-source merge key. */
    canonicalHash: text("canonical_hash").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => ({
    srcExtUnique: uniqueIndex("jl_source_external_unique").on(
      t.sourceKind,
      t.externalId,
    ),
    canonicalIdx: index("jl_canonical_idx").on(t.canonicalHash),
    firstSeenIdx: index("jl_first_seen_idx").on(t.firstSeenAt),
  }),
);

/** Per-user scoring + pick state (leads are global, fit is personal). */
export const leadScores = pgTable(
  "lead_scores",
  {
    leadId: text("lead_id").notNull(),
    userId: text("user_id").notNull(),
    lexicalScore: real("lexical_score").notNull().default(0),
    llmScore: real("llm_score"),
    reasons: jsonb("reasons").$type<string[]>(),
    /** new | viewed | dismissed | tailored */
    status: text("status").notNull().default("new"),
    applicationId: text("application_id"),
    /** YYYY-MM-DD of the batch that scored this lead. */
    batchDate: text("batch_date").notNull(),
    /** 1..N when picked into the day's shortlist; null = scored but not picked. */
    rank: integer("rank"),
    scoredAt: ts("scored_at").notNull().defaultNow(),
  },
  (t) => ({
    pk: uniqueIndex("lsc_lead_user_unique").on(t.leadId, t.userId),
    userBatchIdx: index("lsc_user_batch_idx").on(t.userId, t.batchDate),
  }),
);

/** One row per user per day: refresh-job state the UI polls. */
export const leadBatches = pgTable(
  "lead_batches",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    batchDate: text("batch_date").notNull(),
    /** queued | active | completed | failed */
    status: text("status").notNull().default("queued"),
    progress: text("progress"),
    error: text("error"),
    leadsFound: integer("leads_found"),
    leadsPicked: integer("leads_picked"),
    createdAt: ts("created_at").notNull().defaultNow(),
    finishedAt: ts("finished_at"),
  },
  (t) => ({
    userDateUnique: uniqueIndex("lb_user_date_unique").on(t.userId, t.batchDate),
  }),
);

export type LeadSource = typeof leadSources.$inferSelect;
export type JobLead = typeof jobLeads.$inferSelect;
export type LeadScore = typeof leadScores.$inferSelect;
export type LeadBatch = typeof leadBatches.$inferSelect;

export type User = typeof users.$inferSelect;
export type UsageLedgerRow = typeof usageLedger.$inferSelect;
export type CreditLedgerRow = typeof creditLedger.$inferSelect;
export type CreditHoldRow = typeof creditHolds.$inferSelect;
export type TailorJob = typeof tailorJobs.$inferSelect;
export type NewTailorJob = typeof tailorJobs.$inferInsert;
export type JobDeadLetterRow = typeof jobDeadLetter.$inferSelect;
