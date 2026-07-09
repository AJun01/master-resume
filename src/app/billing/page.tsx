"use client";

import { useCallback, useEffect, useState } from "react";

interface Pack {
  id: string;
  label: string;
  credits: number;
  priceUsd: number;
}
interface LedgerEntry {
  id: string;
  kind: string;
  credits: number;
  note: string | null;
  createdAt: string;
}
interface BillingData {
  billingEnabled: boolean;
  creditsPerRun: number;
  canAfford: boolean;
  balance?: { available: number; settled: number; held: number };
  packs?: Pack[];
  ledger?: LedgerEntry[];
  usage?: { runs: number; costUsd: number; inputTokens: number; outputTokens: number };
}

const KIND_LABEL: Record<string, string> = {
  signup_grant: "Welcome credits",
  purchase: "Purchase",
  debit: "Tailor run",
  adjustment: "Adjustment",
};

export default function BillingPage() {
  const [data, setData] = useState<BillingData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/billing");
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Failed to load billing");
      setData(d);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load billing");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function buy(pack: string) {
    setBusy(pack);
    try {
      const res = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pack }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Checkout failed");
      if (d.url) window.location.href = d.url;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Checkout failed");
      setBusy(null);
    }
  }

  return (
    <div className="mx-auto max-w-3xl px-6 py-10">
      <h1 className="text-lg font-semibold">Billing &amp; credits</h1>

      {error && (
        <div className="mt-4 rounded border-l-2 border-danger bg-danger/5 px-3 py-2 text-sm text-danger">
          {error}
        </div>
      )}

      {!data ? (
        <p className="mt-4 text-sm text-muted">Loading…</p>
      ) : !data.billingEnabled ? (
        <div className="mt-4 rounded-md border border-line bg-surface p-5 text-sm text-muted">
          Billing is not enabled on this instance — tailor runs are{" "}
          <span className="font-medium text-ink">unlimited</span> and free of
          charge. Set <code>STRIPE_SECRET_KEY</code> and{" "}
          <code>STRIPE_PRICE_PACK_*</code> to turn on prepaid credits.
        </div>
      ) : (
        <>
          <div className="mt-4 rounded-md border border-line bg-surface px-4 py-3 text-sm">
            <span className="text-muted">Balance:</span>{" "}
            <span className="text-base font-semibold text-ink">
              {data.balance?.available ?? 0}
            </span>{" "}
            <span className="text-muted">
              credit{(data.balance?.available ?? 0) === 1 ? "" : "s"}
              {(data.balance?.held ?? 0) > 0 &&
                ` (${data.balance?.held} held by running jobs)`}{" "}
              · a tailor run costs {data.creditsPerRun}
            </span>
            {!data.canAfford && (
              <div className="mt-1 text-xs text-danger">
                Not enough credits for a run — buy a pack below.
              </div>
            )}
          </div>

          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            {(data.packs ?? []).map((p) => (
              <div
                key={p.id}
                className="rounded-md border border-line bg-surface p-5"
              >
                <div className="flex items-baseline justify-between">
                  <h2 className="text-sm font-semibold text-ink">{p.label}</h2>
                  <span className="text-sm text-muted">${p.priceUsd}</span>
                </div>
                <p className="mt-2 text-xs text-muted">
                  {p.credits} tailor runs · one-time purchase, never expires
                </p>
                <button
                  onClick={() => buy(p.id)}
                  disabled={busy === p.id}
                  className="mt-4 w-full rounded bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
                >
                  {busy === p.id ? "Redirecting…" : `Buy ${p.label}`}
                </button>
              </div>
            ))}
            {(data.packs ?? []).length === 0 && (
              <p className="text-sm text-muted">
                No credit packs configured (missing STRIPE_PRICE_PACK_*).
              </p>
            )}
          </div>

          {(data.ledger ?? []).length > 0 && (
            <div className="mt-8">
              <h2 className="text-sm font-medium text-ink">Recent activity</h2>
              <div className="mt-2 overflow-hidden rounded-md border border-line">
                <table className="w-full text-sm">
                  <thead className="bg-surface text-left text-xs text-muted">
                    <tr>
                      <th className="px-3 py-2 font-medium">Date</th>
                      <th className="px-3 py-2 font-medium">What</th>
                      <th className="px-3 py-2 font-medium text-right">Credits</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data.ledger ?? []).map((l) => (
                      <tr key={l.id} className="border-t border-line">
                        <td className="px-3 py-2 text-muted">
                          {new Date(l.createdAt).toLocaleDateString()}
                        </td>
                        <td className="px-3 py-2">
                          {KIND_LABEL[l.kind] ?? l.kind}
                          {l.note && l.note !== KIND_LABEL[l.kind] ? (
                            <span className="text-xs text-muted"> · {l.note}</span>
                          ) : null}
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-medium ${
                            l.credits < 0 ? "text-danger" : "text-emerald-600"
                          }`}
                        >
                          {l.credits > 0 ? `+${l.credits}` : l.credits}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
