import { db } from "../db";
import { applications, emailEvents, resumeVersions } from "../db/schema";
import type { Application, ApplicationStatus } from "../db/schema";
import {
  FUNNEL_ORDER,
  STATUS_META,
} from "./status";
import { INTERVIEW_STATUSES } from "../db/schema";
import { desc, inArray } from "drizzle-orm";

export interface BoardData {
  total: number;
  funnel: { status: ApplicationStatus; label: string; count: number }[];
  interviewRate: number;
  variantLift: {
    baseline: { total: number; interviews: number; rate: number };
    tailored: { total: number; interviews: number; rate: number };
  };
  channelStats: { channel: string; total: number; interviews: number; rate: number }[];
  pending: {
    qaBlocked: { id: string; company: string; roleTitle: string }[];
    notApplied: { id: string; company: string; roleTitle: string; days: number }[];
    ghostRisk: { id: string; company: string; roleTitle: string; days: number }[];
    emailsToReview: number;
  };
  recent: Application[];
}

function reachedInterview(status: string): boolean {
  return INTERVIEW_STATUSES.includes(status as ApplicationStatus);
}

/** Cumulative funnel: an app counts toward every stage up to its furthest. */
function furthestIndex(status: ApplicationStatus): number {
  const idx = FUNNEL_ORDER.indexOf(status);
  if (idx !== -1) return idx;
  // terminal statuses: rejected/ghosted/withdrawn count as having reached
  // at least "applied" if they were applied; treat as applied stage.
  if (["rejected", "ghosted", "withdrawn"].includes(status)) {
    return FUNNEL_ORDER.indexOf("applied");
  }
  return 0;
}

export async function getBoardData(): Promise<BoardData> {
  const rows = await db
    .select()
    .from(applications)
    .orderBy(desc(applications.updatedAt));

  const total = rows.length;

  // Cumulative funnel counts.
  const funnel = FUNNEL_ORDER.map((status, i) => {
    const count = rows.filter((r) => furthestIndex(r.status as ApplicationStatus) >= i).length;
    return { status, label: STATUS_META[status].label, count };
  });

  const appliedCount = rows.filter(
    (r) => furthestIndex(r.status as ApplicationStatus) >= FUNNEL_ORDER.indexOf("applied"),
  ).length;
  const interviewCount = rows.filter((r) => reachedInterview(r.status)).length;
  const interviewRate = appliedCount ? interviewCount / appliedCount : 0;

  // Variant lift (baseline control vs tailored).
  const variantLift = {
    baseline: variantStats(rows, "baseline"),
    tailored: variantStats(rows, "tailored"),
  };

  // Channel stats.
  const channels = [...new Set(rows.map((r) => r.referralSource))];
  const channelStats = channels.map((channel) => {
    const subset = rows.filter((r) => r.referralSource === channel);
    const applied = subset.filter(
      (r) => furthestIndex(r.status as ApplicationStatus) >= FUNNEL_ORDER.indexOf("applied"),
    ).length;
    const interviews = subset.filter((r) => reachedInterview(r.status)).length;
    return {
      channel,
      total: subset.length,
      interviews,
      rate: applied ? interviews / applied : 0,
    };
  });

  // Pending queues.
  const allVersions = await db
    .select({
      applicationId: resumeVersions.applicationId,
      qaPassed: resumeVersions.qaPassed,
    })
    .from(resumeVersions);

  const now = Date.now();
  const day = 1000 * 60 * 60 * 24;

  const qaBlockedAppIds = new Set(
    allVersions.filter((v) => !v.qaPassed).map((v) => v.applicationId),
  );

  const reviewEmails = await db
    .select({ id: emailEvents.id })
    .from(emailEvents)
    .where(inArray(emailEvents.matchState, ["needs_review", "unmatched"]));

  const pending = {
    qaBlocked: rows
      .filter((r) => qaBlockedAppIds.has(r.id) && r.status === "tailored")
      .map((r) => ({ id: r.id, company: r.company, roleTitle: r.roleTitle })),
    notApplied: rows
      .filter(
        (r) =>
          ["tailored", "qa_passed", "ready_to_apply"].includes(r.status) &&
          now - new Date(r.createdAt).getTime() > 7 * day,
      )
      .map((r) => ({
        id: r.id,
        company: r.company,
        roleTitle: r.roleTitle,
        days: Math.floor((now - new Date(r.createdAt).getTime()) / day),
      })),
    ghostRisk: rows
      .filter(
        (r) =>
          r.status === "applied" &&
          r.appliedAt &&
          now - new Date(r.appliedAt).getTime() > 21 * day,
      )
      .map((r) => ({
        id: r.id,
        company: r.company,
        roleTitle: r.roleTitle,
        days: Math.floor((now - new Date(r.appliedAt!).getTime()) / day),
      })),
    emailsToReview: reviewEmails.length,
  };

  return {
    total,
    funnel,
    interviewRate,
    variantLift,
    channelStats,
    pending,
    recent: rows.slice(0, 10),
  };
}

function variantStats(rows: Application[], variant: string) {
  const subset = rows.filter((r) => r.variant === variant);
  const applied = subset.filter(
    (r) => furthestIndex(r.status as ApplicationStatus) >= FUNNEL_ORDER.indexOf("applied"),
  ).length;
  const interviews = subset.filter((r) => reachedInterview(r.status)).length;
  return {
    total: subset.length,
    interviews,
    rate: applied ? interviews / applied : 0,
  };
}
