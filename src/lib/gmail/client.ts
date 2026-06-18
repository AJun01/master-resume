import { google } from "googleapis";
import type { OAuth2Client } from "google-auth-library";
import { getSetting, setSetting, SETTING_KEYS } from "../db/settings";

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
    await setSetting(SETTING_KEYS.gmailRefreshToken, tokens.refresh_token);
  }
}

/** Build an authorized Gmail client, or null if not connected. */
export async function getGmail() {
  const refreshToken = await getSetting(SETTING_KEYS.gmailRefreshToken);
  if (!refreshToken) return null;
  const oauth = getOAuthClient();
  oauth.setCredentials({ refresh_token: refreshToken });
  return google.gmail({ version: "v1", auth: oauth });
}

export async function isConnected(): Promise<boolean> {
  return (await getSetting(SETTING_KEYS.gmailRefreshToken)) != null;
}
