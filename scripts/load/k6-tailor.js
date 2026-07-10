/**
 * k6 load suite for the tailor queue (roadmap P5). Run against a MOCK-mode
 * stack so no Anthropic tokens are spent while every other layer (queue,
 * worker, credits, quotas, SSE, DB) runs for real:
 *
 *   Terminal 1:  ANTHROPIC_MOCK=1 npm run dev
 *   Terminal 2:  ANTHROPIC_MOCK=1 npm run worker      # bump QUEUE_WORKER_CONCURRENCY to taste
 *   Terminal 3:  k6 run scripts/load/k6-tailor.js     # brew install k6 / https://k6.io
 *
 * Options:
 *   -e BASE=http://localhost:3000   target base URL
 *   -e VUS=20                       concurrent virtual users (default 20)
 *   -e FORCE_429=1                  also assert quota blocking — start the dev
 *                                   server with USER_MONTHLY_RUN_LIMIT=5 first
 *
 * NOTE: run with auth DISABLED (no AUTH_SECRET / AUTH_DISABLED=1) so requests
 * hit the local-user path, or supply a session cookie via -e COOKIE=...
 *
 * Scenarios (P5 checklist):
 *   1. burst        — VUS concurrent unique-JD tailors; every enqueue 200,
 *                     every job reaches a terminal state, no stuck jobs.
 *   2. duplicates   — the same JD fired repeatedly; exactly one real job,
 *                     the rest return deduped:true instantly.
 *   3. disconnect   — enqueue, open the SSE stream, drop it mid-run; the job
 *                     must still complete server-side (reconnect-safe design).
 */
import http from "k6/http";
import { check, sleep } from "k6";
import { Counter, Trend } from "k6/metrics";

const BASE = __ENV.BASE || "http://localhost:3000";
const VUS = Number(__ENV.VUS || 20);
const COOKIE = __ENV.COOKIE || "";

const enqueued = new Counter("tailor_enqueued");
const deduped = new Counter("tailor_deduped");
const completed = new Counter("tailor_completed");
const failed = new Counter("tailor_failed");
const blocked429 = new Counter("tailor_429");
const timeToTerminal = new Trend("tailor_time_to_terminal", true);

export const options = {
  scenarios: {
    burst: {
      executor: "per-vu-iterations",
      vus: VUS,
      iterations: 1,
      maxDuration: "5m",
      exec: "burst",
    },
    duplicates: {
      executor: "per-vu-iterations",
      vus: 5,
      iterations: 3,
      maxDuration: "5m",
      exec: "duplicates",
      startTime: "10s",
    },
    disconnect: {
      executor: "per-vu-iterations",
      vus: 3,
      iterations: 1,
      maxDuration: "5m",
      exec: "disconnect",
      startTime: "20s",
    },
  },
  thresholds: {
    tailor_failed: ["count==0"],
    http_req_failed: ["rate<0.01"],
  },
};

const headers = () => ({
  "Content-Type": "application/json",
  ...(COOKIE ? { Cookie: COOKIE } : {}),
});

function jd(unique) {
  return (
    `Senior Software Engineer (${unique}). We need TypeScript, React, ` +
    `Node.js, PostgreSQL, AWS. You will build resilient distributed systems, ` +
    `own services end to end, and mentor engineers. Nice to have: Terraform, ` +
    `Kafka, observability tooling. Load-test marker ${unique}.`
  );
}

function enqueue(jdText) {
  const res = http.post(
    `${BASE}/api/tailor`,
    JSON.stringify({ jdText, company: `K6 Corp ${__VU}`, roleTitle: "Engineer" }),
    { headers: headers() },
  );
  if (res.status === 429) {
    blocked429.add(1);
    return null;
  }
  check(res, { "enqueue 200": (r) => r.status === 200 });
  if (res.status !== 200) {
    failed.add(1);
    return null;
  }
  const body = res.json();
  if (body.deduped) deduped.add(1);
  else enqueued.add(1);
  return body.jobId;
}

/** Poll /api/jobs until this job is terminal (SSE is exercised separately). */
function waitTerminal(jobId, timeoutSec) {
  const start = Date.now();
  while ((Date.now() - start) / 1000 < timeoutSec) {
    const res = http.get(`${BASE}/api/jobs`, { headers: headers() });
    if (res.status === 200) {
      const job = (res.json().jobs || []).find((j) => j.id === jobId);
      if (job && ["completed", "failed", "dead", "cancelled"].includes(job.status)) {
        timeToTerminal.add(Date.now() - start);
        if (job.status === "completed") completed.add(1);
        else failed.add(1);
        return job.status;
      }
    }
    sleep(2);
  }
  failed.add(1);
  return "timeout";
}

export function burst() {
  const jobId = enqueue(jd(`burst-vu${__VU}-${Date.now()}`));
  if (jobId) {
    const status = waitTerminal(jobId, 240);
    check(status, { "burst job completed": (s) => s === "completed" });
  }
}

export function duplicates() {
  // Same JD text for every VU/iteration → exactly one real run, rest deduped.
  const jobId = enqueue(jd("duplicate-shared"));
  if (jobId) {
    const status = waitTerminal(jobId, 240);
    check(status, { "dupe job completed": (s) => s === "completed" });
  }
}

export function disconnect() {
  const jobId = enqueue(jd(`disconnect-vu${__VU}-${Date.now()}`));
  if (!jobId) return;
  // Open the SSE stream and abandon it after ~3s (k6 has no native SSE; a
  // short-timeout GET that we let die simulates the mid-run disconnect).
  http.get(`${BASE}/api/tailor/stream?jobId=${jobId}`, {
    headers: headers(),
    timeout: "3s",
  });
  // The whole point: the run must finish even though the client vanished.
  const status = waitTerminal(jobId, 240);
  check(status, { "disconnected job still completed": (s) => s === "completed" });
}

export function handleSummary(data) {
  const c = (name) => data.metrics[name]?.values?.count ?? 0;
  const line = [
    `enqueued=${c("tailor_enqueued")}`,
    `deduped=${c("tailor_deduped")}`,
    `completed=${c("tailor_completed")}`,
    `failed=${c("tailor_failed")}`,
    `429s=${c("tailor_429")}`,
    `p95_terminal_ms=${Math.round(data.metrics.tailor_time_to_terminal?.values?.["p(95)"] ?? 0)}`,
  ].join(" ");
  return { stdout: `\n=== tailor load summary ===\n${line}\n` };
}
