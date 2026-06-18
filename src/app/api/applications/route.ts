import { NextResponse } from "next/server";
import { desc } from "drizzle-orm";
import { db } from "@/lib/db";
import { applications } from "@/lib/db/schema";

export const runtime = "nodejs";

/** List all applications, newest first. */
export async function GET() {
  const rows = await db
    .select()
    .from(applications)
    .orderBy(desc(applications.updatedAt));
  return NextResponse.json({ applications: rows });
}
