import { NextResponse } from "next/server";
import { runGmailSync } from "@/lib/gmail/sync";
import { isConnected } from "@/lib/gmail/client";

export const runtime = "nodejs";
export const maxDuration = 120;

/** Trigger a Gmail sync. POST from the board button or a cron. */
export async function POST(req: Request) {
  if (!(await isConnected())) {
    // Not connected: send the user into the OAuth flow.
    // 303 so the browser switches POST -> GET (oauth only allows GET).
    return NextResponse.redirect(new URL("/api/gmail/oauth", req.url), 303);
  }
  try {
    const result = await runGmailSync();
    const accept = req.headers.get("accept") ?? "";
    // Token was rejected and cleared mid-sync → send the user to re-authorize.
    if (result.error && /reconnect|expired|not connected/i.test(result.error)) {
      if (accept.includes("text/html")) {
        return NextResponse.redirect(new URL("/api/gmail/oauth", req.url), 303);
      }
      return NextResponse.json(result, { status: 401 });
    }
    // If invoked as a form POST (board button), redirect back with a summary.
    if (accept.includes("text/html")) {
      const q = new URLSearchParams({
        gmail: "synced",
        updated: String(result.autoUpdated),
        review: String(result.needsReview),
      });
      // 303 -> GET on the board page.
      return NextResponse.redirect(new URL(`/?${q.toString()}`, req.url), 303);
    }
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Sync failed" },
      { status: 500 },
    );
  }
}
