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

// --- One-page line budget (the real constraint is rendered HEIGHT, not bullet
// count). A flat bullet cap fails because a resume that spreads its bullets over
// MORE company/project blocks spends extra vertical space on section headers
// (company line + role title + block margin) and overflows even at the same
// bullet count. So we budget by estimated rendered LINES:
//
//     cost = Σ ceil(bulletChars / CHARS_PER_LINE) + SECTION_OVERHEAD × #sections
//
// Calibrated against two real renders at 12.5px on A4: a 23-bullet/5-section
// resume that filled exactly one page (cost 90) and a 23-bullet/6-section one
// that spilled 3 bullets onto page 2 (cost 95). The fixed header/education/
// skills block is ~constant across resumes, so it's folded into PAGE_BUDGET.
const CHARS_PER_LINE = 100; // ~chars before wrap at this font/width
const SECTION_OVERHEAD = 8; // line-equivalents per company/project block
const PAGE_BUDGET = 88; // max (bullet-lines + section overhead) for one page

function bulletLines(text: string): number {
  return Math.max(1, Math.ceil(text.length / CHARS_PER_LINE));
}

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

  // Map each bullet to its section (company / project id) so we can charge the
  // header overhead once per active section.
  const sectionOf = new Map<string, string>();
  for (const e of resume.experience)
    for (const b of e.bullets) sectionOf.set(b.sourceId, `exp:${e.company}`);
  for (const p of resume.projects)
    for (const b of p.bullets) sectionOf.set(b.sourceId, `proj:${p.id}`);
  const sectionKey = (d: ResolvedBulletDecision) =>
    sectionOf.get(d.sourceId) ?? "?";

  // Current rendered cost (bullet lines + per-section overhead). Skip the whole
  // pass only when we're under BOTH the bullet cap and the one-page line budget.
  const fullCost =
    included.reduce((s, d) => s + bulletLines(d.text), 0) +
    SECTION_OVERHEAD * new Set(included.map(sectionKey)).size;
  if (included.length <= max && fullCost <= PAGE_BUDGET) return resume;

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

  // Greedily admit the highest-relevance bullets while staying within BOTH the
  // bullet cap and the one-page line budget. A bullet's cost is its wrapped
  // lines plus, if it's the first kept bullet of its section, that section's
  // header overhead — so spreading bullets across many companies costs more,
  // exactly as it does on the rendered page.
  const keep = new Set<string>();
  const activeSections = new Set<string>();
  let cost = 0;
  for (const d of ranked) {
    if (keep.size >= max) break;
    const sec = sectionKey(d);
    const add = bulletLines(d.text) + (activeSections.has(sec) ? 0 : SECTION_OVERHEAD);
    if (cost + add > PAGE_BUDGET) continue; // skip; a cheaper later bullet may still fit
    keep.add(d.sourceId);
    activeSections.add(sec);
    cost += add;
  }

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
