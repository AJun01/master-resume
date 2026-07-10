import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Liveness/readiness probe (roadmap P5). Public (exact-match middleware
 * passthrough) and deliberately information-poor: `ok` + a DB round-trip and
 * queue depth, nothing about users or data. 200 = take traffic, 503 = don't.
 */
export async function GET() {
  const startedAt = Date.now();
  try {
    // One cheap round-trip proves: pool up, schema latch resolved, DB alive.
    const rows = (await db.execute(
      sql`select count(*)::int as queued from tailor_jobs where status in ('queued','active')`,
    )) as unknown as { rows?: Array<{ queued: number }> };
    const queued = rows.rows?.[0]?.queued ?? 0;
    return NextResponse.json({
      ok: true,
      db: true,
      queueDepth: queued,
      latencyMs: Date.now() - startedAt,
    });
  } catch {
    return NextResponse.json(
      { ok: false, db: false, latencyMs: Date.now() - startedAt },
      { status: 503 },
    );
  }
}
