import { archetypeToRole, type JdAnalysis } from "../ats/jd-analyzer";
import { hasKeyword } from "../ats/score";
import { RESUME_BASELINE } from "./baseline";
import type { ResolvedResume, ResolvedBulletDecision } from "./resolve";

// A proven baseline bullet gets a small edge — a TIEBREAKER, not a veto, so a
// clearly more JD-relevant extended bullet can still take its slot.
const BASELINE_TIEBREAK = 4;
// A bullet whose role tag matches the JD's role archetype (e.g. an FSE bullet
// for a frontend/full-stack JD) is boosted — this is what surfaces frontend
// bullets for a frontend role even when their text only loosely overlaps the
// keyword list.
const ROLE_MATCH_BONUS = 6;
const DOMAIN_MATCH_BONUS = 4;

// Filler words that shouldn't count as JD "theme" signal.
const STOP = new Set([
  "and", "or", "of", "the", "a", "an", "for", "with", "in", "to", "on", "at",
  "by", "as", "is", "are", "be", "will", "our", "your", "you", "we", "they",
  "that", "this", "these", "those", "from", "into", "across", "their", "its",
  "work", "working", "team", "teams", "role", "roles", "experience", "year",
  "years", "job", "company", "candidate", "candidates", "help", "using", "use",
  "used", "new", "different", "drive", "ship", "build", "develop", "including",
  "like", "such", "etc", "than", "more", "most", "each", "other", "well",
]);

/** Salient JD terms → weight (capped frequency). Captures thematic emphasis. */
function jdThemeWeights(jdText: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const t of jdText.toLowerCase().split(/[^a-z0-9+#.]+/)) {
    if (t.length < 4 || STOP.has(t)) continue;
    m.set(t, Math.min((m.get(t) ?? 0) + 1, 3));
  }
  return m;
}

/**
 * Relevance of a bullet to THIS JD:
 *  - must-have keyword hit  → +10
 *  - nice-to-have hit       → +3
 *  - JD-theme term present  → +1..3 (centrality = how often the JD repeats it)
 * The theme term is what lets a data-pipeline JD ("scalable", "streaming",
 * "petabyte") pull a data bullet above an unrelated baseline bullet, even when
 * both technically satisfy the keyword checklist.
 */
function relevance(
  text: string,
  analysis: JdAnalysis,
  jdTerms: Map<string, number>,
): number {
  const hay = text.toLowerCase();
  let s = 0;
  for (const k of analysis.must_have_keywords) if (hasKeyword(hay, k)) s += 10;
  for (const k of analysis.nice_to_have_keywords) if (hasKeyword(hay, k)) s += 3;
  const seen = new Set<string>();
  for (const t of hay.split(/[^a-z0-9+#.]+/)) {
    if (!t || seen.has(t)) continue;
    seen.add(t);
    const w = jdTerms.get(t);
    if (w) s += w;
  }
  return s;
}

/**
 * Cap total included bullets to the verified single-page budget, choosing the
 * most JD-relevant ones ("择优录用").
 *
 *  - rank every included bullet by JD-relevance (+ a small baseline tiebreak);
 *  - keep the top `max`; a strongly-relevant EXTENDED bullet can displace a
 *    weakly-relevant BASELINE bullet (the fix for specialised JDs);
 *  - BUT bound how many baseline bullets the guard may drop to the change
 *    budget, so it can never trip the over-budget gate. If a JD would push past
 *    that, the highest-relevance dropped baseline bullets are re-admitted
 *    (evicting the weakest kept extended).
 *
 * Selection only reorders/excludes VERIFIED bullets — nothing is fabricated.
 */
export function enforceDensityBudget(
  resume: ResolvedResume,
  analysis: JdAnalysis,
  jdText = "",
): ResolvedResume {
  const max = RESUME_BASELINE.totalBulletsRange.max;
  const included = resume.allDecisions.filter((d) => d.included);
  if (included.length <= max) return resume;

  const jdTerms = jdThemeWeights(jdText);
  const archetypeRole = archetypeToRole(analysis.role_archetype);
  // Domain words to reward for the role (so e.g. a frontend JD lifts bullets
  // whose master domain is "frontend"/"ui", not just keyword-text matches).
  const domainRe =
    analysis.role_archetype === "frontend" ||
    analysis.role_archetype === "fullstack"
      ? /front-?end|\bui\b|\bux\b/i
      : analysis.role_archetype === "ai_ml"
        ? /\bai\b|agent|llm|ml\b|rag/i
        : analysis.role_archetype === "data"
          ? /data|etl|pipeline|warehouse/i
          : null;

  const scoreOf = new Map<string, number>();
  for (const d of included) {
    let s = relevance(d.text, analysis, jdTerms);
    if (d.defaultInclude) s += BASELINE_TIEBREAK;
    if (archetypeRole && d.roles.includes(archetypeRole)) s += ROLE_MATCH_BONUS;
    if (domainRe && domainRe.test(d.domain)) s += DOMAIN_MATCH_BONUS;
    scoreOf.set(d.sourceId, s);
  }
  const score = (d: ResolvedBulletDecision) => scoreOf.get(d.sourceId) ?? 0;

  const ranked = [...included].sort((a, b) => score(b) - score(a));
  const keep = new Set(ranked.slice(0, max).map((d) => d.sourceId));

  // --- change-budget guardrail on baseline drops ---
  const baseline = included.filter((d) => d.defaultInclude);
  const budgetMax = Math.floor(
    RESUME_BASELINE.changeBudgetRatio * baseline.length,
  );
  // baseline already changed by the tailor (reword/exclude) counts against budget.
  const alreadyChanged = resume.allDecisions.filter(
    (d) => d.defaultInclude && (d.action === "reword" || d.action === "exclude"),
  ).length;
  const allowedGuardDrops = Math.max(0, budgetMax - alreadyChanged);

  let droppedBaseline = baseline
    .filter((d) => !keep.has(d.sourceId))
    .sort((a, b) => score(b) - score(a)); // best-first, to re-admit best
  if (droppedBaseline.length > allowedGuardDrops) {
    const keptExtendedWorstFirst = ranked
      .filter((d) => keep.has(d.sourceId) && !d.defaultInclude)
      .sort((a, b) => score(a) - score(b));
    let need = droppedBaseline.length - allowedGuardDrops;
    for (const b of droppedBaseline) {
      if (need <= 0) break;
      const evict = keptExtendedWorstFirst.find((e) => keep.has(e.sourceId));
      if (!evict) break;
      keep.delete(evict.sourceId);
      keep.add(b.sourceId);
      need--;
    }
  }

  // --- apply ---
  for (const d of resume.allDecisions) {
    if (d.included && !keep.has(d.sourceId)) {
      d.included = false;
      d.action = "exclude";
    }
  }
  const filter = (bs: ResolvedBulletDecision[]) =>
    bs.filter((b) => keep.has(b.sourceId));

  return {
    ...resume,
    experience: resume.experience
      .map((e) => ({ ...e, bullets: filter(e.bullets) }))
      .filter((e) => e.bullets.length > 0),
    projects: resume.projects
      .map((p) => ({ ...p, bullets: filter(p.bullets) }))
      .filter((p) => p.bullets.length > 0),
  };
}
