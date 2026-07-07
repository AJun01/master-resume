import Link from "next/link";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { applications, emailEvents, TERMINAL_STATUSES } from "@/lib/db/schema";
import type { ApplicationStatus } from "@/lib/db/schema";
import { currentUserId } from "@/lib/auth/current-user";
import { EmailTriage } from "@/components/emails/EmailTriage";

export const dynamic = "force-dynamic";

export default async function EmailsPage() {
  const uid = await currentUserId();
  const [emails, apps] = await Promise.all([
    db
      .select()
      .from(emailEvents)
      .where(
        and(
          inArray(emailEvents.matchState, ["needs_review", "unmatched"]),
          eq(emailEvents.userId, uid),
        ),
      )
      .orderBy(desc(emailEvents.receivedAt)),
    db
      .select()
      .from(applications)
      .where(eq(applications.userId, uid))
      .orderBy(desc(applications.updatedAt)),
  ]);

  const activeApps = apps
    .filter((a) => !TERMINAL_STATUSES.includes(a.status as ApplicationStatus))
    .map((a) => ({ id: a.id, company: a.company, roleTitle: a.roleTitle }));

  return (
    <div className="mx-auto max-w-3xl px-6 py-8">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-lg font-semibold">Emails to review</h1>
        <Link href="/" className="text-xs text-muted hover:underline">
          ← Board
        </Link>
      </div>

      {emails.length === 0 ? (
        <div className="rounded-md border border-line bg-surface p-10 text-center text-sm text-muted">
          No emails need review. Run a Gmail sync from the board.
        </div>
      ) : (
        <div className="space-y-3">
          {emails.map((e) => (
            <EmailTriage
              key={e.id}
              email={{
                id: e.id,
                subject: e.subject,
                sender: e.sender,
                parsedCompany: e.parsedCompany,
                parsedStatus: e.parsedStatus,
                confidence: e.confidence,
              }}
              apps={activeApps}
            />
          ))}
        </div>
      )}
    </div>
  );
}
