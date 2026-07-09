// Mark the process role BEFORE any db/queue import resolves connection config:
// the worker gets the direct (non-pooler) URL when DATABASE_URL_DIRECT is set,
// its own pool sizing, and always owns schema/pg-boss migrations (hardening §1).
process.env.PROCESS_ROLE = "worker";

import "./env.mts";
import { ready } from "../src/lib/db";
import { getBoss, stopBoss } from "../src/lib/queue/boss";
import { registerWorkers } from "../src/lib/queue/worker";

/**
 * Standalone tailor worker (roadmap P3): `npm run worker`. Run it alongside
 * `npm run dev` (a second terminal). It consumes queued tailor jobs, runs the
 * full pipeline out of the request path, and writes progress/results back to
 * the tailor_jobs row that the SSE stream tails.
 */
console.log("[worker] starting…");
await ready(); // ensure our app tables exist before jobs reference them
const boss = await getBoss(); // starts pg-boss + creates queues (incl. DLQ)
await registerWorkers(boss);
console.log("[worker] ready — waiting for jobs (Ctrl-C to stop)");

async function shutdown(signal: string) {
  console.log(`\n[worker] ${signal} — draining…`);
  try {
    await stopBoss();
  } finally {
    process.exit(0);
  }
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
