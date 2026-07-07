import { and, eq, inArray } from "drizzle-orm";
import { db } from "../db";
import { currentUserId } from "../auth/current-user";
import { applications, emailEvents } from "../db/schema";
import type { ApplicationStatus } from "../db/schema";
import { TERMINAL_STATUSES } from "../db/schema";
import { getGmail, disconnectGmail, isInvalidGrant } from "./client";
import { parseEmail } from "../claude/parse-email";
import { matchApplication } from "./match";
import { transitionStatus } from "../applications/status";
import { newId } from "../util/id";

const AUTO_APPLY_CONFIDENCE = 0.8;

/** Gmail search: recent recruiting-ish mail. */
const SEARCH_QUERY =
  'newer_than:14d (interview OR application OR "applying" OR offer OR recruiter OR "moving forward" OR "unfortunately" OR Greenhouse OR Lever OR Workday OR Ashby)';

interface SyncResult {
  scanned: number;
  parsed: number;
  autoUpdated: number;
  needsReview: number;
  skipped: number;
  error?: string;
}

function header(headers: { name?: string | null; value?: string | null }[] | undefined, name: string): string {
  const h = headers?.find((x) => x.name?.toLowerCase() === name.toLowerCase());
  return h?.value ?? "";
}

function decodeBody(payload: unknown): string {
  // Walk the MIME tree collecting text/plain (fallback text/html stripped).
  const parts: string[] = [];
  function walk(node: { mimeType?: string | null; body?: { data?: string | null }; parts?: unknown[] } | undefined) {
    if (!node) return;
    if (node.body?.data) {
      const decoded = Buffer.from(node.body.data, "base64").toString("utf8");
      if (node.mimeType === "text/plain") parts.push(decoded);
      else if (node.mimeType === "text/html")
        parts.push(decoded.replace(/<[^>]+>/g, " "));
    }
    if (Array.isArray(node.parts))
      for (const p of node.parts) walk(p as never);
  }
  walk(payload as never);
  return parts.join("\n").replace(/\s+\n/g, "\n").trim();
}

/**
 * Pull recent recruiting emails, parse each with Claude, match to an
 * application, and update status when confidence is high. Low-confidence or
 * unmatched emails are recorded for manual review on the board.
 */
export async function runGmailSync(): Promise<SyncResult> {
  const gmail = await getGmail();
  if (!gmail) {
    return {
      scanned: 0,
      parsed: 0,
      autoUpdated: 0,
      needsReview: 0,
      skipped: 0,
      error: "Gmail not connected. Visit /api/gmail/oauth to authorize.",
    };
  }

  const result: SyncResult = {
    scanned: 0,
    parsed: 0,
    autoUpdated: 0,
    needsReview: 0,
    skipped: 0,
  };

  let messages: { id?: string | null }[];
  try {
    const list = await gmail.users.messages.list({
      userId: "me",
      q: SEARCH_QUERY,
      maxResults: 25,
    });
    messages = list.data.messages ?? [];
  } catch (e) {
    // The refresh token was rejected (expired/revoked). Drop it so the UI shows
    // "not connected" and the next sync sends the user back through OAuth.
    if (isInvalidGrant(e)) {
      await disconnectGmail();
      return {
        ...result,
        error:
          "Gmail authorization expired — please reconnect (click Sync / Connect Gmail to re-authorize).",
      };
    }
    throw e;
  }
  result.scanned = messages.length;
  if (!messages.length) return result;

  // Skip messages we've already processed.
  const uid = await currentUserId();
  const ids = messages.map((m) => m.id!).filter(Boolean);
  const seen = await db
    .select({ gid: emailEvents.gmailMessageId })
    .from(emailEvents)
    .where(
      and(inArray(emailEvents.gmailMessageId, ids), eq(emailEvents.userId, uid)),
    );
  const seenSet = new Set(seen.map((s) => s.gid));

  const activeApps = (
    await db.select().from(applications).where(eq(applications.userId, uid))
  ).filter((a) => !TERMINAL_STATUSES.includes(a.status as ApplicationStatus));

  for (const msg of messages) {
    const gmailMessageId = msg.id!;
    if (seenSet.has(gmailMessageId)) {
      result.skipped++;
      continue;
    }

    const full = await gmail.users.messages.get({
      userId: "me",
      id: gmailMessageId,
      format: "full",
    });
    const payload = full.data.payload;
    const headers = payload?.headers ?? undefined;
    const subject = header(headers, "Subject");
    const from = header(headers, "From");
    const body = decodeBody(payload) || full.data.snippet || "";
    const receivedAt = full.data.internalDate
      ? new Date(Number(full.data.internalDate))
      : new Date();

    let parse;
    try {
      ({ parse } = await parseEmail({ subject, from, body }));
      result.parsed++;
    } catch {
      result.skipped++;
      continue;
    }

    if (!parse.is_recruiting || parse.inferred_status === "none") {
      // Record as ignored so we don't re-parse it.
      await db.insert(emailEvents).values({
        id: newId("ee"),
        userId: await currentUserId(),
        gmailMessageId,
        gmailThreadId: full.data.threadId,
        subject,
        sender: from,
        snippet: full.data.snippet,
        parsedCompany: parse.company,
        parsedStatus: parse.inferred_status,
        confidence: parse.confidence,
        rawParse: parse,
        matchState: "ignored",
        receivedAt,
      });
      result.skipped++;
      continue;
    }

    const { app, score } = matchApplication(parse.company, activeApps);
    const interviewDate = parse.interview_date
      ? new Date(parse.interview_date)
      : undefined;

    let matchState: string;
    if (
      app &&
      score >= AUTO_APPLY_CONFIDENCE &&
      parse.confidence >= AUTO_APPLY_CONFIDENCE
    ) {
      await transitionStatus({
        applicationId: app.id,
        toStatus: parse.inferred_status as ApplicationStatus,
        source: "gmail",
        note: `Auto from email "${subject}" (conf ${Math.round(parse.confidence * 100)}%)`,
      });
      matchState = "auto_applied";
      result.autoUpdated++;
    } else if (app) {
      matchState = "needs_review";
      result.needsReview++;
    } else {
      matchState = "unmatched";
      result.needsReview++;
    }

    await db.insert(emailEvents).values({
      id: newId("ee"),
        userId: await currentUserId(),
      gmailMessageId,
      gmailThreadId: full.data.threadId,
      subject,
      sender: from,
      snippet: full.data.snippet,
      parsedCompany: parse.company,
      parsedStatus: parse.inferred_status,
      confidence: parse.confidence,
      interviewDate,
      rawParse: parse,
      applicationId: app?.id,
      matchState,
      receivedAt,
    });
  }

  return result;
}
