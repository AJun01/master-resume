import type { CriticEvaluation } from "../ats/hiring-critic";
import type { Master } from "../master/schema";
import { allBullets } from "../master/validate";
import { hasKeyword } from "../ats/score";
import type { Headroom } from "./objective";

/**
 * A single revision suggestion surfaced to the user (the "修改建议" channel).
 *
 *  - "applied":    the tailor already did this within conservatism (FYI).
 *  - "tailorable": supported by the master but not yet surfaced — the system
 *                  could include/reframe it (shown when re-tailor was off or
 *                  couldn't place it without breaking the budget).
 *  - "structural": only the candidate can fix it (no verified evidence exists
 *                  in the master) — e.g. make a real OSS contribution, add a
 *                  live demo link, deepen a project. This is where most
 *                  interview-rate value lives; it is NEVER auto-applied.
 */
export interface Suggestion {
  kind: "applied" | "tailorable" | "structural";
  text: string;
}

export interface BuildSuggestionsArgs {
  critic: CriticEvaluation | null;
  headroom: Headroom;
  /** Recoverable keywords the re-tailor pass actually surfaced. */
  appliedKeywords: string[];
  /** True if a re-tailor pass ran and was chosen. */
  retailored: boolean;
  /** Fit critic's JD-emphasis gaps (this role wants X you don't strongly show). */
  fitGaps?: string[];
  /** When provided, "tailorable" suggestions cite the exact backing bullets. */
  master?: Master;
}

/** Find the master bullets (and skill items) that back a keyword. */
function findBacking(
  master: Master,
  keyword: string,
): string[] {
  const hits: string[] = [];
  for (const { bullet, ownerId } of allBullets(master)) {
    if (hasKeyword(bullet.text.toLowerCase(), keyword)) {
      const snippet =
        bullet.text.length > 90 ? `${bullet.text.slice(0, 90)}…` : bullet.text;
      hits.push(`[${ownerId} · ${bullet.id}] “${snippet}”`);
    }
  }
  for (const [group, g] of Object.entries(master.skills)) {
    for (const item of g.items) {
      if (hasKeyword(item.toLowerCase(), keyword)) {
        hits.push(`[skills · ${group}] “${item}”`);
      }
    }
  }
  return hits;
}

/**
 * Build the two-channel suggestion list. Truth-first: only the critic's
 * actionable advice and genuine coverage gaps appear — nothing here implies
 * fabricating content. Deduplicated, capped for UI sanity.
 */
export function buildSuggestions(args: BuildSuggestionsArgs): Suggestion[] {
  const out: Suggestion[] = [];
  const appliedSet = new Set(args.appliedKeywords.map((k) => k.toLowerCase()));

  // 1) What the tailor already did (only worth showing if it surfaced keywords).
  if (args.retailored && args.appliedKeywords.length) {
    out.push({
      kind: "applied",
      text: `Re-tailored to surface verified evidence for: ${args.appliedKeywords.join(
        ", ",
      )} (re-selected/re-framed master content; no facts added).`,
    });
  }

  // 2) Recoverable but not surfaced — the master supports these; including them
  //    would help, but it wasn't done (re-tailor off, or no room in budget).
  //    Cite the exact backing bullets so acting on this takes seconds, not a
  //    hunt through the master.
  for (const kw of args.headroom.recoverableKeywords) {
    if (appliedSet.has(kw.toLowerCase())) continue;
    const backing = args.master ? findBacking(args.master, kw).slice(0, 2) : [];
    out.push({
      kind: "tailorable",
      text: backing.length
        ? `"${kw}" isn't surfaced in this version, but your master backs it — swap in or align: ${backing.join(
            " / ",
          )}`
        : `Your master already supports "${kw}", but it isn't surfaced in this version — consider including/aligning the bullet that backs it.`,
    });
  }

  // 3) Structural — JD wants it, but nothing in the master backs it. Only you
  //    can close this (truthfully). Highest interview-rate leverage.
  for (const kw of args.headroom.absentKeywords) {
    out.push({
      kind: "structural",
      text: `The JD asks for "${kw}", which isn't anywhere in your master. Tailoring can't add it honestly — gain real experience or a project, then add it.`,
    });
  }

  // 4) Fit critic's JD-emphasis gaps — what THIS role wants that the resume
  //    doesn't strongly demonstrate (most actionable, JD-specific).
  for (const gap of args.fitGaps ?? []) {
    out.push({ kind: "structural", text: gap });
  }

  // 5) Rubric reviewer's actionable advice (structural by nature — about the
  //    candidate's real background, not this resume's wording).
  for (const area of args.critic?.areas_for_improvement ?? []) {
    out.push({ kind: "structural", text: area });
  }

  return dedupe(out).slice(0, 12);
}

function dedupe(items: Suggestion[]): Suggestion[] {
  const seen = new Set<string>();
  const out: Suggestion[] = [];
  for (const s of items) {
    const key = `${s.kind}::${s.text.toLowerCase().trim()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}
