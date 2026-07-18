import { NextResponse } from "next/server";
import { z } from "zod";
import { htmlToPdf } from "@/lib/resume/pdf";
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

/** Render the current HTML to PDF and save it under today's conventional
 * name (Resume_Yujun_Liu_M.D.YY.pdf) in the Resume folder. Same-day reprints
 * overwrite — matching the manual habit of one file per day. */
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
    const file = await writeDatedPdf(pdf);
    return NextResponse.json({ ok: true, file, pageCount });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Print failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
