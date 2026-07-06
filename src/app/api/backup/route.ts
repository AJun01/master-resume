import { NextResponse } from "next/server";
import { backupDatabase, exportSnapshot } from "@/lib/db/backup";

export const runtime = "nodejs";

/** Download a JSON snapshot of all data (git-friendly, portable). */
export async function GET() {
  const snapshot = await exportSnapshot();
  return new NextResponse(JSON.stringify(snapshot, null, 2), {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="resume-tailor-snapshot-${new Date()
        .toISOString()
        .slice(0, 10)}.json"`,
    },
  });
}

/** Create an on-disk binary backup (data/backups). Returns its path. */
export async function POST(req: Request) {
  try {
    const dest = await backupDatabase();
    const accept = req.headers.get("accept") ?? "";
    if (accept.includes("text/html")) {
      // 303 so the browser issues a GET to the board page.
      return NextResponse.redirect(new URL("/?backup=ok", req.url), 303);
    }
    return NextResponse.json({ ok: true, path: dest });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Backup failed" },
      { status: 500 },
    );
  }
}
