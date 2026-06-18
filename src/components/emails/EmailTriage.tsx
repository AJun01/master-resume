"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { APPLICATION_STATUSES } from "@/lib/db/schema";
import { STATUS_META } from "@/lib/applications/status-meta";

interface EmailRow {
  id: string;
  subject: string | null;
  sender: string | null;
  parsedCompany: string | null;
  parsedStatus: string | null;
  confidence: number | null;
}

interface AppOption {
  id: string;
  company: string;
  roleTitle: string;
}

export function EmailTriage({
  email,
  apps,
}: {
  email: EmailRow;
  apps: AppOption[];
}) {
  const router = useRouter();
  const [appId, setAppId] = useState("");
  const [status, setStatus] = useState(email.parsedStatus ?? "applied");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function send(body: Record<string, unknown>) {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/emails/${email.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed");
      router.refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-md border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate font-medium">{email.subject}</div>
          <div className="truncate text-xs text-muted">{email.sender}</div>
          <div className="mt-1 text-xs">
            Parsed: <span className="font-medium">{email.parsedCompany || "?"}</span>{" "}
            → {email.parsedStatus}{" "}
            {email.confidence != null && (
              <span className="text-muted">
                ({Math.round(email.confidence * 100)}%)
              </span>
            )}
          </div>
        </div>
        <button
          onClick={() => send({ ignore: true })}
          disabled={busy}
          className="shrink-0 rounded border border-line px-2 py-1 text-xs text-muted hover:bg-canvas"
        >
          Ignore
        </button>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <select
          value={appId}
          onChange={(e) => setAppId(e.target.value)}
          className="rounded border border-line bg-surface px-2 py-1 text-sm"
        >
          <option value="">Link to application…</option>
          {apps.map((a) => (
            <option key={a.id} value={a.id}>
              {a.company} · {a.roleTitle}
            </option>
          ))}
        </select>
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="rounded border border-line bg-surface px-2 py-1 text-sm"
        >
          {APPLICATION_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_META[s].label}
            </option>
          ))}
        </select>
        <button
          onClick={() =>
            send({ applicationId: appId, applyStatus: status })
          }
          disabled={busy || !appId}
          className="rounded bg-accent px-3 py-1 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
        >
          Link &amp; apply status
        </button>
        {err && <span className="text-xs text-danger">{err}</span>}
      </div>
    </div>
  );
}
