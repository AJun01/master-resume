import { NextResponse } from "next/server";
import { z } from "zod";
import { currentUserId } from "@/lib/auth/current-user";
import {
  getProfileContent,
  saveProfileContent,
  usesLocalDir,
} from "@/lib/profile/store";
import { masterSchema } from "@/lib/master/schema";

export const runtime = "nodejs";

/** Current user's profile content + which backend it lives in. */
export async function GET() {
  const uid = await currentUserId();
  try {
    const c = await getProfileContent(uid);
    return NextResponse.json({
      masterRaw: c.masterRaw,
      styleCss: c.styleCss,
      characterMd: c.characterMd,
      resumeHtml: c.resumeHtml,
      source: usesLocalDir(uid) ? "directory" : "database",
    });
  } catch {
    // No profile stored yet — the account page shows an empty-state.
    return NextResponse.json({
      masterRaw: null,
      styleCss: null,
      characterMd: null,
      resumeHtml: null,
      source: "database",
    });
  }
}

const bodySchema = z
  .object({
    masterRaw: z.string().optional(),
    styleCss: z.string().optional(),
    characterMd: z.string().optional(),
    resumeHtml: z.string().optional(),
  })
  .refine(
    (b) =>
      b.masterRaw !== undefined ||
      b.styleCss !== undefined ||
      b.characterMd !== undefined ||
      b.resumeHtml !== undefined,
    { message: "At least one field is required" },
  );

/** Partial profile update. masterRaw is validated here (JSON + masterSchema). */
export async function PUT(req: Request) {
  const uid = await currentUserId();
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
  const patch = parsed.data;

  if (patch.masterRaw !== undefined) {
    let masterJson: unknown;
    try {
      masterJson = JSON.parse(patch.masterRaw);
    } catch (e) {
      return NextResponse.json(
        {
          error: `master.json is not valid JSON: ${e instanceof Error ? e.message : String(e)}`,
        },
        { status: 400 },
      );
    }
    const check = masterSchema.safeParse(masterJson);
    if (!check.success) {
      const lines = check.error.issues
        .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
        .join("\n");
      return NextResponse.json(
        { error: `master.json failed schema validation:\n${lines}` },
        { status: 400 },
      );
    }
  }

  await saveProfileContent(uid, patch);
  return NextResponse.json({ ok: true });
}
