import { and, asc, eq, isNotNull } from "drizzle-orm";
import { db } from "../db";
import { jobLeads, leadBatches, leadScores } from "../db/schema";
import { newId } from "../util/id";
import { getBoss } from "../queue/boss";
import { LEADS_QUEUE, batchDateKey } from "./config";

/** Batch lifecycle: request (idempotent per user/day), poll, list picks. */

export interface RefreshRequestResult {
  batchId: string;
  existing: boolean;
}

/**
 * Request today's refresh. Idempotent per (user, day): an existing batch is
 * returned instead of re-fetching/re-spending. `force` re-runs a TERMINAL
 * batch (sources gained postings during the day; the pick pool is cumulative
 * for the day) but never duplicates a queued/active one.
 */
export async function requestRefresh(
  userId: string,
  force = false,
): Promise<RefreshRequestResult> {
  const date = batchDateKey();
  const [existing] = await db
    .select()
    .from(leadBatches)
    .where(and(eq(leadBatches.userId, userId), eq(leadBatches.batchDate, date)))
    .limit(1);

  if (existing) {
    const live = existing.status === "queued" || existing.status === "active";
    if (live || !force) return { batchId: existing.id, existing: true };
    // force + terminal → reset the same row and re-run
    await db
      .update(leadBatches)
      .set({
        status: "queued",
        error: null,
        progress: null,
        finishedAt: null,
      })
      .where(eq(leadBatches.id, existing.id));
    await send(existing.id, userId);
    return { batchId: existing.id, existing: false };
  }

  const batchId = newId("lb");
  await db.insert(leadBatches).values({ id: batchId, userId, batchDate: date });
  await send(batchId, userId);
  return { batchId, existing: false };
}

async function send(batchId: string, userId: string): Promise<void> {
  const boss = await getBoss();
  await boss.send(LEADS_QUEUE, { batchId, userId }, {
    retryLimit: 0, // user-facing button: fail fast, user retries with force
    expireInSeconds: 900,
  });
}

export async function getTodayBatch(userId: string) {
  const [row] = await db
    .select()
    .from(leadBatches)
    .where(
      and(eq(leadBatches.userId, userId), eq(leadBatches.batchDate, batchDateKey())),
    )
    .limit(1);
  return row ?? null;
}

/** Today's shortlist, rank-ordered, joined with the lead payloads. */
export async function listTodayPicks(userId: string) {
  return db
    .select({
      lead: jobLeads,
      score: leadScores,
    })
    .from(leadScores)
    .innerJoin(jobLeads, eq(leadScores.leadId, jobLeads.id))
    .where(
      and(
        eq(leadScores.userId, userId),
        eq(leadScores.batchDate, batchDateKey()),
        isNotNull(leadScores.rank),
      ),
    )
    .orderBy(asc(leadScores.rank));
}

/** Owned single lead (for the tailor prefill handoff). */
export async function getLeadForUser(userId: string, leadId: string) {
  const [row] = await db
    .select({ lead: jobLeads, score: leadScores })
    .from(leadScores)
    .innerJoin(jobLeads, eq(leadScores.leadId, jobLeads.id))
    .where(and(eq(leadScores.userId, userId), eq(leadScores.leadId, leadId)))
    .limit(1);
  return row ?? null;
}

export async function setLeadStatus(
  userId: string,
  leadId: string,
  status: "viewed" | "dismissed" | "tailored",
): Promise<boolean> {
  const res = await db
    .update(leadScores)
    .set({ status })
    .where(and(eq(leadScores.userId, userId), eq(leadScores.leadId, leadId)))
    .returning({ leadId: leadScores.leadId });
  return res.length > 0;
}
