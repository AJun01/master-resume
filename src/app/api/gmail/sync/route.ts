import { NextResponse } from "next/server";
import { runGmailSync } from "@/lib/gmail/sync";
import { isConnected } from "@/lib/gmail/client";

export const runtime = "nodejs";
export const maxDuration = 120;

/** Trigger a Gmail sync. POST from the board button or a cron. */
export async function POST(req: Request) {
  if (!(await isConnected())) {
    // Not connected: send the user into the OAuth flow.
    return NextResponse.redirect(new URL("/api/gmail/oauth", req.url));
  }
  try {
    const result = await runGmailSync();
    // If invoked as a form POST (board button), redirect back with a summary.
    const accept = req.headers.get("accept") ?? "";
    if (accept.includes("text/html")) {
      const q = new URLSearchParams({
        gmail: "synced",
        updated: String(result.autoUpdated),
        review: String(result.needsReview),
      });
      return NextResponse.redirect(new URL(`/?${q.toString()}`, req.url));
    }
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Sync failed" },
      { status: 500 },
    );
  }
}
