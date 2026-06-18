import { NextResponse } from "next/server";
import { exchangeCode } from "@/lib/gmail/client";

export const runtime = "nodejs";

/** OAuth redirect target — stores the refresh token and returns to the board. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const error = url.searchParams.get("error");
  if (error) {
    return NextResponse.redirect(new URL(`/?gmail=error`, req.url));
  }
  if (!code) {
    return NextResponse.json({ error: "Missing code" }, { status: 400 });
  }
  try {
    await exchangeCode(code);
    return NextResponse.redirect(new URL(`/?gmail=connected`, req.url));
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Token exchange failed";
    return NextResponse.redirect(
      new URL(`/?gmail=error&msg=${encodeURIComponent(msg)}`, req.url),
    );
  }
}
