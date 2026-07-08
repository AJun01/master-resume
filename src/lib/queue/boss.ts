import PgBoss from "pg-boss";
import {
  JOB_EXPIRE_SEC,
  RETRY_BACKOFF,
  RETRY_DELAY_SEC,
  RETRY_LIMIT,
  TAILOR_DLQ,
  TAILOR_QUEUE,
} from "./config";

/**
 * pg-boss singleton (roadmap P3). Both processes that touch the queue —
 * the Next.js server (enqueue / cancel) and the standalone worker
 * (`npm run worker`) — call getBoss(); each gets one started instance against
 * the same Postgres, sharing pg-boss's own `pgboss` schema. Queues are created
 * idempotently on first start.
 *
 * Server-only: imports pg-boss (node net + pg). Never import from client code.
 */

let _boss: PgBoss | null = null;
let _starting: Promise<PgBoss> | null = null;

function connectionString(): string {
  const url = process.env.DATABASE_URL;
  if (!url || url.startsWith("file:")) {
    throw new Error(
      "DATABASE_URL must be a postgres:// connection string for the job queue (pg-boss).",
    );
  }
  return url;
}

export async function getBoss(): Promise<PgBoss> {
  if (_boss) return _boss;
  if (_starting) return _starting;
  _starting = (async () => {
    const boss = new PgBoss({
      connectionString: connectionString(),
      // Neon requires TLS; match the app pool (db/index.ts).
      ssl: { rejectUnauthorized: false },
      // Keep pg-boss's pool small — it runs alongside the app's own pg Pool.
      max: 4,
      // Surface pg-boss internal errors instead of letting them crash silently.
    });
    boss.on("error", (e) => console.error("[pg-boss] error:", e));
    await boss.start();
    await ensureQueues(boss);
    _boss = boss;
    return boss;
  })();
  try {
    return await _starting;
  } catch (e) {
    // Allow a later retry if the first start failed (e.g. DB briefly down).
    _starting = null;
    throw e;
  }
}

/**
 * Create the tailor queue (with its retry + dead-letter policy) and the
 * dead-letter queue itself, idempotently. Retryable failures back off up to
 * RETRY_LIMIT times; exhausted jobs are routed by pg-boss to TAILOR_DLQ.
 */
async function ensureQueues(boss: PgBoss): Promise<void> {
  // create-if-absent, tolerating a concurrent creator (app + worker may boot
  // together) — a duplicate-create race is a no-op, not a fatal start error.
  const ensure = async (name: string, opts: PgBoss.Queue) => {
    if (await boss.getQueue(name)) return;
    try {
      await boss.createQueue(name, opts);
    } catch (e) {
      if (!(await boss.getQueue(name))) throw e; // real failure, not a race
    }
  };
  await ensure(TAILOR_DLQ, {
    name: TAILOR_DLQ,
    // Dead-letter jobs are inspected/retried manually; no auto-retry here.
    retryLimit: 0,
  });
  await ensure(TAILOR_QUEUE, {
    name: TAILOR_QUEUE,
    retryLimit: RETRY_LIMIT,
    retryDelay: RETRY_DELAY_SEC,
    retryBackoff: RETRY_BACKOFF,
    expireInSeconds: JOB_EXPIRE_SEC,
    deadLetter: TAILOR_DLQ,
  });
}

/** Gracefully stop the queue (worker shutdown). */
export async function stopBoss(): Promise<void> {
  if (_boss) {
    await _boss.stop({ graceful: true });
    _boss = null;
    _starting = null;
  }
}
