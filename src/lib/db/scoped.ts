import { and, eq } from "drizzle-orm";
import { db } from "./index";
import { applications, resumeVersions } from "./schema";
import type { Application, ResumeVersion } from "./schema";
import { currentUserId } from "../auth/current-user";

/**
 * User-scoped entity lookups (roadmap P1 query scoping). Every route that
 * receives an entity id from the client MUST resolve it through one of these
 * so a guessed/leaked id can never cross a tenant boundary. Child tables
 * (jd_analyses, status_events, …) may then be queried by the returned
 * entity's id — ownership is transitive through the parent.
 */

export async function ownedApplication(id: string): Promise<Application | null> {
  const uid = await currentUserId();
  const rows = await db
    .select()
    .from(applications)
    .where(and(eq(applications.id, id), eq(applications.userId, uid)))
    .limit(1);
  return rows[0] ?? null;
}

export async function ownedResumeVersion(
  id: string,
): Promise<{ version: ResumeVersion; app: Application } | null> {
  const uid = await currentUserId();
  const rows = await db
    .select({ version: resumeVersions, app: applications })
    .from(resumeVersions)
    .innerJoin(applications, eq(resumeVersions.applicationId, applications.id))
    .where(and(eq(resumeVersions.id, id), eq(applications.userId, uid)))
    .limit(1);
  return rows[0] ?? null;
}
