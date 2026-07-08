import { currentUserId } from "@/lib/auth/current-user";
import { usesLocalDir } from "@/lib/profile/store";
import { ProfileEditor } from "@/components/account/ProfileEditor";

export const dynamic = "force-dynamic";

export default async function AccountPage() {
  const uid = await currentUserId();
  const source = usesLocalDir(uid) ? "directory" : "database";

  return (
    <div className="mx-auto max-w-4xl px-6 py-8">
      <div className="mb-1 flex items-center gap-3">
        <h1 className="text-lg font-semibold">Account</h1>
        <span className="rounded border border-line bg-surface px-2 py-0.5 font-mono text-[11px] text-muted">
          {source === "directory" ? "directory (profile/)" : "database"}
        </span>
      </div>
      {source === "directory" && (
        <p className="mb-4 text-xs text-muted">
          Your local <span className="font-mono">profile/</span> folder is the
          source of truth — edits saved here write directly to those files.
        </p>
      )}
      <div className="mt-4">
        <ProfileEditor />
      </div>
    </div>
  );
}
