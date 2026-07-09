"use client";

import { useCallback, useEffect, useState } from "react";

interface PlanCard {
  id: string;
  label: string;
  priceUsd: number;
  runs: number;
  costUsd: number;
  configured: boolean;
}
interface BillingData {
  billingEnabled: boolean;
  plan: string;
  plans: PlanCard[];
  usage: { runs: number; costUsd: number; inputTokens: number; outputTokens: number };
  limits: { runs: number; costUsd: number };
}

const limitText = (n: number, unit: string) =>
  n > 0 ? `${n} ${unit}/mo` : `unlimited ${unit}`;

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

  async function upgrade(plan: string) {
    setBusy(plan);
    try {
      const res = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Checkout failed");
      if (d.url) window.location.href = d.url;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Checkout failed");
      setBusy(null);
    }
  }

  async function manage() {
    setBusy("portal");
    try {
      const res = await fetch("/api/billing/portal", { method: "POST" });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Could not open portal");
      if (d.url) window.location.href = d.url;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not open portal");
      setBusy(null);
    }
  }

  return (
    <div className="mx-auto max-w-3xl px-6 py-10">
      <h1 className="text-lg font-semibold">Billing &amp; plan</h1>

      {error && (
        <div className="mt-4 rounded border-l-2 border-danger bg-danger/5 px-3 py-2 text-sm text-danger">
          {error}
        </div>
      )}

      {!data ? (
        <p className="mt-4 text-sm text-muted">Loading…</p>
      ) : !data.billingEnabled ? (
        <div className="mt-4 rounded-md border border-line bg-surface p-5 text-sm text-muted">
          Billing is not enabled on this instance — you&apos;re on the{" "}
          <span className="font-medium text-ink">local (unlimited)</span> plan
          with no usage limits. Set <code>STRIPE_SECRET_KEY</code> and{" "}
          <code>STRIPE_PRICE_PRO</code> to turn on plans.
        </div>
      ) : (
        <>
          <div className="mt-4 rounded-md border border-line bg-surface px-4 py-3 text-sm">
            <span className="text-muted">Current plan:</span>{" "}
            <span className="font-medium text-ink">{data.plan}</span>
            <span className="text-muted">
              {" "}
              · this month {data.usage.runs} runs · $
              {data.usage.costUsd.toFixed(2)} ·{" "}
              {limitText(data.limits.runs, "runs")},{" "}
              {data.limits.costUsd > 0
                ? `$${data.limits.costUsd}/mo`
                : "unlimited $"}
            </span>
            <button
              onClick={manage}
              disabled={busy === "portal"}
              className="ml-3 rounded border border-line px-2.5 py-1 text-xs hover:bg-canvas disabled:opacity-50"
            >
              {busy === "portal" ? "Opening…" : "Manage billing"}
            </button>
          </div>

          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            {data.plans.map((p) => (
              <div
                key={p.id}
                className="rounded-md border border-line bg-surface p-5"
              >
                <div className="flex items-baseline justify-between">
                  <h2 className="text-sm font-semibold text-ink">{p.label}</h2>
                  <span className="text-sm text-muted">
                    {p.priceUsd > 0 ? `$${p.priceUsd}/mo` : "Free"}
                  </span>
                </div>
                <p className="mt-2 text-xs text-muted">
                  {limitText(p.runs, "runs")} ·{" "}
                  {p.costUsd > 0 ? `$${p.costUsd} spend/mo` : "unlimited spend"}
                </p>
                <button
                  onClick={() => upgrade(p.id)}
                  disabled={
                    !p.configured || busy === p.id || data.plan === p.id
                  }
                  className="mt-4 w-full rounded bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
                >
                  {data.plan === p.id
                    ? "Current plan"
                    : !p.configured
                      ? "Unavailable (no price id)"
                      : busy === p.id
                        ? "Redirecting…"
                        : `Upgrade to ${p.label}`}
                </button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
