import { google } from "googleapis";
import type { OAuth2Client } from "google-auth-library";
import {
  getUserSetting,
  setUserSetting,
  deleteUserSetting,
  SETTING_KEYS,
} from "../db/settings";

const SCOPES = ["https://www.googleapis.com/auth/gmail.readonly"];

export function getOAuthClient(): OAuth2Client {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri =
    process.env.GOOGLE_REDIRECT_URI ||
    "http://localhost:3000/api/gmail/callback";
  if (!clientId || !clientSecret) {
    throw new Error(
      "GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET not set. See .env.local.example.",
    );
  }
  return new google.auth.OAuth2(clientId, clientSecret, redirectUri);
}

export function getAuthUrl(): string {
  const oauth = getOAuthClient();
  return oauth.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: SCOPES,
  });
}

export async function exchangeCode(code: string): Promise<void> {
  const oauth = getOAuthClient();
  const { tokens } = await oauth.getToken(code);
  if (tokens.refresh_token) {
    await setUserSetting(SETTING_KEYS.gmailRefreshToken, tokens.refresh_token);
  }
}

/** Build an authorized Gmail client, or null if not connected. */
export async function getGmail() {
  const refreshToken = await getUserSetting(SETTING_KEYS.gmailRefreshToken);
  if (!refreshToken) return null;
  const oauth = getOAuthClient();
  oauth.setCredentials({ refresh_token: refreshToken });
  return google.gmail({ version: "v1", auth: oauth });
}

export async function isConnected(): Promise<boolean> {
  const t = await getUserSetting(SETTING_KEYS.gmailRefreshToken);
  return t != null && t !== "";
}

/** Forget the stored refresh token (e.g. after Google rejects it). */
export async function disconnectGmail(): Promise<void> {
  await deleteUserSetting(SETTING_KEYS.gmailRefreshToken);
}

/**
 * True when an error from a Gmail/OAuth call means the refresh token is no
 * longer usable (expired/revoked) — Google returns `invalid_grant`. This is the
 * signal to drop the token and ask the user to reconnect.
 */
export function isInvalidGrant(err: unknown): boolean {
  const e = err as {
    message?: string;
    response?: { data?: { error?: string } };
  };
  return (
    e?.response?.data?.error === "invalid_grant" ||
    /invalid_grant/i.test(e?.message ?? "")
  );
}
