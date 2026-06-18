import { NextResponse } from "next/server";
import { z } from "zod";
import { APPLICATION_STATUSES } from "@/lib/db/schema";
import { transitionStatus } from "@/lib/applications/status";

export const runtime = "nodejs";

const bodySchema = z.object({
  toStatus: z.enum(APPLICATION_STATUSES),
  note: z.string().optional(),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const json = await req.json().catch(() => null);
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues.map((i) => i.message).join("; ") },
      { status: 400 },
    );
  }
  try {
    await transitionStatus({
      applicationId: id,
      toStatus: parsed.data.toStatus,
      source: "manual",
      note: parsed.data.note,
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Status update failed" },
      { status: 500 },
    );
  }
}
