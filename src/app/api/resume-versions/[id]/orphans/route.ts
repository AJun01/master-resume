import { NextResponse } from "next/server";
import { z } from "zod";
import { measureOrphanLines } from "@/lib/resume/line-measure";

export const runtime = "nodejs";
export const maxDuration = 60;

const bodySchema = z.object({
  html: z.string().min(1, "html is required"),
  threshold: z.number().min(0).max(1).optional(),
});

/**
 * Analyze the given resume HTML (rendered at the exact PDF layout) and return
 * the bullets whose last wrapped line is mostly empty — an "orphan" line. Pure
 * analysis; applying/saving the trim happens client-side + the existing PATCH.
 */
export async function POST(req: Request) {
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues.map((i) => i.message).join("; ") },
      { status: 400 },
    );
  }

  try {
    const orphans = await measureOrphanLines(
      parsed.data.html,
      parsed.data.threshold,
    );
    return NextResponse.json({ orphans });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Measurement failed" },
      { status: 500 },
    );
  }
}
