import { NextResponse } from "next/server";
import { z } from "zod";
import { currentUserId } from "@/lib/auth/current-user";
import { getLeadForUser, setLeadStatus } from "@/lib/leads/batch";

export const runtime = "nodejs";

/** Single lead incl. JD text — the tailor-prefill handoff. */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  try {
    const userId = await currentUserId();
    const row = await getLeadForUser(userId, id);
    if (!row) {
      return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    }
    const { lead, score } = row;
    return NextResponse.json({
      leadId: lead.id,
      company: lead.company,
      title: lead.title,
      url: lead.url,
      jdText: lead.jdText,
      jdComplete: lead.jdComplete,
      status: score.status,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to load lead";
    const status = /unauthorized/i.test(msg) ? 401 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}

const patchSchema = z.object({
  status: z.enum(["viewed", "dismissed", "tailored"]),
});

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid status" }, { status: 400 });
  }
  try {
    const userId = await currentUserId();
    const ok = await setLeadStatus(userId, id, parsed.data.status);
    if (!ok) return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to update lead";
    const status = /unauthorized/i.test(msg) ? 401 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
