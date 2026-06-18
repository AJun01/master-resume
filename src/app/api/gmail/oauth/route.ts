import { NextResponse } from "next/server";
import { getAuthUrl } from "@/lib/gmail/client";

export const runtime = "nodejs";

/** Kick off the Google OAuth consent flow. */
export async function GET() {
  try {
    return NextResponse.redirect(getAuthUrl());
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "OAuth init failed" },
      { status: 500 },
    );
  }
}
