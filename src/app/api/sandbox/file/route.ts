import { NextResponse } from "next/server";
import { isSafeVersionName } from "@/lib/sandbox/naming";
import { readVersionPdf, sandboxAvailable } from "@/lib/sandbox/files";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Serve one dated version PDF inline (quick preview in the right pane). */
export async function GET(req: Request) {
  const name = new URL(req.url).searchParams.get("name") ?? "";
  if (!isSafeVersionName(name)) {
    return NextResponse.json({ error: "Bad file name" }, { status: 400 });
  }
  if (!(await sandboxAvailable())) {
    return NextResponse.json({ error: "Sandbox not available here" }, { status: 404 });
  }
  try {
    const buf = await readVersionPdf(name);
    return new Response(new Uint8Array(buf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${name}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return NextResponse.json({ error: "File not found" }, { status: 404 });
  }
}
