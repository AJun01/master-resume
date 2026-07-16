import { and, eq, inArray } from "drizzle-orm";
import { db } from "../db";
import {
  applications,
  jobLeads,
  leadBatches,
  leadScores,
  leadSources,
  type LeadSource,
} from "../db/schema";
import { loadMaster } from "../master/validate";
import { newId, normalize } from "../util/id";
import { recordUsage } from "../queue/quota";
import { fetchGreenhouse } from "./adapters/greenhouse";
import { fetchLever } from "./adapters/lever";
import { fetchAshby } from "./adapters/ashby";
import { adzunaEnabled, fetchAdzuna } from "./adapters/adzuna";
import { fetchJsearch, jsearchEnabled } from "./adapters/jsearch";
import {
  LEADS_FRESH_HOURS,
  LEADS_LLM_TOP_N,
  LEADS_PICK_COUNT,
  batchDateKey,
  leadsSearchQueries,
} from "./config";
import { comparePicks, lexicalScore, masterKeywords } from "./score";
import { buildProfileSummary, scoreLead } from "./llm-score";
import { sleep } from "./fetch";
import type { FetchResult, RawPosting, SourceKind } from "./types";

/**
 * Daily curated batch (docs/job-feed-research.md §5.6), one run per button
 * press: fetch all sources → three-layer dedupe → freshness → lexical top-N
 * → LLM fit score → rank → pick top-K. "New" is decided by OUR first-seen
 * (every fetched posting is archived to job_leads, picked or not — that's
 * tomorrow's dedupe memory).
 */
export async function runLeadsRefresh(
  batchId: string,
  userId: string,
): Promise<void> {
  const date = batchDateKey();
  const progress = (p: string) =>
    db
      .update(leadBatches)
      .set({ progress: p })
      .where(eq(leadBatches.id, batchId))
      .then(
        () => {},
        () => {},
      );

  await db
    .update(leadBatches)
    .set({ status: "active", progress: "loading profile" })
    .where(eq(leadBatches.id, batchId));

  const master = await loadMaster(userId);
  const keywords = masterKeywords(master);
  const profileSummary = buildProfileSummary(master);

  // ---- 1. fetch every source (per-source isolation: one failure ≠ batch failure)
  const sources = await db
    .select()
    .from(leadSources)
    .where(eq(leadSources.enabled, true));
  const results: FetchResult[] = [];
  const sourceErrors: string[] = [];

  for (let i = 0; i < sources.length; i++) {
    const s = sources[i];
    await progress(`fetching sources ${i + 1}/${sources.length} (${s.company})`);
    try {
      results.push(await fetchAtsSource(s));
      await db
        .update(leadSources)
        .set({ lastOkAt: new Date(), consecutiveFailures: 0 })
        .where(eq(leadSources.id, s.id));
    } catch (e) {
      sourceErrors.push(`${s.company}: ${e instanceof Error ? e.message : e}`);
      await db
        .update(leadSources)
        .set({ consecutiveFailures: s.consecutiveFailures + 1 })
        .where(eq(leadSources.id, s.id));
    }
    await sleep(500); // politeness between boards
  }

  const queries = leadsSearchQueries();
  if (jsearchEnabled()) {
    await progress("fetching JSearch");
    try {
      results.push({ kind: "jsearch", sourceId: null, postings: await fetchJsearch(queries) });
    } catch (e) {
      sourceErrors.push(`jsearch: ${e instanceof Error ? e.message : e}`);
    }
  }
  if (adzunaEnabled()) {
    await progress("fetching Adzuna");
    try {
      results.push({ kind: "adzuna", sourceId: null, postings: await fetchAdzuna(queries) });
    } catch (e) {
      sourceErrors.push(`adzuna: ${e instanceof Error ? e.message : e}`);
    }
  }

  // ---- 2. dedupe layer a: (source, external_id) never seen before
  await progress("deduplicating");
  const freshCutoff = Date.now() - LEADS_FRESH_HOURS * 3600_000;
  type Candidate = RawPosting & {
    kind: SourceKind;
    sourceId: string | null;
    canonicalHash: string;
  };
  let candidates: Candidate[] = [];

  for (const r of results) {
    if (!r.postings.length) continue;
    const ids = r.postings.map((p) => p.externalId);
    const seen = new Set(
      (
        await db
          .select({ externalId: jobLeads.externalId })
          .from(jobLeads)
          .where(
            and(eq(jobLeads.sourceKind, r.kind), inArray(jobLeads.externalId, ids)),
          )
      ).map((x) => x.externalId),
    );
    // bump last_seen for the survivors we already track
    if (seen.size) {
      await db
        .update(jobLeads)
        .set({ lastSeenAt: new Date() })
        .where(
          and(
            eq(jobLeads.sourceKind, r.kind),
            inArray(jobLeads.externalId, [...seen]),
          ),
        );
    }
    for (const p of r.postings) {
      if (seen.has(p.externalId)) continue;
      // freshness (wide-in): keep when upstream claims recent OR is silent
      if (p.postedAtClaim && p.postedAtClaim.getTime() < freshCutoff) continue;
      candidates.push({
        ...p,
        kind: r.kind,
        sourceId: r.sourceId,
        canonicalHash: normalize(`${p.company} ${p.title} ${p.locations[0] ?? ""}`),
      });
    }
  }

  // ---- 2b. dedupe layer b: cross-source canonical merge (ATS beats aggregator)
  const atsFirst = (k: SourceKind) => (k.startsWith("ats_") ? 0 : 1);
  candidates.sort(
    (a, b) => atsFirst(a.kind) - atsFirst(b.kind) || Number(b.jdComplete) - Number(a.jdComplete),
  );
  const byHash = new Map<string, Candidate>();
  for (const c of candidates) {
    if (!byHash.has(c.canonicalHash)) byHash.set(c.canonicalHash, c);
  }
  // also drop hashes we've EVER stored (same job resurfacing via a new source)
  const hashes = [...byHash.keys()];
  if (hashes.length) {
    const known = new Set(
      (
        await db
          .select({ h: jobLeads.canonicalHash })
          .from(jobLeads)
          .where(inArray(jobLeads.canonicalHash, hashes))
      ).map((x) => x.h),
    );
    for (const h of known) byHash.delete(h);
  }

  // ---- 2c. dedupe layer c: already applied (company+role)
  const myApps = await db
    .select({
      c: applications.companyNormalized,
      r: applications.roleNormalized,
    })
    .from(applications)
    .where(eq(applications.userId, userId));
  const appliedSet = new Set(myApps.map((a) => `${a.c}::${a.r}`));
  candidates = [...byHash.values()].filter(
    (c) => !appliedSet.has(`${normalize(c.company)}::${normalize(c.title)}`),
  );

  // ---- 3. archive ALL new candidates (tomorrow's dedupe memory)
  await progress(`archiving ${candidates.length} new leads`);
  const leadIds = new Map<Candidate, string>();
  for (const c of candidates) {
    const id = newId("lead");
    leadIds.set(c, id);
    await db
      .insert(jobLeads)
      .values({
        id,
        sourceKind: c.kind,
        sourceId: c.sourceId,
        externalId: c.externalId,
        company: c.company,
        title: c.title,
        locations: c.locations,
        remote: c.remote,
        url: c.url,
        jdText: c.jdText,
        jdComplete: c.jdComplete,
        postedAtClaim: c.postedAtClaim,
        canonicalHash: c.canonicalHash,
      })
      .onConflictDoNothing({
        target: [jobLeads.sourceKind, jobLeads.externalId],
      });
  }

  // ---- 4. lexical score all, LLM-score the top-N
  await progress("scoring (lexical)");
  const scored = candidates.map((c) => ({
    c,
    lexical: lexicalScore(c.jdText ?? `${c.title} ${c.company}`, keywords),
  }));
  scored.sort((a, b) => b.lexical.score - a.lexical.score);
  const llmPool = scored.slice(0, LEADS_LLM_TOP_N);

  const usage = { input: 0, output: 0 };
  const llmScores = new Map<Candidate, { score: number; reasons: string[] }>();
  const CONCURRENCY = 4;
  for (let i = 0; i < llmPool.length; i += CONCURRENCY) {
    await progress(`scoring (LLM) ${Math.min(i + CONCURRENCY, llmPool.length)}/${llmPool.length}`);
    const chunk = llmPool.slice(i, i + CONCURRENCY);
    const outs = await Promise.allSettled(
      chunk.map(({ c }) =>
        scoreLead({
          profileSummary,
          jobTitle: c.title,
          company: c.company,
          jdText: c.jdText ?? `${c.title} at ${c.company}`,
        }),
      ),
    );
    outs.forEach((o, idx) => {
      if (o.status === "fulfilled") {
        usage.input += o.value.usage.input;
        usage.output += o.value.usage.output;
        llmScores.set(chunk[idx].c, {
          score: o.value.data.fit_score,
          reasons: [...o.value.data.reasons, ...o.value.data.hard_blockers.map((b) => `⚠ ${b}`)],
        });
      } // rejected → lead keeps lexical-only score
    });
  }

  // ---- 5. persist per-user scores for every new lead
  for (const { c, lexical } of scored) {
    const llm = llmScores.get(c);
    await db
      .insert(leadScores)
      .values({
        leadId: leadIds.get(c)!,
        userId,
        lexicalScore: lexical.score,
        llmScore: llm?.score ?? null,
        reasons: llm?.reasons ?? lexical.matched.slice(0, 5),
        batchDate: date,
      })
      .onConflictDoNothing({ target: [leadScores.leadId, leadScores.userId] });
  }

  // ---- 6. rank today's cumulative pool (supports force re-runs) → top K
  await progress("ranking");
  const pool = await db
    .select({ score: leadScores, lead: jobLeads })
    .from(leadScores)
    .innerJoin(jobLeads, eq(leadScores.leadId, jobLeads.id))
    .where(
      and(
        eq(leadScores.userId, userId),
        eq(leadScores.batchDate, date),
        inArray(leadScores.status, ["new", "viewed"]),
      ),
    );
  pool.sort((a, b) =>
    comparePicks(
      {
        llmScore: a.score.llmScore,
        lexicalScore: a.score.lexicalScore,
        freshAt: a.lead.postedAtClaim ?? a.lead.firstSeenAt,
      },
      {
        llmScore: b.score.llmScore,
        lexicalScore: b.score.lexicalScore,
        freshAt: b.lead.postedAtClaim ?? b.lead.firstSeenAt,
      },
    ),
  );
  const picks = pool.slice(0, LEADS_PICK_COUNT);
  // clear old ranks for the day, then assign 1..K
  await db
    .update(leadScores)
    .set({ rank: null })
    .where(and(eq(leadScores.userId, userId), eq(leadScores.batchDate, date)));
  for (let i = 0; i < picks.length; i++) {
    await db
      .update(leadScores)
      .set({ rank: i + 1 })
      .where(
        and(
          eq(leadScores.leadId, picks[i].score.leadId),
          eq(leadScores.userId, userId),
        ),
      );
  }

  // ---- 7. usage ledger (own uuid jobId; unique index tolerant) + finish
  if (usage.input + usage.output > 0) {
    try {
      await recordUsage({
        userId,
        jobId: crypto.randomUUID(),
        inputTokens: usage.input,
        outputTokens: usage.output,
        costUsd: (usage.input / 1e6) * 3 + (usage.output / 1e6) * 15,
        model: "lead-score",
      });
    } catch {
      /* ledger is best-effort here */
    }
  }

  await db
    .update(leadBatches)
    .set({
      status: "completed",
      progress: null,
      error: sourceErrors.length ? `partial: ${sourceErrors.join("; ")}` : null,
      leadsFound: candidates.length,
      leadsPicked: picks.length,
      finishedAt: new Date(),
    })
    .where(eq(leadBatches.id, batchId));
}

async function fetchAtsSource(s: LeadSource): Promise<FetchResult> {
  if (s.atsType === "greenhouse") {
    // details only for unseen ids — the seen-check needs the db, so prefetch
    const seen = new Set(
      (
        await db
          .select({ externalId: jobLeads.externalId })
          .from(jobLeads)
          .where(eq(jobLeads.sourceKind, "ats_greenhouse"))
      ).map((x) => x.externalId),
    );
    return {
      kind: "ats_greenhouse",
      sourceId: s.id,
      postings: await fetchGreenhouse(s.token, s.company, (id) => !seen.has(id)),
    };
  }
  if (s.atsType === "lever") {
    return { kind: "ats_lever", sourceId: s.id, postings: await fetchLever(s.token, s.company) };
  }
  if (s.atsType === "ashby") {
    return { kind: "ats_ashby", sourceId: s.id, postings: await fetchAshby(s.token, s.company) };
  }
  throw new Error(`unknown ats_type: ${s.atsType}`);
}

/** Worker-facing failure hook. */
export async function markBatchFailed(batchId: string, error: string): Promise<void> {
  await db
    .update(leadBatches)
    .set({ status: "failed", error, finishedAt: new Date() })
    .where(eq(leadBatches.id, batchId));
}
