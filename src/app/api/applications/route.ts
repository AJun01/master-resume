import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { applications } from "@/lib/db/schema";
import { currentUserId } from "@/lib/auth/current-user";

export const runtime = "nodejs";

/** List all applications, newest first. */
export async function GET() {
  const uid = await currentUserId();
  const rows = await db
    .select()
    .from(applications)
    .where(eq(applications.userId, uid))
    .orderBy(desc(applications.updatedAt));
  return NextResponse.json({ applications: rows });
}
