import { NextResponse } from "next/server";
import { z } from "zod";
import {
  inlineCss,
  listVersions,
  readSource,
  sandboxAvailable,
  saveSource,
} from "@/lib/sandbox/files";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Sandbox state: editable HTML, inlined preview HTML, dated version list. */
export async function GET() {
  if (!(await sandboxAvailable())) {
    return NextResponse.json({ available: false });
  }
  const [{ html, css }, versions] = await Promise.all([
    readSource(),
    listVersions(),
  ]);
  return NextResponse.json(
    {
      available: true,
      html,
      previewHtml: inlineCss(html, css),
      versions,
    },
    // The editor must ALWAYS see the freshest saved file — any cached copy
    // manifests as "switching pages reverts my edits".
    { headers: { "Cache-Control": "no-store" } },
  );
}

const putSchema = z.object({ html: z.string().min(1, "HTML is required") });

/** Save the edited HTML back to the source file (rolling .bak kept). */
export async function PUT(req: Request) {
  if (!(await sandboxAvailable())) {
    return NextResponse.json({ error: "Sandbox not available here" }, { status: 404 });
  }
  const parsed = putSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }
  try {
    await saveSource(parsed.data.html);
    const { html, css } = await readSource();
    return NextResponse.json({ ok: true, previewHtml: inlineCss(html, css) });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Save failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
