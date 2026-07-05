import { db } from "../db";
import { applications, emailEvents, resumeVersions } from "../db/schema";
import type { ApplicationStatus } from "../db/schema";
import { desc, inArray } from "drizzle-orm";
import { getGhostThresholdDays } from "./ghost-sweep";

/** Lightweight, serializable per-app rows for the client-side Monitor Board. */
export interface MonitorApp {
  id: string;
  company: string;
  roleTitle: string;
  status: ApplicationStatus;
  variant: string;
  atsScore: number | null;
  channel: string;
  createdAt: number;
  updatedAt: number;
  appliedAt: number | null;
  qaBlocked: boolean;
}

export interface MonitorData {
  apps: MonitorApp[];
  emailsToReview: number;
  /** Days of silence after which the sweep auto-marks applied → ghosted. */
  ghostThresholdDays: number;
}

export async function getMonitorData(): Promise<MonitorData> {
  const rows = await db
    .select()
    .from(applications)
    .orderBy(desc(applications.updatedAt));

  const allVersions = await db
    .select({
      applicationId: resumeVersions.applicationId,
      qaPassed: resumeVersions.qaPassed,
    })
    .from(resumeVersions);
  const qaBlockedAppIds = new Set(
    allVersions.filter((v) => !v.qaPassed).map((v) => v.applicationId),
  );

  const reviewEmails = await db
    .select({ id: emailEvents.id })
    .from(emailEvents)
    .where(inArray(emailEvents.matchState, ["needs_review", "unmatched"]));

  const ms = (v: number | Date | null | undefined): number | null =>
    v == null ? null : new Date(v).getTime();

  return {
    apps: rows.map((r) => ({
      id: r.id,
      company: r.company,
      roleTitle: r.roleTitle,
      status: r.status as ApplicationStatus,
      variant: r.variant,
      atsScore: r.atsScore,
      channel: r.referralSource,
      createdAt: ms(r.createdAt)!,
      updatedAt: ms(r.updatedAt)!,
      appliedAt: ms(r.appliedAt),
      qaBlocked: qaBlockedAppIds.has(r.id) && r.status === "tailored",
    })),
    emailsToReview: reviewEmails.length,
    ghostThresholdDays: await getGhostThresholdDays(),
  };
}
