import type PgBoss from "pg-boss";
import { runTailorPipeline } from "../tailor/pipeline";
import { runWithAbortSignal } from "../claude/client";
import { sql } from "drizzle-orm";
import { db } from "../db";
import {
  DEPTH_HEARTBEAT_SEC,
  FAIRNESS_DEFER_SEC,
  TAILOR_DLQ,
  TAILOR_QUEUE,
  WORKER_CONCURRENCY,
  isCancellation,
  isRetryableError,
} from "./config";
import {
  claimActive,
  deferJob,
  getJobById,
  isCancelRequested,
  markCancelled,
  markCompleted,
  markFailed,
  moveToDeadLetter,
  recordFailure,
  saveProgress,
} from "./jobs";
import { recordUsage } from "./quota";
import { creditsForRun, release, settle } from "../billing/credits";
import { LEADS_QUEUE } from "../leads/config";
import { markBatchFailed, runLeadsRefresh } from "../leads/refresh";
import type { TailorJobData, TailorJobInput, TailorJobResult } from "./types";

/**
 * Register the tailor + dead-letter workers on a started pg-boss instance
 * (roadmap P3 items 1–3). Runs in the standalone `npm run worker` process, one
 * job at a time (WORKER_CONCURRENCY), which preserves the pre-queue "single
 * tailor run" invariant and bounds Anthropic token/rate exposure.
 */
export async function registerWorkers(boss: PgBoss): Promise<void> {
  await boss.work<TailorJobData>(
    TAILOR_QUEUE,
    { batchSize: WORKER_CONCURRENCY },
    async (jobs) => {
      // Concurrent batch (hardening §3): safe because aborts are per-job
      // (AsyncLocalStorage), writes are idempotent per jobId, and claimActive
      // keeps any one user serial. Failures are failed INDIVIDUALLY via
      // boss.fail so one retryable job doesn't fail its batch-mates; jobs we
      // don't touch are auto-completed when this handler resolves.
      const results = await Promise.allSettled(
        jobs.map((job) => runOne(job.data.jobId)),
      );
      for (let i = 0; i < results.length; i++) {
        const r = results[i];
        if (r.status === "rejected") {
          const msg =
            r.reason instanceof Error ? r.reason.message : String(r.reason);
          // Applies the queue's retry/backoff/dead-letter policy to this
          // delivery only.
          await boss.fail(TAILOR_QUEUE, jobs[i].id, { message: msg });
        }
      }
    },
  );

  // Dead-letter drain: pg-boss routes retry-exhausted jobs here. We record them
  // for the admin view; the operator retries or dismisses from there.
  await boss.work<TailorJobData>(TAILOR_DLQ, async (jobs) => {
    for (const job of jobs) {
      await moveToDeadLetter(job.data.jobId, TAILOR_QUEUE);
    }
  });

  // Job-leads daily refresh (independent queue; failures are terminal — the
  // batch row carries the error and the user just presses refresh again).
  await boss.work<{ batchId: string; userId: string }>(
    LEADS_QUEUE,
    async (jobs) => {
      for (const job of jobs) {
        const { batchId, userId } = job.data;
        try {
          await runLeadsRefresh(batchId, userId);
          console.log(`[worker] leads batch ${batchId} completed`);
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          await markBatchFailed(batchId, msg).catch(() => {});
          console.error(`[worker] leads batch ${batchId} failed: ${msg}`);
        }
      }
    },
  );

  console.log(
    `[worker] listening: ${TAILOR_QUEUE} (concurrency ${WORKER_CONCURRENCY}), ${TAILOR_DLQ}`,
  );
  startDepthHeartbeat();
}

/**
 * Queue-depth heartbeat: one line per interval so backlog is visible in a
 * plain `aws logs tail` (and greppable by a CloudWatch metric filter — the
 * `depth` token + key=value shape are a stable contract; don't reword them).
 * Best-effort: a failed poll logs nothing and tries again next tick.
 */
function startDepthHeartbeat(): void {
  if (DEPTH_HEARTBEAT_SEC <= 0) return;
  const tick = async () => {
    try {
      const res = (await db.execute(sql`
        select
          count(*) filter (where status = 'queued')::int as queued,
          count(*) filter (where status = 'active')::int as active
        from tailor_jobs
      `)) as unknown as { rows?: Array<{ queued: number; active: number }> };
      const { queued = 0, active = 0 } = res.rows?.[0] ?? {};
      console.log(`[worker] depth queued=${queued} active=${active}`);
    } catch {
      /* next tick will try again */
    }
  };
  void tick(); // first line immediately — doubles as a boot liveness signal
  const t = setInterval(() => void tick(), DEPTH_HEARTBEAT_SEC * 1000);
  t.unref(); // never keep a draining process alive just for the heartbeat
}

/**
 * Run one tailor job. Throws ONLY for retryable failures so pg-boss backs off
 * and re-invokes (and, once exhausted, dead-letters). Terminal failures and
 * cancellations are handled in-band (no throw → no retry).
 */
async function runOne(jobId: string): Promise<void> {
  const row = await getJobById(jobId);
  if (!row) {
    console.warn(`[worker] job ${jobId} has no row — skipping`);
    return;
  }
  // Idempotency guard (hardening §2): pg-boss can redeliver a job it already
  // ran (expiry mid-ack, crash after completion). A completed row means the
  // work — and the charge — already happened; never re-run the pipeline.
  if (row.status === "completed") {
    console.warn(`[worker] job ${jobId} already completed — skipping redelivery`);
    return;
  }
  if (row.cancelRequested) {
    await markCancelled(jobId);
    await release(jobId).catch(() => {}); // cancelled before start — no charge
    return;
  }

  // Per-user fairness (hardening §3): one active run per user. Losing the
  // claim is not an error — the job is re-delivered after a jittered delay
  // and stays `queued` (authoritative row) meanwhile.
  const claimed = await claimActive(jobId, row.userId);
  if (!claimed) {
    await deferJob(jobId, FAIRNESS_DEFER_SEC);
    console.log(
      `[worker] ${jobId} deferred ~${FAIRNESS_DEFER_SEC}s — user already has an active run`,
    );
    return;
  }
  const input = row.input as TailorJobInput;
  // Per-job abort (hardening §2): the signal is scoped to THIS job's async
  // subtree via runWithAbortSignal, so concurrent jobs can't abort each other.
  const controller = new AbortController();

  try {
    const result = await runWithAbortSignal(controller.signal, () =>
      runTailorPipeline(
        input,
        async (p) => {
          // Best-effort progress persistence — a transient DB hiccup must not
          // fail an otherwise-healthy run, so swallow write/read errors here.
          try {
            await saveProgress(jobId, p);
          } catch (e) {
            console.warn(`[worker] ${jobId} progress write failed (ignored):`, e);
          }
          // Cooperative cancel: checked between pipeline stages. Abort in-flight
          // model calls too so we stop billing immediately. Only a confirmed
          // cancel throws (this reporter is awaited by the pipeline).
          let cancelled = false;
          try {
            cancelled = await isCancelRequested(jobId);
          } catch {
            /* treat an unknown cancel state as "not cancelled" */
          }
          if (cancelled) {
            controller.abort();
            throw new Error("Job cancelled by user");
          }
        },
        row.userId,
        jobId,
      ),
    );

    const jobResult: TailorJobResult = {
      applicationId: result.applicationId,
      resumeVersionId: result.resumeVersionId,
      version: result.version,
      company: result.company,
      roleTitle: result.roleTitle,
      strategy: result.tailor.overall_strategy,
      atsScore: result.qa.atsScore,
      qaPassed: result.qa.passed,
      costUSD: result.costUSD,
      criticScore: result.critic?.score.total ?? null,
      fitScore: result.fit?.evaluation.fit_score ?? null,
      jdFocus: result.fit?.evaluation.jd_primary_focus ?? null,
      objective: Math.round(result.objective * 100),
      attempts: result.attempts,
      suggestionsCount: result.suggestions.length,
    };
    await markCompleted(jobId, jobResult);
    // Settle the credit reservation into a permanent debit (idempotent per
    // jobId — a duplicated completion can't double-charge). Variable pricing
    // (hardening §3): the charge is the run's REAL cost (creditsForRun; flat
    // unless CREDIT_UNIT_USD is set) and the reserved difference is released
    // with the hold. Best-effort like the ledger write: a hiccup must not
    // fail a done job; the leftover hold is visible on /billing and safe
    // (it holds, never overcharges).
    try {
      await settle(jobId, creditsForRun(result.costUSD));
    } catch (e) {
      console.warn(`[worker] ${jobId} credit settle failed (hold kept):`, e);
    }
    // Append the run's token spend to the cost ledger (feeds per-user quotas +
    // future billing). Best-effort: a ledger hiccup must not fail a done job.
    try {
      await recordUsage({
        userId: row.userId,
        jobId,
        applicationId: result.applicationId,
        resumeVersionId: result.resumeVersionId,
        inputTokens: result.usage.input,
        outputTokens: result.usage.output,
        costUsd: result.costUSD,
        attempts: result.attempts,
      });
    } catch (e) {
      console.warn(`[worker] ${jobId} usage-ledger write failed (ignored):`, e);
    }
    console.log(
      `[worker] ${jobId} completed — ${jobResult.company} / ${jobResult.roleTitle} v${jobResult.version} (ATS ${jobResult.atsScore}, $${jobResult.costUSD.toFixed(3)})`,
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);

    if (isCancellation(e)) {
      await markCancelled(jobId);
      await release(jobId).catch(() => {}); // cancelled — no charge
      console.log(`[worker] ${jobId} cancelled`);
      return; // handled — no retry
    }

    if (isRetryableError(e)) {
      await recordFailure(jobId, msg, true);
      console.warn(`[worker] ${jobId} retryable failure — pg-boss will back off: ${msg}`);
      throw e; // pg-boss retries (backoff) → dead-letters when exhausted
    }

    await markFailed(jobId, msg);
    await release(jobId).catch(() => {}); // terminal failure — no charge
    console.error(`[worker] ${jobId} terminal failure (no retry): ${msg}`);
  }
}
