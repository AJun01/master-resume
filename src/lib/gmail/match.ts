import { normalize } from "../util/id";
import type { Application } from "../db/schema";

/** Levenshtein distance (small strings only). */
function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  const prev = new Array(n + 1).fill(0).map((_, i) => i);
  for (let i = 1; i <= m; i++) {
    let prevDiag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(
        prev[j] + 1,
        prev[j - 1] + 1,
        prevDiag + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      prevDiag = tmp;
    }
  }
  return prev[n];
}

function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  const dist = levenshtein(a, b);
  return 1 - dist / Math.max(a.length, b.length);
}

const DAY = 1000 * 60 * 60 * 24;

/**
 * Match a parsed email's company against active applications.
 * Prefers active (non-terminal, recently applied) applications and uses
 * normalized name similarity + substring containment.
 */
export function matchApplication(
  parsedCompany: string,
  apps: Application[],
): { app: Application | null; score: number } {
  const target = normalize(parsedCompany);
  if (!target) return { app: null, score: 0 };

  let best: Application | null = null;
  let bestScore = 0;

  for (const app of apps) {
    const candidate = app.companyNormalized;
    let score = similarity(target, candidate);
    // Boost containment (e.g. "amazon" in "amazon web services").
    if (candidate.includes(target) || target.includes(candidate)) {
      score = Math.max(score, 0.85);
    }
    // Prefer applications within an active 60-day window.
    const ref = app.appliedAt ?? app.createdAt;
    const ageDays = ref ? (Date.now() - new Date(ref).getTime()) / DAY : 999;
    if (ageDays <= 60) score += 0.05;

    if (score > bestScore) {
      bestScore = score;
      best = app;
    }
  }

  return bestScore >= 0.8 ? { app: best, score: bestScore } : { app: null, score: bestScore };
}
