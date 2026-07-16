import { hasKeyword } from "../ats/score";
import type { Master } from "../master/schema";

/**
 * Lexical prefilter (free, runs on every candidate lead): what fraction of
 * the user's master keywords appear in the JD. Pure — unit-tested in the
 * leads self-test. LLM scoring only sees the lexical top-N (cost control).
 */

/** Unique, lowercased keyword universe from the master resume. */
export function masterKeywords(master: Master): string[] {
  const set = new Set<string>();
  for (const group of Object.values(master.skills)) {
    for (const item of group.items) set.add(item.toLowerCase());
  }
  for (const exp of master.experience) {
    for (const b of exp.bullets) {
      for (const k of b.keywords) set.add(k.toLowerCase());
    }
  }
  return [...set];
}

export interface LexicalResult {
  score: number; // 0..1
  matched: string[];
}

/**
 * Score = matched / totalKeywords. For truncated snippets (jdComplete=false)
 * the caller compares against a lower threshold instead of us inflating the
 * score — inflation would let content-free snippets outrank real JDs.
 */
export function lexicalScore(
  jdText: string,
  keywords: string[],
): LexicalResult {
  if (!jdText.trim() || keywords.length === 0) return { score: 0, matched: [] };
  const hay = jdText.toLowerCase();
  const matched = keywords.filter((k) => hasKeyword(hay, k));
  return { score: matched.length / keywords.length, matched };
}

/** Composite ordering for the final pick: LLM fit first, freshest first on
 * ties (epsilon avoids float-noise flapping between runs). */
export function comparePicks(
  a: { llmScore: number | null; lexicalScore: number; freshAt: Date },
  b: { llmScore: number | null; lexicalScore: number; freshAt: Date },
): number {
  const EPS = 1e-6;
  const aScore = a.llmScore ?? a.lexicalScore * 100;
  const bScore = b.llmScore ?? b.lexicalScore * 100;
  if (Math.abs(aScore - bScore) > EPS) return bScore - aScore;
  return b.freshAt.getTime() - a.freshAt.getTime();
}
