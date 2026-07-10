/**
 * Queue tuning + error taxonomy (roadmap P3). Kept in one client-safe module
 * (no pg-boss / db imports) so the pure classifier can be unit-tested and the
 * knobs live in a single, reviewable place — mirroring src/lib/tailor/objective.
 */

/** pg-boss queue names. The DLQ is a real queue exhausted jobs are routed to. */
export const TAILOR_QUEUE = "tailor";
export const TAILOR_DLQ = "tailor_dead_letter";

const num = (v: string | undefined, d: number) => {
  const n = v ? Number(v) : NaN;
  return Number.isFinite(n) ? n : d;
};

/**
 * Whole-pipeline retry policy (a second layer above the Anthropic SDK's own
 * per-call retries in claude/client.ts). Only *retryable* failures (see
 * isRetryableError) consume these attempts; a non-retryable error fails the
 * job immediately without burning the budget. retryBackoff makes pg-boss grow
 * the delay exponentially (retryDelay, 2×, 4×, …).
 */
export const RETRY_LIMIT = num(process.env.QUEUE_RETRY_LIMIT, 4);
export const RETRY_DELAY_SEC = num(process.env.QUEUE_RETRY_DELAY_SEC, 8);
export const RETRY_BACKOFF = process.env.QUEUE_RETRY_BACKOFF !== "0";

/**
 * A job may sit `active` this long before pg-boss expires it (→ retry/DLQ).
 * The pipeline makes up to 5 model calls; give generous headroom so a slow but
 * healthy run is never killed mid-flight. Not bounded by Next's serverless
 * maxDuration anymore — the worker is a plain long-lived process.
 */
export const JOB_EXPIRE_SEC = num(process.env.QUEUE_JOB_EXPIRE_SEC, 1200);

/** Jobs processed in parallel per worker. Default 1 = the pre-queue invariant
 * (bounded Anthropic burn). Raising it is safe since hardening §2/§3: aborts
 * are per-job, writes are idempotent per jobId, and the per-user claim gate
 * keeps one user's runs serial while different users run in parallel. */
export const WORKER_CONCURRENCY = num(process.env.QUEUE_WORKER_CONCURRENCY, 1);

/** How long a job waits before re-delivery when its user already has an
 * active run (per-user fairness deferral, hardening §3). Jittered +0–50%. */
export const FAIRNESS_DEFER_SEC = num(process.env.QUEUE_FAIRNESS_DEFER_SEC, 15);

/** Worker queue-depth heartbeat interval, seconds (0 = off). One log line per
 * tick — human-greppable in `logs tail` AND a stable anchor for a CloudWatch
 * metric filter (backlog alarms / depth-based scaling later). */
export const DEPTH_HEARTBEAT_SEC = num(process.env.QUEUE_DEPTH_LOG_SEC, 60);

/** How often the worker persists a heartbeat / the SSE route re-reads the row. */
export const SSE_POLL_MS = num(process.env.QUEUE_SSE_POLL_MS, 600);

/**
 * Max lifetime of ONE SSE connection (hardening §2). Serverless platforms cap
 * streaming duration, so the stream closes cleanly after this window and the
 * client's EventSource auto-reconnects with the same jobId — the tailor_jobs
 * row is the source of truth, so nothing is lost across reconnects. Long
 * enough that a typical run needs only a few reconnects; short enough to fit
 * under common serverless response limits. 0 = unbounded (long-lived server).
 */
export const SSE_MAX_MS = num(process.env.QUEUE_SSE_MAX_MS, 55_000);

/** Terminal job states (no further progress will ever be emitted). */
export const TERMINAL_JOB_STATES = ["completed", "failed", "dead"] as const;
export type TerminalJobState = (typeof TERMINAL_JOB_STATES)[number];

export type JobStatus =
  | "queued"
  | "active"
  | "completed"
  | "failed"
  | "dead"
  | "cancelled";

export function isTerminal(status: string): boolean {
  return (
    status === "completed" ||
    status === "failed" ||
    status === "dead" ||
    status === "cancelled"
  );
}

/**
 * Classify a pipeline failure as *retryable* (transient infra/model capacity —
 * worth a backed-off second attempt) vs *terminal* (deterministic: a bad JD,
 * schema drift, missing config, or an explicit cancel — retrying just re-burns
 * tokens for the same failure).
 *
 * Retryable: HTTP 408/409/425/429 and any 5xx (incl. Anthropic's 529
 * "overloaded"), plus transport errors (timeout, reset, socket, fetch failed).
 * Everything else is terminal.
 */
export function isRetryableError(err: unknown): boolean {
  // Explicit user cancel is never retryable.
  if (isCancellation(err)) return false;

  const status = extractStatus(err);
  if (status != null) {
    if (status === 408 || status === 409 || status === 425 || status === 429) {
      return true;
    }
    if (status >= 500 && status <= 599) return true;
    // Any other explicit HTTP status (400/401/403/404/422 …) is deterministic.
    return false;
  }

  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  // Transport / capacity signals that carry no numeric status.
  const retryable =
    /overload|rate.?limit|too many requests|timeout|timed out|etimedout|econnreset|econnrefused|enotfound|socket hang up|network|fetch failed|502|503|504|529/;
  // Deterministic signals win even if the substring test above is loose.
  const terminal =
    /schema validation|not valid json|json parse|master\.json|unauthorized|api_key|api key is not set|invalid json body|cut off at the output token/;
  if (terminal.test(msg)) return false;
  return retryable.test(msg);
}

/** True for the pipeline's client-abort / cancellation sentinel. */
export function isCancellation(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  const name = err instanceof Error ? err.name : "";
  return (
    name === "AbortError" ||
    /run aborted|aborted by client|job cancelled|cancelled by user/.test(msg)
  );
}

/** Pull an HTTP status off an Anthropic SDK error / fetch-style error shape. */
function extractStatus(err: unknown): number | null {
  if (err && typeof err === "object") {
    const o = err as Record<string, unknown>;
    for (const k of ["status", "statusCode"]) {
      const v = o[k];
      if (typeof v === "number" && v >= 100 && v < 600) return v;
    }
  }
  return null;
}
