import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { db } from "../db";
import { jobDeadLetter, tailorJobs, type TailorJob } from "../db/schema";
import { newId } from "../util/id";
import { getProfileContent } from "../profile/store";
import { getBoss } from "./boss";
import {
  JOB_EXPIRE_SEC,
  RETRY_BACKOFF,
  RETRY_DELAY_SEC,
  RETRY_LIMIT,
  TAILOR_QUEUE,
} from "./config";
import { computeIdempotencyKey, masterVersionHash } from "./idempotency";
import { assertCanEnqueue } from "../billing/enforce";
import { release } from "../billing/credits";
import type {
  TailorJobData,
  TailorJobInput,
  TailorJobResult,
  TailorProgress,
} from "./types";

/** States a request may dedupe against — a still-live or already-succeeded run.
 * Failed / dead / cancelled jobs do NOT block a fresh attempt. */
const DEDUPE_STATES = ["queued", "active", "completed"] as const;

export interface EnqueueResult {
  jobId: string;
  /** true when an existing live/completed job was returned instead of a new one. */
  deduped: boolean;
}

/**
 * Enqueue a tailor run (roadmap P3 items 1 + 4). Computes the idempotency key
 * and returns an existing live/completed job for a duplicate request; otherwise
 * inserts the authoritative row and hands the job to pg-boss. The row id is
 * also the pg-boss job id and the SSE stream key.
 */
export async function enqueueTailor(
  userId: string,
  input: TailorJobInput,
): Promise<EnqueueResult> {
  const content = await getProfileContent(userId);
  const key = computeIdempotencyKey(
    userId,
    input.jdText,
    masterVersionHash(content.masterRaw),
  );

  const [dupe] = await db
    .select({ id: tailorJobs.id })
    .from(tailorJobs)
    .where(
      and(
        eq(tailorJobs.userId, userId),
        eq(tailorJobs.idempotencyKey, key),
        inArray(tailorJobs.status, DEDUPE_STATES as unknown as string[]),
      ),
    )
    .orderBy(desc(tailorJobs.createdAt))
    .limit(1);

  if (dupe) return { jobId: dupe.id, deduped: true };

  // The row id doubles as the pg-boss job id, which pg-boss v10 casts to uuid —
  // so it MUST be a real UUID, not the app's readable newId() prefix scheme.
  // Generated BEFORE the gate: the credit reservation is keyed by this jobId.
  const jobId = randomUUID();

  // A genuinely new run is gated by env quotas + the hard token ceiling + a
  // prepaid-credit reservation; a deduped hit above is free. Throws
  // QuotaExceededError → 429 / InsufficientCreditsError → 402 at the route.
  await assertCanEnqueue(userId, jobId);

  try {
    await db.insert(tailorJobs).values({
      id: jobId,
      userId,
      idempotencyKey: key,
      status: "queued",
      input,
    });
    await sendToQueue(jobId);
  } catch (e) {
    // Don't strand the credit hold if the insert/enqueue fails after reserve.
    await release(jobId).catch(() => {});
    throw e;
  }
  return { jobId, deduped: false };
}

/** Hand a prepared job row to pg-boss (shared by enqueue + manual retry). */
async function sendToQueue(jobId: string): Promise<void> {
  const boss = await getBoss();
  const data: TailorJobData = { jobId };
  await boss.send(TAILOR_QUEUE, data, {
    id: jobId,
    retryLimit: RETRY_LIMIT,
    retryDelay: RETRY_DELAY_SEC,
    retryBackoff: RETRY_BACKOFF,
    expireInSeconds: JOB_EXPIRE_SEC,
  });
}

// ---------------------------------------------------------------------------
// Read helpers (request-scoped: always filter by the caller's userId)
// ---------------------------------------------------------------------------

export async function getJob(
  userId: string,
  jobId: string,
): Promise<TailorJob | null> {
  const [row] = await db
    .select()
    .from(tailorJobs)
    .where(and(eq(tailorJobs.id, jobId), eq(tailorJobs.userId, userId)))
    .limit(1);
  return row ?? null;
}

/** Unscoped fetch for the worker, which already trusts the queue-delivered id. */
export async function getJobById(jobId: string): Promise<TailorJob | null> {
  const [row] = await db
    .select()
    .from(tailorJobs)
    .where(eq(tailorJobs.id, jobId))
    .limit(1);
  return row ?? null;
}

export async function listJobs(
  userId: string,
  limit = 50,
): Promise<TailorJob[]> {
  return db
    .select()
    .from(tailorJobs)
    .where(eq(tailorJobs.userId, userId))
    .orderBy(desc(tailorJobs.createdAt))
    .limit(limit);
}

/** Unresolved dead-letter entries for the admin view. */
export async function listDeadLetter(userId: string) {
  return db
    .select()
    .from(jobDeadLetter)
    .where(
      and(eq(jobDeadLetter.userId, userId), isNull(jobDeadLetter.resolvedAt)),
    )
    .orderBy(desc(jobDeadLetter.failedAt))
    .limit(50);
}

// ---------------------------------------------------------------------------
// Worker-side state transitions (trusted; keyed by jobId only)
// ---------------------------------------------------------------------------

/**
 * Per-user fairness claim (hardening §3): atomically mark a job active ONLY
 * if its user has no OTHER active job. Runs inside a transaction holding the
 * same per-user advisory lock the credit reserve uses, so two workers can't
 * both pass the not-exists check. Re-claiming the SAME job (a pg-boss retry
 * re-invoking an already-active row) always succeeds — only sibling jobs
 * block. Returns false → the caller defers the job instead of running it.
 */
export async function claimActive(
  jobId: string,
  userId: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${"claim:" + userId}))`,
    );
    const [sibling] = await tx
      .select({ id: tailorJobs.id })
      .from(tailorJobs)
      .where(
        and(
          eq(tailorJobs.userId, userId),
          eq(tailorJobs.status, "active"),
          ne(tailorJobs.id, jobId),
        ),
      )
      .limit(1);
    if (sibling) return false;
    const row = await getJobById(jobId);
    await tx
      .update(tailorJobs)
      .set({
        status: "active",
        attempts: (row?.attempts ?? 0) + 1,
        startedAt: row?.startedAt ?? new Date(),
        updatedAt: new Date(),
      })
      .where(eq(tailorJobs.id, jobId));
    return true;
  });
}

/**
 * Put a job back in the queue with a delay (per-user fairness deferral): the
 * pg-boss delivery is consumed, so hand pg-boss a FRESH delivery (new pg-boss
 * id, same payload) that fires after `delaySec` + jitter. Our tailor_jobs row
 * stays `queued` and authoritative; cooperative cancel still works because
 * runOne re-checks the flag when the deferred delivery arrives.
 */
export async function deferJob(
  jobId: string,
  delaySec: number,
): Promise<void> {
  const boss = await getBoss();
  const jitter = Math.floor(Math.random() * delaySec * 0.5);
  const data: TailorJobData = { jobId };
  await boss.send(TAILOR_QUEUE, data, {
    startAfter: delaySec + jitter,
    retryLimit: RETRY_LIMIT,
    retryDelay: RETRY_DELAY_SEC,
    retryBackoff: RETRY_BACKOFF,
    expireInSeconds: JOB_EXPIRE_SEC,
  });
}

export async function saveProgress(
  jobId: string,
  progress: TailorProgress,
): Promise<void> {
  await db
    .update(tailorJobs)
    .set({ progress, updatedAt: new Date() })
    .where(eq(tailorJobs.id, jobId));
}

export async function markCompleted(
  jobId: string,
  result: TailorJobResult,
): Promise<void> {
  await db
    .update(tailorJobs)
    .set({
      status: "completed",
      result,
      applicationId: result.applicationId,
      resumeVersionId: result.resumeVersionId,
      error: null,
      finishedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(tailorJobs.id, jobId));
}

/** Record a failure message + its classification without changing state — used
 * on a retryable error so pg-boss can back off and re-invoke the same job. */
export async function recordFailure(
  jobId: string,
  error: string,
  retryable: boolean,
): Promise<void> {
  await db
    .update(tailorJobs)
    .set({ error, retryable, updatedAt: new Date() })
    .where(eq(tailorJobs.id, jobId));
}

/** Terminal, non-retryable failure (deterministic error — no point retrying). */
export async function markFailed(
  jobId: string,
  error: string,
): Promise<void> {
  await db
    .update(tailorJobs)
    .set({
      status: "failed",
      error,
      retryable: false,
      finishedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(tailorJobs.id, jobId));
}

export async function markCancelled(jobId: string): Promise<void> {
  await db
    .update(tailorJobs)
    .set({ status: "cancelled", finishedAt: new Date(), updatedAt: new Date() })
    .where(eq(tailorJobs.id, jobId));
}

/**
 * Move an exhausted job to the dead-letter table (roadmap P3 item 3). Called by
 * the DLQ worker after pg-boss routes the retry-exhausted job here.
 */
export async function moveToDeadLetter(
  jobId: string,
  queue: string,
): Promise<void> {
  const row = await getJobById(jobId);
  if (!row) return;
  await db
    .update(tailorJobs)
    .set({ status: "dead", finishedAt: new Date(), updatedAt: new Date() })
    .where(eq(tailorJobs.id, jobId));
  await db.insert(jobDeadLetter).values({
    id: newId("dlq"),
    jobId,
    userId: row.userId,
    queue,
    input: row.input,
    error: row.error,
    attempts: row.attempts,
  });
  // A dead-lettered run never charges — drop its credit reservation.
  await release(jobId).catch(() => {});
}

export async function isCancelRequested(jobId: string): Promise<boolean> {
  const [row] = await db
    .select({ c: tailorJobs.cancelRequested })
    .from(tailorJobs)
    .where(eq(tailorJobs.id, jobId))
    .limit(1);
  return Boolean(row?.c);
}

// ---------------------------------------------------------------------------
// Request-scoped mutations (cancel / manual retry)
// ---------------------------------------------------------------------------

/** Flag a job for cooperative cancellation and ask pg-boss to drop it if it is
 * still queued. Returns false if the job isn't the caller's or is already done. */
export async function requestCancel(
  userId: string,
  jobId: string,
): Promise<boolean> {
  const row = await getJob(userId, jobId);
  if (!row) return false;
  if (row.status === "completed" || row.status === "failed" || row.status === "dead") {
    return false;
  }
  await db
    .update(tailorJobs)
    .set({ cancelRequested: true, updatedAt: new Date() })
    .where(eq(tailorJobs.id, jobId));
  try {
    const boss = await getBoss();
    await boss.cancel(TAILOR_QUEUE, jobId);
  } catch {
    // Already active/gone in pg-boss — the cooperative flag still stops it.
  }
  // A still-queued job may never reach the worker after boss.cancel, so its
  // credit hold is released here; an active job is released by the worker's
  // cancellation path instead.
  if (row.status === "queued") await release(jobId).catch(() => {});
  return true;
}

/**
 * Manually retry a failed/dead job (roadmap P3 item 3). Re-enqueues a NEW job
 * from the stored input (bypassing idempotency dedupe — the operator asked for
 * it explicitly) and resolves any open dead-letter entry. Returns the new jobId.
 */
export async function retryJob(
  userId: string,
  jobId: string,
): Promise<{ jobId: string } | null> {
  const row = await getJob(userId, jobId);
  if (!row) return null;
  if (row.status !== "failed" && row.status !== "dead") return null;

  const newJobId = randomUUID(); // pg-boss job id must be a uuid (see enqueueTailor)

  // A manual retry runs the full (token-spending) pipeline again, so it's gated
  // by the same quotas + credit reservation as a fresh enqueue.
  await assertCanEnqueue(userId, newJobId);

  try {
    await db.insert(tailorJobs).values({
      id: newJobId,
      userId,
      idempotencyKey: row.idempotencyKey,
      status: "queued",
      input: row.input as TailorJobInput,
    });
    await sendToQueue(newJobId);
  } catch (e) {
    await release(newJobId).catch(() => {});
    throw e;
  }

  await db
    .update(jobDeadLetter)
    .set({ resolvedAt: new Date() })
    .where(
      and(eq(jobDeadLetter.jobId, jobId), isNull(jobDeadLetter.resolvedAt)),
    );

  return { jobId: newJobId };
}
