import { db } from "../db";
import { applications, statusEvents } from "../db/schema";
import type { ApplicationStatus } from "../db/schema";
import { eq } from "drizzle-orm";
import { newId } from "../util/id";

export { STATUS_META, FUNNEL_ORDER } from "./status-meta";

/**
 * Transition an application's status, recording a status_event for the
 * timeline. Sets applied_at on first transition into "applied".
 */
export async function transitionStatus(opts: {
  applicationId: string;
  toStatus: ApplicationStatus;
  source?: "manual" | "gmail" | "system";
  note?: string;
}): Promise<void> {
  const rows = await db
    .select()
    .from(applications)
    .where(eq(applications.id, opts.applicationId))
    .limit(1);
  if (!rows.length) throw new Error("Application not found");
  const app = rows[0];
  const from = app.status as ApplicationStatus;
  if (from === opts.toStatus) return;

  const patch: Partial<typeof applications.$inferInsert> = {
    status: opts.toStatus,
    updatedAt: new Date(),
  };
  if (opts.toStatus === "applied" && !app.appliedAt) {
    patch.appliedAt = new Date();
  }
  if (opts.toStatus === "ghosted" && !app.ghostedAt) {
    patch.ghostedAt = new Date();
  }

  await db
    .update(applications)
    .set(patch)
    .where(eq(applications.id, opts.applicationId));

  await db.insert(statusEvents).values({
    id: newId("se"),
    applicationId: opts.applicationId,
    fromStatus: from,
    toStatus: opts.toStatus,
    source: opts.source ?? "manual",
    note: opts.note,
  });
}
