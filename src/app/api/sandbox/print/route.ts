import { NextResponse } from "next/server";
import { z } from "zod";
import { htmlToPdf } from "@/lib/resume/pdf";
import { printFileName } from "@/lib/sandbox/naming";
import {
  inlineCss,
  readSource,
  sandboxAvailable,
  writeDatedPdf,
} from "@/lib/sandbox/files";

export const runtime = "nodejs";
export const maxDuration = 120;

const bodySchema = z.object({
  /** unsaved editor HTML — falls back to the saved source when omitted. */
  html: z.string().optional(),
});

/**
 * PREVIEW: render the current HTML to PDF and return the bytes WITHOUT
 * saving anything. The UI shows this exact document and only the confirm
 * step (PUT below) persists it — classic print-dialog flow.
 */
export async function POST(req: Request) {
  if (!(await sandboxAvailable())) {
    return NextResponse.json({ error: "Sandbox not available here" }, { status: 404 });
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }
  try {
    const { html: savedHtml, css } = await readSource();
    const html = parsed.data.html?.trim() ? parsed.data.html : savedHtml;
    const { pdf, pageCount } = await htmlToPdf(inlineCss(html, css));
    return new Response(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "X-Page-Count": String(pageCount),
        "X-File-Name": printFileName(),
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Preview failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

/**
 * CONFIRM: persist the previously previewed PDF under today's conventional
 * name (Resume_Yujun_Liu_M.D.YY.pdf). The client posts back the EXACT bytes
 * it previewed, so what you saw is byte-for-byte what gets saved (no second
 * render, no drift from edits made mid-preview). Same-day saves overwrite.
 */
export async function PUT(req: Request) {
  if (!(await sandboxAvailable())) {
    return NextResponse.json({ error: "Sandbox not available here" }, { status: 404 });
  }
  try {
    const buf = new Uint8Array(await req.arrayBuffer());
    const looksLikePdf =
      buf.length > 1024 &&
      buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46; // %PDF
    if (!looksLikePdf) {
      return NextResponse.json({ error: "Body is not a PDF" }, { status: 400 });
    }
    const file = await writeDatedPdf(buf);
    return NextResponse.json({ ok: true, file });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Save failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
