"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  FUNNEL_ORDER,
  STATUS_META,
  type ApplicationStatus,
} from "@/lib/applications/status-meta";
import type { MonitorApp, MonitorData } from "@/lib/applications/analytics";

/* ---------------------------------- utils --------------------------------- */

type Group = "pre" | "applied" | "interview" | "terminal";
type Timeframe = "all" | "30" | "7";

const DAY = 1000 * 60 * 60 * 24;

const CHANNEL_LABEL: Record<string, string> = {
  referral: "Referral",
  recruiter: "Recruiter",
  direct: "Direct apply",
  linkedin_easy_apply: "LinkedIn Easy Apply",
};
const CHANNEL_SHORT: Record<string, string> = {
  referral: "referral",
  recruiter: "recruiter",
  direct: "direct",
  linkedin_easy_apply: "li-easy",
};

/** Cumulative funnel: an app counts toward every stage up to its furthest. */
function furthestIndex(status: ApplicationStatus): number {
  const idx = FUNNEL_ORDER.indexOf(status);
  if (idx !== -1) return idx;
  if (["rejected", "ghosted", "withdrawn"].includes(status)) {
    return FUNNEL_ORDER.indexOf("applied");
  }
  return 0;
}

function groupOf(status: ApplicationStatus): Group {
  return STATUS_META[status]?.group ?? "pre";
}

function convClass(rate: number): string {
  return rate >= 0.6 ? "text-accent" : rate >= 0.4 ? "text-warn" : "text-danger";
}

function convBar(rate: number): string {
  return rate >= 0.6 ? "#2c5530" : rate >= 0.4 ? "#9a6a00" : "#9b2c2c";
}

function atsClass(score: number | null): string {
  if (score == null) return "text-muted";
  if (score >= 70) return "text-accent";
  if (score >= 50) return "text-warn";
  return "text-danger";
}

function daysAgo(ts: number): number {
  return Math.floor((Date.now() - ts) / DAY);
}

function fmtAge(ts: number): string {
  const d = daysAgo(ts);
  return d <= 0 ? "today" : `${d}d`;
}

/* --------------------------------- board ---------------------------------- */

export function MonitorBoard({ data }: { data: MonitorData }) {
  const [tf, setTf] = useState<Timeframe>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | Group>("all");
  const [channelFilter, setChannelFilter] = useState<string | null>(null);

  const view = useMemo(() => {
    const tfDays = tf === "7" ? 7 : tf === "30" ? 30 : Infinity;
    const apps = data.apps.filter((a) => daysAgo(a.createdAt) <= tfDays);

    const total = apps.length;
    const counts = FUNNEL_ORDER.map(
      (_, i) => apps.filter((a) => furthestIndex(a.status) >= i).length,
    );
    const applied = counts[FUNNEL_ORDER.indexOf("applied")] ?? 0;
    const interviews = apps.filter(
      (a) => furthestIndex(a.status) >= FUNNEL_ORDER.indexOf("screening"),
    ).length;
    const offers = apps.filter((a) => a.status === "offer").length;
    const intRate = applied ? interviews / applied : 0;
    const e2e = applied ? offers / applied : 0;

    // Daily applied counts across FULL history (deliberately not tf-filtered:
    // the chart shows the whole journey, first application → today).
    const appliedIdx = FUNNEL_ORDER.indexOf("applied");
    const dayKey = (t: number) => new Date(t).toISOString().slice(0, 10);
    const appliedDates = data.apps
      .map((a) =>
        a.appliedAt ?? (furthestIndex(a.status) >= appliedIdx ? a.createdAt : null),
      )
      .filter((t): t is number => t != null);
    const appliedSeries: { date: string; count: number }[] = [];
    if (appliedDates.length) {
      const countByDay = new Map<string, number>();
      for (const t of appliedDates) {
        const k = dayKey(t);
        countByDay.set(k, (countByDay.get(k) ?? 0) + 1);
      }
      const end = dayKey(Date.now());
      for (
        let t = new Date(dayKey(Math.min(...appliedDates))).getTime();
        dayKey(t) <= end;
        t += DAY
      ) {
        const k = dayKey(t);
        appliedSeries.push({ date: k, count: countByDay.get(k) ?? 0 });
      }
    }

    // Variant lift.
    const vstat = (variant: string) => {
      const s = apps.filter((a) => a.variant === variant);
      const ap = s.filter(
        (a) => furthestIndex(a.status) >= FUNNEL_ORDER.indexOf("applied"),
      ).length;
      const it = s.filter(
        (a) => furthestIndex(a.status) >= FUNNEL_ORDER.indexOf("screening"),
      ).length;
      return { n: s.length, rate: ap ? it / ap : 0 };
    };
    const tV = vstat("tailored");
    const bV = vstat("baseline");
    const lift = Math.round((tV.rate - bV.rate) * 100);

    // Channels, sorted by conversion.
    const channels = [...new Set(apps.map((a) => a.channel))]
      .map((key) => {
        const s = apps.filter((a) => a.channel === key);
        const ap = s.filter(
          (a) => furthestIndex(a.status) >= FUNNEL_ORDER.indexOf("applied"),
        ).length;
        const it = s.filter(
          (a) => furthestIndex(a.status) >= FUNNEL_ORDER.indexOf("screening"),
        ).length;
        return { key, total: s.length, rate: ap ? it / ap : 0 };
      })
      .sort((a, b) => b.rate - a.rate);

    // Attention queues.
    const qaBlocked = apps.filter((a) => a.qaBlocked);
    const notApplied = apps.filter(
      (a) =>
        ["tailored", "qa_passed", "ready_to_apply"].includes(a.status) &&
        daysAgo(a.createdAt) > 7,
    );
    // Warn BEFORE the auto-sweep flips applied → ghosted at the threshold.
    const ghostRiskDays = Math.max(7, data.ghostThresholdDays - 7);
    const ghostRisk = apps.filter(
      (a) =>
        a.status === "applied" &&
        a.appliedAt != null &&
        daysAgo(a.appliedAt) > ghostRiskDays,
    );
    const needsTotal =
      qaBlocked.length + notApplied.length + ghostRisk.length + data.emailsToReview;

    // Sparkline: 12 weekly buckets (all apps, not tf-filtered).
    const weeks = 12;
    const buckets = new Array<number>(weeks).fill(0);
    data.apps.forEach((a) => {
      const w = Math.floor(daysAgo(a.createdAt) / 7);
      if (w >= 0 && w < weeks) buckets[w]++;
    });
    const maxB = Math.max(...buckets, 1);
    const spark = buckets
      .slice()
      .reverse()
      .map((v) => 4 + Math.round((v / maxB) * 20));

    const totalDelta = apps.filter((a) => daysAgo(a.createdAt) <= 7).length;

    // Journey stats for the resolve card (full history, not tf-filtered).
    const firstTs = data.apps.length
      ? Math.min(...data.apps.map((a) => a.createdAt))
      : null;
    const searchDay = firstTs != null ? daysAgo(firstTs) + 1 : null;
    const allApplied = data.apps.filter(
      (a) => furthestIndex(a.status) >= appliedIdx,
    ).length;

    // Recent table.
    const grpCount = (g: Group) => apps.filter((a) => groupOf(a.status) === g).length;
    let rec = apps.slice().sort((a, b) => b.updatedAt - a.updatedAt);
    if (statusFilter !== "all") rec = rec.filter((a) => groupOf(a.status) === statusFilter);
    if (channelFilter) rec = rec.filter((a) => a.channel === channelFilter);

    return {
      apps,
      total,
      applied,
      interviews,
      offers,
      intRate,
      e2e,
      appliedSeries,
      tV,
      bV,
      lift,
      channels,
      qaBlocked,
      notApplied,
      ghostRisk,
      ghostRiskDays,
      needsTotal,
      spark,
      totalDelta,
      searchDay,
      allApplied,
      grpCount,
      recent: rec.slice(0, 10),
      recentTotal: rec.length,
    };
  }, [data, tf, statusFilter, channelFilter]);

  const maxChanRate = Math.max(...view.channels.map((c) => c.rate), 0.01);
  const maxVRate = Math.max(view.tV.rate, view.bV.rate, 0.01);

  const mono = "font-mono";
  const card = "rounded-[5px] border border-line bg-surface";
  const cardLabel = `${mono} text-[10px] uppercase tracking-[.09em] text-muted`;

  return (
    <div className="mx-auto max-w-[1280px] px-5 pb-11 pt-[18px]">
      {/* page header */}
      <div className="mb-3.5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className={`${mono} text-[11px] uppercase tracking-[.13em] text-muted`}>
            Monitor
          </div>
          <h1 className="mt-[3px] text-[21px] font-semibold tracking-[-.01em]">
            Application pipeline
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex overflow-hidden rounded-[5px] border border-line">
            {(["all", "30", "7"] as const).map((key, i) => (
              <button
                key={key}
                onClick={() => setTf(key)}
                className={`${mono} px-[13px] py-1.5 text-[11px] tracking-[.06em] ${
                  i > 0 ? "border-l border-line" : ""
                } ${tf === key ? "bg-accent text-white" : "bg-surface text-muted hover:text-ink"}`}
              >
                {key === "all" ? "ALL" : `${key}D`}
              </button>
            ))}
          </div>
          <a
            href="/api/backup"
            title="Download a JSON snapshot of all data"
            className="rounded-[5px] border border-line bg-surface px-[13px] py-[7px] text-[13px] hover:bg-canvas"
          >
            Download backup
          </a>
          <form action="/api/backup" method="post">
            <button
              type="submit"
              title="Save a binary backup to data/backups"
              className="rounded-[5px] border border-line bg-surface px-[13px] py-[7px] text-[13px] hover:bg-canvas"
            >
              Backup now
            </button>
          </form>
          <form action="/api/gmail/sync" method="post">
            <button
              type="submit"
              className="rounded-[5px] border border-line bg-surface px-[13px] py-[7px] text-[13px] hover:bg-canvas"
            >
              Sync Gmail
            </button>
          </form>
          <Link
            href="/tailor"
            className="rounded-[5px] bg-accent px-[14px] py-[7px] text-[13px] font-medium text-white hover:bg-accent-hover"
          >
            New Tailor
          </Link>
        </div>
      </div>

      {/* KPI cards */}
      <div className="mb-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6">
        <div className={`${card} min-h-[82px] px-[13px] py-[11px]`}>
          <div className={cardLabel}>Total apps</div>
          <div className="mt-2 flex items-end justify-between gap-2">
            <div>
              <span className={`${mono} text-[25px] font-semibold leading-none`}>
                {view.total}
              </span>
              <div className={`${mono} mt-0.5 text-[11px] text-accent`}>
                +{view.totalDelta} · 7d
              </div>
            </div>
            <div className="flex h-[26px] items-end gap-[2px]">
              {view.spark.map((h, i) => (
                <div
                  key={i}
                  className="w-1 rounded-[1px] bg-accent/50"
                  style={{ height: `${h}px` }}
                />
              ))}
            </div>
          </div>
        </div>

        <div className={`${card} min-h-[82px] px-[13px] py-[11px]`}>
          <div className={cardLabel}>Applied</div>
          <div className={`${mono} mt-2 text-[25px] font-semibold`}>{view.applied}</div>
          <div className="mt-[3px] text-[11px] text-muted">
            {view.total ? `${Math.round((view.applied / view.total) * 100)}% of total` : "—"}
          </div>
        </div>

        <div className={`${card} min-h-[82px] px-[13px] py-[11px]`}>
          <div className={cardLabel}>Applied → screening</div>
          <div
            className={`${mono} mt-2 text-[25px] font-semibold ${convClass(view.intRate)}`}
          >
            {Math.round(view.intRate * 100)}%
          </div>
          <div className="mt-[3px] text-[11px] text-muted">
            {view.interviews} of {view.applied} applied heard back
          </div>
        </div>

        <div className={`${card} min-h-[82px] px-[13px] py-[11px]`}>
          <div className={cardLabel}>Tailored lift</div>
          <div className={`${mono} mt-2 text-[25px] font-semibold text-accent`}>
            {view.lift >= 0 ? "+" : ""}
            {view.lift} <span className="text-[13px] text-muted">pts</span>
          </div>
          <div className="mt-1.5 flex flex-col gap-[3px]">
            <div
              className="h-[5px] rounded-[3px] bg-accent"
              style={{ width: `${(view.tV.rate / maxVRate) * 100}%` }}
            />
            <div
              className="h-[5px] rounded-[3px] bg-[#c3bba9]"
              style={{ width: `${(view.bV.rate / maxVRate) * 100}%` }}
            />
          </div>
        </div>

        <div className={`${card} min-h-[82px] px-[13px] py-[11px]`}>
          <div className={cardLabel}>Offers</div>
          <div className={`${mono} mt-2 text-[25px] font-semibold`}>{view.offers}</div>
          <div className="mt-[3px] text-[11px] text-muted">
            {Math.round(view.e2e * 100)}% end-to-end
          </div>
        </div>

        <div className={`${card} min-h-[82px] px-[13px] py-[11px]`}>
          <div className={cardLabel}>Needs action</div>
          <div
            className={`${mono} mt-2 text-[25px] font-semibold ${
              view.needsTotal > 0 ? "text-danger" : "text-accent"
            }`}
          >
            {view.needsTotal}
          </div>
          <div className="mt-[3px] text-[11px] text-muted">qa · stale · ghost · mail</div>
        </div>
      </div>

      {/* main grid */}
      {/* columns stretch to equal height so the resolve card can fill the
          right column down to the left column's bottom edge */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[1fr_318px]">
        <div className="flex flex-col gap-3">
          {/* applications per day */}
          <section className={`${card} px-4 py-3.5`}>
            <div className="flex items-center justify-between gap-3">
              <span className={cardLabel}>Applications per day</span>
              <span className={`${mono} text-[11px] text-muted`}>
                {view.appliedSeries.reduce((s, d) => s + d.count, 0)} applied since{" "}
                {view.appliedSeries[0]?.date ?? "—"}
              </span>
            </div>
            <DailyAppliedChart series={view.appliedSeries} />
          </section>

          {/* tailored vs baseline */}
          <section className={`${card} px-4 py-3.5`}>
            <span className={cardLabel}>Tailored vs baseline · interview rate</span>
            <div className="mt-[11px] flex flex-col gap-[9px]">
              <div className="flex items-center gap-2.5">
                <span className="w-[88px] flex-none text-xs">Tailored</span>
                <div className="h-4 flex-1 overflow-hidden rounded-[3px] bg-[#f1efe9]">
                  <div
                    className="h-4 rounded-[3px] bg-accent"
                    style={{ width: `${(view.tV.rate / maxVRate) * 100}%` }}
                  />
                </div>
                <span className={`${mono} w-11 text-right text-[13px] font-semibold text-accent`}>
                  {Math.round(view.tV.rate * 100)}%
                </span>
              </div>
              <div className="flex items-center gap-2.5">
                <span className="w-[88px] flex-none text-xs text-muted">Baseline</span>
                <div className="h-4 flex-1 overflow-hidden rounded-[3px] bg-[#f1efe9]">
                  <div
                    className="h-4 rounded-[3px] bg-[#c3bba9]"
                    style={{ width: `${(view.bV.rate / maxVRate) * 100}%` }}
                  />
                </div>
                <span className={`${mono} w-11 text-right text-[13px] font-semibold text-muted`}>
                  {Math.round(view.bV.rate * 100)}%
                </span>
              </div>
            </div>
            <div className="mt-2.5 text-[11.5px] text-muted">
              {view.lift >= 0 ? "+" : ""}
              {view.lift} pts from conservative micro-tuning · {view.tV.n} tailored /{" "}
              {view.bV.n} baseline control
            </div>
          </section>

          {/* channels */}
          <section className={`${card} px-4 py-3.5`}>
            <div className="flex items-center justify-between gap-3">
              <span className={cardLabel}>Channel conversion</span>
              <span className={`${mono} text-[11px] text-[#9b9890]`}>
                sorted by rate · click to filter
              </span>
            </div>
            <div className="mt-[11px] flex flex-col gap-1.5">
              {view.channels.map((c) => (
                <button
                  key={c.key}
                  onClick={() =>
                    setChannelFilter((cur) => (cur === c.key ? null : c.key))
                  }
                  className={`-mx-1.5 flex w-[calc(100%+12px)] items-center gap-2.5 rounded px-1.5 py-1 text-left hover:bg-[#faf9f6] ${
                    channelFilter === c.key ? "bg-accent/5" : ""
                  }`}
                >
                  <span className="w-[150px] flex-none text-[12.5px]">
                    {CHANNEL_LABEL[c.key] ?? c.key}
                  </span>
                  <span className={`${mono} w-[46px] flex-none text-[11px] text-[#9b9890]`}>
                    {c.total} app
                  </span>
                  <div className="h-3.5 flex-1 overflow-hidden rounded-[3px] bg-[#f1efe9]">
                    <div
                      className="h-3.5 rounded-[3px]"
                      style={{
                        width: `${(c.rate / maxChanRate) * 100}%`,
                        background: convBar(c.rate),
                      }}
                    />
                  </div>
                  <span
                    className={`${mono} w-[38px] flex-none text-right text-xs font-semibold ${convClass(c.rate)}`}
                  >
                    {Math.round(c.rate * 100)}%
                  </span>
                </button>
              ))}
            </div>
          </section>
        </div>

        {/* right column */}
        <div className="flex flex-col gap-3">
        {/* needs attention */}
        <section className={`${card} px-4 py-3.5`}>
          <div className="flex items-center justify-between gap-3">
            <span className={cardLabel}>Needs attention</span>
            <span className={`${mono} text-[11px] text-danger`}>{view.needsTotal}</span>
          </div>
          <div className="mt-[11px] flex flex-col gap-[13px]">
            <AttentionGroup
              title="QA blocked"
              tone="danger"
              items={view.qaBlocked.map((a) => ({ app: a, meta: "qa" }))}
            />
            <AttentionGroup
              title="Tailored, not applied >7d"
              tone="warn"
              items={view.notApplied.map((a) => ({
                app: a,
                meta: `${daysAgo(a.createdAt)}d`,
              }))}
            />
            <AttentionGroup
              title={`Ghost risk >${view.ghostRiskDays}d (auto-ghosts at ${data.ghostThresholdDays}d)`}
              tone="warn"
              items={view.ghostRisk.map((a) => ({
                app: a,
                meta: `${daysAgo(a.appliedAt!)}d`,
              }))}
            />
            {data.emailsToReview > 0 && (
              <Link
                href="/emails"
                className="block rounded border border-warn/40 bg-warn/5 px-[11px] py-[9px] hover:bg-warn/10"
              >
                <div className={`${mono} text-[11px] text-warn`}>
                  {data.emailsToReview} email{data.emailsToReview > 1 ? "s" : ""} to review
                </div>
                <div className="mt-0.5 text-[11px] text-muted">
                  Low-confidence / unmatched recruiting mail → triage
                </div>
              </Link>
            )}
          </div>
        </section>

        <ResolveCard
          searchDay={view.searchDay}
          totalApplied={view.allApplied}
        />
        </div>
      </div>

      {/* recent applications */}
      <section className={`${card} mt-3 overflow-hidden`}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-3.5 py-[11px]">
          <span className={cardLabel}>Recent applications</span>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["all", "ALL", view.apps.length],
                ["pre", "PRE", view.grpCount("pre")],
                ["applied", "APPLIED", view.grpCount("applied")],
                ["interview", "INTERVIEW", view.grpCount("interview")],
                ["terminal", "CLOSED", view.grpCount("terminal")],
              ] as const
            ).map(([key, label, count]) => (
              <button
                key={key}
                onClick={() => setStatusFilter(key as "all" | Group)}
                className={`${mono} rounded px-[9px] py-1 text-[10px] tracking-[.05em] ${
                  statusFilter === key
                    ? "border border-ink bg-ink text-white"
                    : "border border-line bg-surface text-muted hover:text-ink"
                }`}
              >
                {label} {count}
              </button>
            ))}
          </div>
        </div>
        <div
          className={`${mono} grid grid-cols-[1.3fr_1.6fr_54px_116px_100px_60px] border-b border-[#f0eee9] px-3.5 py-[7px] text-[10px] uppercase tracking-[.06em] text-[#9b9890]`}
        >
          <span>Company</span>
          <span>Role</span>
          <span className="text-right">ATS</span>
          <span className="pl-3">Status</span>
          <span>Source</span>
          <span className="text-right">Upd</span>
        </div>
        {view.recent.map((a) => (
          <Link
            key={a.id}
            href={`/applications/${a.id}`}
            className="grid grid-cols-[1.3fr_1.6fr_54px_116px_100px_60px] items-center border-b border-[#f0eee9] px-3.5 py-2 text-[12.5px] hover:bg-[#faf9f6]"
          >
            <span className="truncate pr-2 font-semibold">{a.company}</span>
            <span className="truncate pr-2 text-muted">{a.roleTitle}</span>
            <span className={`${mono} text-right text-xs ${atsClass(a.atsScore)}`}>
              {a.atsScore ?? "—"}
            </span>
            <span className="pl-3">
              <StatusChip status={a.status} />
            </span>
            <span className={`${mono} text-[11px] text-[#9b9890]`}>
              {CHANNEL_SHORT[a.channel] ?? a.channel}
            </span>
            <span className={`${mono} text-right text-[11px] text-[#9b9890]`}>
              {fmtAge(a.updatedAt)}
            </span>
          </Link>
        ))}
        <div className={`${mono} px-3.5 py-[9px] text-[10px] text-[#b3afa4]`}>
          showing {view.recent.length} of {view.recentTotal} ·{" "}
          {statusFilter === "all" ? "all stages" : statusFilter} ·{" "}
          {channelFilter ? CHANNEL_LABEL[channelFilter] ?? channelFilter : "all channels"}
        </div>
      </section>
    </div>
  );
}

/* ------------------------------- sub-pieces ------------------------------- */

/**
 * The resolve card. A curated quote on persistence/patience, rotated
 * deterministically by DATE (same quote all day — a daily mantra, not a slot
 * machine), with a hover-revealed shuffle for restless days. The footer pins
 * the abstraction to the user's real journey: day N of the search, M sent.
 */
const RESOLVE_QUOTES: { text: string; by: string }[] = [
  { text: "It does not matter how slowly you go as long as you do not stop.", by: "Confucius" },
  { text: "Ever tried. Ever failed. No matter. Try again. Fail again. Fail better.", by: "Samuel Beckett" },
  { text: "Nothing in this world can take the place of persistence.", by: "Calvin Coolidge" },
  { text: "Patience is bitter, but its fruit is sweet.", by: "Jean-Jacques Rousseau" },
  { text: "Fall seven times, stand up eight.", by: "Japanese proverb" },
  { text: "The best way out is always through.", by: "Robert Frost" },
  { text: "Rivers know this: there is no hurry. We shall get there some day.", by: "A. A. Milne" },
  { text: "It always seems impossible until it's done.", by: "Nelson Mandela" },
  { text: "Energy and persistence conquer all things.", by: "Benjamin Franklin" },
  { text: "Perseverance is not a long race; it is many short races one after the other.", by: "Walter Elliot" },
  { text: "The two most powerful warriors are patience and time.", by: "Leo Tolstoy" },
  { text: "Great works are performed not by strength but by perseverance.", by: "Samuel Johnson" },
  { text: "A river cuts through rock not because of its power, but because of its persistence.", by: "James N. Watkins" },
  { text: "Success is the sum of small efforts, repeated day in and day out.", by: "Robert Collier" },
];

function ResolveCard({
  searchDay,
  totalApplied,
}: {
  searchDay: number | null;
  totalApplied: number;
}) {
  // Seeded by calendar day: today's quote is today's quote.
  const dailyIdx = Math.floor(Date.now() / 86_400_000) % RESOLVE_QUOTES.length;
  const [idx, setIdx] = useState(dailyIdx);
  const q = RESOLVE_QUOTES[idx];

  const shuffle = () =>
    setIdx((cur) => {
      let next = Math.floor(Math.random() * (RESOLVE_QUOTES.length - 1));
      if (next >= cur) next += 1; // always a different quote
      return next;
    });

  return (
    <section className="group relative flex flex-1 flex-col overflow-hidden rounded-[5px] border border-line bg-surface px-4 py-3.5">
      {/* oversized ornament anchors the card without adding ink */}
      <span
        aria-hidden
        className="pointer-events-none absolute left-1.5 top-1.5 select-none font-serif text-[64px] leading-[0.75] text-accent/10"
      >
        &ldquo;
      </span>

      <div className="relative flex items-center justify-between gap-3">
        <span className="font-mono text-[10px] uppercase tracking-[.09em] text-muted">
          Stay the course
        </span>
        <button
          onClick={shuffle}
          title="Another one"
          aria-label="Show another quote"
          className="rounded px-1 font-mono text-[11px] leading-none text-muted opacity-0 transition-opacity hover:text-accent focus:opacity-100 group-hover:opacity-100"
        >
          ↻
        </button>
      </div>

      {/* quote fills the card and centers vertically; footer pins to bottom */}
      <blockquote
        key={idx}
        className="relative flex flex-1 animate-fadeup flex-col justify-center py-3"
      >
        <p className="font-serif text-[15px] italic leading-relaxed text-ink">
          {q.text}
        </p>
        <footer className="mt-2 font-mono text-[10px] uppercase tracking-[.09em] text-muted">
          — {q.by}
        </footer>
      </blockquote>

      {searchDay != null && (
        <div className="flex items-center gap-2 border-t border-[#f0eee9] pt-2.5 font-mono text-[10px] tracking-[.06em] text-[#9b9890]">
          <span className="h-[5px] w-[5px] rounded-full bg-accent/60" />
          DAY {searchDay} OF THE SEARCH · {totalApplied} SENT
        </div>
      )}
    </section>
  );
}

/**
 * Zero-dependency SVG line chart: applications submitted per day, first
 * application → today. Labels live in HTML; the SVG stretches (its own
 * aspect ratio is not preserved) so strokes use non-scaling widths.
 * Hovering snaps a crosshair + tooltip to the nearest day.
 */
function DailyAppliedChart({
  series,
}: {
  series: { date: string; count: number }[];
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{
    idx: number;
    px: number;
    py: number;
  } | null>(null);

  if (series.length === 0) {
    return (
      <div className="mt-3 text-[11px] text-muted">
        Nothing applied yet — the chart starts with your first submitted application.
      </div>
    );
  }

  const W = 640;
  const H = 150;
  const PT = 10;
  const PB = 6;
  const max = Math.max(...series.map((s) => s.count), 1);
  const n = series.length;
  const x = (i: number) => (n === 1 ? W / 2 : (i / (n - 1)) * W);
  const y = (c: number) => PT + (1 - c / max) * (H - PT - PB);

  function onMove(e: React.MouseEvent) {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    const relX = e.clientX - rect.left;
    const idx = Math.max(
      0,
      Math.min(n - 1, Math.round((relX / rect.width) * (n - 1))),
    );
    setHover({
      idx,
      // snap the crosshair/tooltip to the data point, not the raw cursor
      px: (x(idx) / W) * rect.width,
      py: (y(series[idx].count) / H) * rect.height,
    });
  }

  const line = series
    .map((s, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(s.count).toFixed(1)}`)
    .join(" ");
  const area = `${line} L${W},${H - PB} L0,${H - PB} Z`;

  // A few integer gridlines (all of them when max is small).
  const step = max <= 6 ? 1 : Math.ceil(max / 4);
  const ticks: number[] = [];
  for (let v = step; v <= max; v += step) ticks.push(v);

  const mid = series[Math.floor((n - 1) / 2)];

  return (
    <div className="mt-3">
      <div
        ref={wrapRef}
        className="relative cursor-crosshair"
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      >
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="h-40 w-full"
          role="img"
          aria-label="Applications submitted per day"
        >
          {ticks.map((v) => (
            <line
              key={v}
              x1={0}
              x2={W}
              y1={y(v)}
              y2={y(v)}
              stroke="#f0eee9"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          <line
            x1={0}
            x2={W}
            y1={H - PB}
            y2={H - PB}
            stroke="#d4d0c8"
            vectorEffect="non-scaling-stroke"
          />
          <path d={area} fill="rgba(44,85,48,.08)" stroke="none" />
          <path
            d={line}
            fill="none"
            stroke="#2c5530"
            strokeWidth={1.5}
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
          />
          {series.map(
            (s, i) =>
              s.count > 0 && (
                <circle key={s.date} cx={x(i)} cy={y(s.count)} r={3} fill="#2c5530" />
              ),
          )}
          {hover && (
            <>
              <line
                x1={x(hover.idx)}
                x2={x(hover.idx)}
                y1={PT - 4}
                y2={H - PB}
                stroke="#9b9890"
                strokeDasharray="3 3"
                vectorEffect="non-scaling-stroke"
              />
              <circle
                cx={x(hover.idx)}
                cy={y(series[hover.idx].count)}
                r={4.5}
                fill="#2c5530"
                stroke="#ffffff"
                strokeWidth={1.5}
                vectorEffect="non-scaling-stroke"
              />
            </>
          )}
        </svg>
        {hover && (
          <div
            className="pointer-events-none absolute z-10 whitespace-nowrap rounded border border-line bg-surface px-2 py-1 font-mono text-[10px] shadow-sm"
            style={{
              left: `min(max(${hover.px}px - 50px, 0px), calc(100% - 110px))`,
              top: Math.max(hover.py - 34, 0),
            }}
          >
            {series[hover.idx].date} ·{" "}
            <span className="font-semibold text-accent">
              {series[hover.idx].count}
            </span>{" "}
            applied
          </div>
        )}
        <span className="absolute left-0 top-0 font-mono text-[10px] text-[#9b9890]">
          max {max}/day
        </span>
      </div>
      <div className="mt-1 flex justify-between font-mono text-[10px] text-[#9b9890]">
        <span>{series[0].date}</span>
        {n > 2 && <span>{mid.date}</span>}
        <span>today</span>
      </div>
    </div>
  );
}

const TONE = {
  danger: { dot: "bg-danger", text: "text-danger", border: "border-danger" },
  warn: { dot: "bg-warn", text: "text-warn", border: "border-warn" },
};

function AttentionGroup({
  title,
  tone,
  items,
}: {
  title: string;
  tone: "danger" | "warn";
  items: { app: MonitorApp; meta: string }[];
}) {
  const t = TONE[tone];
  return (
    <div>
      <div className="mb-[5px] flex items-center gap-[7px]">
        <span className={`h-1.5 w-1.5 flex-none rounded-full ${t.dot}`} />
        <span className="font-mono text-[10px] uppercase tracking-[.05em] text-muted">
          {title}
        </span>
        <span className={`ml-auto font-mono text-[10px] ${t.text}`}>{items.length}</span>
      </div>
      {items.length === 0 ? (
        <div className="pl-[13px] text-[11px] text-[#b3afa4]">All clear</div>
      ) : (
        <div className="flex flex-col gap-[3px]">
          {items.slice(0, 4).map(({ app, meta }) => (
            <Link
              key={app.id}
              href={`/applications/${app.id}`}
              className={`flex justify-between gap-2 rounded-r-[3px] border-l-2 ${t.border} bg-[#faf9f6] px-2 py-1 text-[11.5px] hover:bg-[#f1efe9]`}
            >
              <span className="truncate">
                {app.company} · {app.roleTitle}
              </span>
              <span className="flex-none font-mono text-[#9b9890]">{meta}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

function StatusChip({ status }: { status: ApplicationStatus }) {
  const meta = STATUS_META[status] ?? { label: status, group: "pre" as const };
  const cls = {
    pre: "bg-[#f1efe9] text-muted",
    applied: "bg-accent/10 text-accent",
    interview: "bg-warn/[.13] text-warn",
    terminal: "bg-danger/10 text-danger",
  }[meta.group];
  return (
    <span className={`rounded-[3px] px-[7px] py-0.5 font-mono text-[10px] ${cls}`}>
      {meta.label}
    </span>
  );
}
