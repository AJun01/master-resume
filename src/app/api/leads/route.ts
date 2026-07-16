import { NextResponse } from "next/server";
import { z } from "zod";
import { currentUserId } from "@/lib/auth/current-user";
import { getTodayBatch, listTodayPicks, requestRefresh } from "@/lib/leads/batch";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Today's batch state + rank-ordered shortlist. */
export async function GET() {
  try {
    const userId = await currentUserId();
    const [batch, picks] = await Promise.all([
      getTodayBatch(userId),
      listTodayPicks(userId),
    ]);
    return NextResponse.json({
      batch,
      picks: picks.map(({ lead, score }) => ({
        leadId: lead.id,
        rank: score.rank,
        company: lead.company,
        title: lead.title,
        locations: lead.locations ?? [],
        remote: lead.remote,
        url: lead.url,
        jdComplete: lead.jdComplete,
        sourceKind: lead.sourceKind,
        postedAtClaim: lead.postedAtClaim,
        firstSeenAt: lead.firstSeenAt,
        lexicalScore: score.lexicalScore,
        llmScore: score.llmScore,
        reasons: score.reasons ?? [],
        status: score.status,
      })),
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to load leads";
    const status = /unauthorized/i.test(msg) ? 401 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}

const postSchema = z.object({ force: z.boolean().optional() });

/** Trigger today's refresh (idempotent per user/day; force re-runs terminal). */
export async function POST(req: Request) {
  const parsed = postSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }
  try {
    const userId = await currentUserId();
    const res = await requestRefresh(userId, parsed.data.force ?? false);
    return NextResponse.json(res);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to start refresh";
    const status = /unauthorized/i.test(msg) ? 401 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
