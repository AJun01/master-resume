import type { Master, MasterBullet } from "../master/schema";
import { bulletIndex } from "../master/validate";
import type { TailorResult, TailoredBullet } from "../claude/tailor";

/**
 * Resolve a TailorResult against the master into a concrete, render-ready
 * resume. This is also where we ENFORCE the conservative-tuning guarantees
 * the model is asked to follow but might drift on:
 *   - keep/reorder bullets are forced back to verbatim master text
 *   - skills are forced to be a permutation of master items (no add/remove)
 *   - excluded bullets are tracked (for diffs) but not rendered
 */

export interface ResolvedBulletDecision {
  sourceId: string;
  action: "keep" | "reorder" | "reword" | "exclude";
  /** Text that will render (master text unless a valid reword). */
  text: string;
  /** Original master text, for diffing. */
  originalText: string;
  boldTerms: string[];
  changeReason: string;
  included: boolean;
  section: "experience" | "project";
}

export interface ResolvedExperience {
  company: string;
  location: string;
  title: string;
  dates: string;
  bullets: ResolvedBulletDecision[]; // included only, in render order
}

export interface ResolvedProject {
  id: string;
  name: string;
  techDisplay: string;
  githubUrl?: string;
  summary: string;
  bullets: ResolvedBulletDecision[];
}

export interface ResolvedSkillGroup {
  label: string;
  items: string[];
}

export interface ResolvedResume {
  personal: Master["personal"];
  education: Master["education"];
  skills: ResolvedSkillGroup[];
  experience: ResolvedExperience[];
  projects: ResolvedProject[];
  /** Every decision across the resume, including excluded bullets. */
  allDecisions: ResolvedBulletDecision[];
}

function datesOf(start: string, end: string): string {
  return `${start} - ${end}`;
}

function isPermutation(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const sa = [...a].sort();
  const sb = [...b].sort();
  return sa.every((x, i) => x === sb[i]);
}

function resolveBulletText(
  decision: TailoredBullet,
  master: MasterBullet,
): { text: string; action: ResolvedBulletDecision["action"] } {
  // keep / reorder must never change wording; force back to master text.
  if (decision.action === "keep" || decision.action === "reorder") {
    return { text: master.text, action: decision.action };
  }
  if (decision.action === "exclude") {
    return { text: master.text, action: "exclude" };
  }
  // reword: accept model text but fall back to master if empty.
  const text = decision.text?.trim() ? decision.text.trim() : master.text;
  // If the "reword" is actually identical, downgrade to keep.
  if (text === master.text) return { text, action: "keep" };
  return { text, action: "reword" };
}

function resolveBold(decision: TailoredBullet, master: MasterBullet): string[] {
  const terms =
    decision.bold_terms && decision.bold_terms.length
      ? decision.bold_terms
      : master.bold_keywords;
  // Always ensure metrics stay bold.
  const withMetrics = new Set(terms);
  for (const m of master.metrics) withMetrics.add(m);
  return [...withMetrics].filter(Boolean);
}

export function resolveTailor(
  master: Master,
  tailor: TailorResult,
): ResolvedResume {
  const idx = bulletIndex(master);
  const allDecisions: ResolvedBulletDecision[] = [];

  // ----- Skills: enforce permutation of master items -----
  const skills: ResolvedSkillGroup[] = Object.entries(master.skills).map(
    ([key, group]) => {
      const proposed = tailor.skills_order?.[key];
      const items =
        proposed && isPermutation(proposed, group.items)
          ? proposed
          : group.items;
      return { label: group.label, items };
    },
  );

  // ----- Experience: master order of entries, model order of bullets -----
  const experience: ResolvedExperience[] = [];
  for (const exp of master.experience) {
    const t = tailor.experience.find(
      (e) => e.company.toLowerCase() === exp.company.toLowerCase(),
    );
    const include = t ? t.include : true;
    const title = t?.title?.trim() || exp.title;

    // Build decisions in the model's bullet order if provided, else master order.
    const orderedSourceIds = t
      ? t.bullets.map((b) => b.source_id)
      : exp.bullets.map((b) => b.id);
    // Ensure every master bullet appears exactly once.
    const seen = new Set<string>();
    const finalOrder = [
      ...orderedSourceIds.filter((id) => {
        if (seen.has(id)) return false;
        seen.add(id);
        return idx.has(id);
      }),
      ...exp.bullets.map((b) => b.id).filter((id) => !seen.has(id)),
    ];

    const decisions: ResolvedBulletDecision[] = finalOrder.map((id) => {
      const m = idx.get(id)!;
      const td = t?.bullets.find((b) => b.source_id === id);
      const fallback: TailoredBullet = td ?? {
        source_id: id,
        action: m.default_include === false ? "exclude" : "keep",
        text: m.text,
        bold_terms: m.bold_keywords,
        change_reason: "",
      };
      const { text, action } = resolveBulletText(fallback, m);
      return {
        sourceId: id,
        action: include ? action : "exclude",
        text,
        originalText: m.text,
        boldTerms: resolveBold(fallback, m),
        changeReason: fallback.change_reason ?? "",
        included: include && action !== "exclude",
        section: "experience",
      };
    });

    allDecisions.push(...decisions);
    if (include) {
      experience.push({
        company: exp.company,
        location: exp.location,
        title,
        dates: datesOf(exp.start, exp.end),
        bullets: decisions.filter((d) => d.included),
      });
    }
  }

  // ----- Projects -----
  const projects: ResolvedProject[] = [];
  for (const proj of master.projects) {
    const t = tailor.projects.find((p) => p.id === proj.id);
    const include = t ? t.include : true;

    const orderedSourceIds = t
      ? t.bullets.map((b) => b.source_id)
      : proj.bullets.map((b) => b.id);
    const seen = new Set<string>();
    const finalOrder = [
      ...orderedSourceIds.filter((id) => {
        if (seen.has(id)) return false;
        seen.add(id);
        return idx.has(id);
      }),
      ...proj.bullets.map((b) => b.id).filter((id) => !seen.has(id)),
    ];

    const decisions: ResolvedBulletDecision[] = finalOrder.map((id) => {
      const m = idx.get(id)!;
      const td = t?.bullets.find((b) => b.source_id === id);
      const fallback: TailoredBullet = td ?? {
        source_id: id,
        action: m.default_include === false ? "exclude" : "keep",
        text: m.text,
        bold_terms: m.bold_keywords,
        change_reason: "",
      };
      const { text, action } = resolveBulletText(fallback, m);
      return {
        sourceId: id,
        action: include ? action : "exclude",
        text,
        originalText: m.text,
        boldTerms: resolveBold(fallback, m),
        changeReason: fallback.change_reason ?? "",
        included: include && action !== "exclude",
        section: "project",
      };
    });

    allDecisions.push(...decisions);
    if (include) {
      projects.push({
        id: proj.id,
        name: proj.name,
        techDisplay: proj.tech_display ?? proj.stack.join(", "),
        githubUrl: proj.github_url,
        summary: proj.summary,
        bullets: decisions.filter((d) => d.included),
      });
    }
  }

  return {
    personal: master.personal,
    education: master.education,
    skills,
    experience,
    projects,
    allDecisions,
  };
}
