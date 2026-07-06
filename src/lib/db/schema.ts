import { sql } from "drizzle-orm";
import {
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

// Status constants live in a client-safe module (no drizzle) and are
// re-exported here for server-side convenience.
export {
  APPLICATION_STATUSES,
  TERMINAL_STATUSES,
  INTERVIEW_STATUSES,
} from "../applications/status-meta";
export type { ApplicationStatus } from "../applications/status-meta";

const now = sql`(strftime('%s','now') * 1000)`;

/**
 * Multi-tenant groundwork (roadmap P1). Until auth ships (P2), every row
 * belongs to the bootstrap local user — see src/lib/auth/current-user.ts.
 * user_id columns are nullable for migration compatibility; ensureSchema
 * backfills them to the local user on boot.
 */
export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  email: text("email").unique(),
  name: text("name"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(now),
});

export const applications = sqliteTable(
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
    jdPostedAt: integer("jd_posted_at", { mode: "timestamp_ms" }),
    status: text("status").notNull().default("tailored"),
    /** baseline (untailored control) vs tailored — for measuring lift. */
    variant: text("variant").notNull().default("tailored"),
    /** referral / direct / recruiter / linkedin_easy_apply */
    referralSource: text("referral_source").notNull().default("direct"),
    atsScore: integer("ats_score"),
    keywordCoverage: text("keyword_coverage", { mode: "json" }),
    /** fraction of bullets reworded/excluded vs baseline (0..1). */
    changeRatio: real("change_ratio"),
    appliedAt: integer("applied_at", { mode: "timestamp_ms" }),
    ghostedAt: integer("ghosted_at", { mode: "timestamp_ms" }),
    notes: text("notes"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(now),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(now),
  },
  (t) => ({
    companyRoleUnique: uniqueIndex("app_company_role_unique").on(
      t.companyNormalized,
      t.roleNormalized,
    ),
    statusIdx: index("app_status_idx").on(t.status),
  }),
);

export const jdAnalyses = sqliteTable("jd_analyses", {
  id: text("id").primaryKey(),
  applicationId: text("application_id")
    .notNull()
    .references(() => applications.id, { onDelete: "cascade" }),
  mustHaveKeywords: text("must_have_keywords", { mode: "json" })
    .notNull()
    .$type<string[]>(),
  niceToHaveKeywords: text("nice_to_have_keywords", { mode: "json" })
    .notNull()
    .$type<string[]>(),
  seniority: text("seniority").notNull(),
  roleArchetype: text("role_archetype").notNull(),
  titleSuggestion: text("title_suggestion"),
  companyOneLiner: text("company_one_liner"),
  rawAnalysis: text("raw_analysis", { mode: "json" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(now),
});

export const resumeVersions = sqliteTable(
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
    tailoredResult: text("tailored_result", { mode: "json" }),
    /** Pass 3 QA report (scores, warnings, blockers). */
    qaReport: text("qa_report", { mode: "json" }),
    atsScore: integer("ats_score"),
    changeRatio: real("change_ratio"),
    qaWarnings: text("qa_warnings", { mode: "json" }).$type<string[]>(),
    qaPassed: integer("qa_passed", { mode: "boolean" }).notNull().default(false),
    promptVersion: text("prompt_version"),
    /** hiring-agent-style rubric critic: clamped final score (-20..120). */
    criticScore: real("critic_score"),
    /** full critic evaluation (scores + evidence + areas_for_improvement). */
    criticReport: text("critic_report", { mode: "json" }),
    /** combined ATS+rubric objective of the chosen attempt (0..1). */
    objective: real("objective"),
    /** two-channel revision suggestions (applied / tailorable / structural). */
    suggestions: text("suggestions", { mode: "json" }),
    /** number of tailor passes run for this version (1 = no re-tailor). */
    attempts: integer("attempts"),
    /** the version the user confirmed to actually send. */
    isFinal: integer("is_final", { mode: "boolean" }).notNull().default(false),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(now),
  },
  (t) => ({
    appIdx: index("rv_app_idx").on(t.applicationId),
  }),
);

export const statusEvents = sqliteTable(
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
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(now),
  },
  (t) => ({
    appIdx: index("se_app_idx").on(t.applicationId),
  }),
);

export const emailEvents = sqliteTable(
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
    interviewDate: integer("interview_date", { mode: "timestamp_ms" }),
    rawParse: text("raw_parse", { mode: "json" }),
    applicationId: text("application_id").references(() => applications.id, {
      onDelete: "set null",
    }),
    /** unmatched / matched / auto_applied / needs_review / ignored */
    matchState: text("match_state").notNull().default("unmatched"),
    receivedAt: integer("received_at", { mode: "timestamp_ms" }),
    processedAt: integer("processed_at", { mode: "timestamp_ms" })
      .notNull()
      .default(now),
  },
  (t) => ({
    appIdx: index("ee_app_idx").on(t.applicationId),
    matchIdx: index("ee_match_idx").on(t.matchState),
  }),
);

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value"),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(now),
});

export type Application = typeof applications.$inferSelect;
export type NewApplication = typeof applications.$inferInsert;
export type ResumeVersion = typeof resumeVersions.$inferSelect;
export type JdAnalysisRow = typeof jdAnalyses.$inferSelect;
export type StatusEvent = typeof statusEvents.$inferSelect;
export type EmailEvent = typeof emailEvents.$inferSelect;
