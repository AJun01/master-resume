import { z } from "zod";
import { callStructured } from "../claude/client";
import {
  ORPHAN_TIGHTEN_SYSTEM,
  buildOrphanUser,
  type OrphanItem,
} from "../claude/prompts/orphan-tighten-v1";
import type { Master } from "../master/schema";
import { bulletIndex } from "../master/validate";
import { RESUME_BASELINE } from "./baseline";
import type { ResolvedResume } from "./resolve";

const ORPHAN_MAX_LAST_LINE = 22; // last-line chars <= this ≈ a 1-3 word orphan
const TARGET_MARGIN = 3; // shave a little extra so it reliably drops a line

/** A bullet whose wrap leaves a near-empty last line + the length it must hit. */
export function detectOrphans(
  resume: ResolvedResume,
  cpl = RESUME_BASELINE.charsPerLine,
): OrphanItem[] {
  const out: OrphanItem[] = [];
  for (const d of resume.allDecisions) {
    if (!d.included) continue;
    const len = d.text.length;
    const lines = Math.ceil(len / cpl);
    if (lines < 2) continue;
    const lastLine = len - (lines - 1) * cpl;
    if (lastLine > 0 && lastLine <= ORPHAN_MAX_LAST_LINE) {
      out.push({ id: d.sourceId, text: d.text, maxChars: (lines - 1) * cpl - TARGET_MARGIN });
    }
  }
  return out;
}

const tightenSchema = z.object({
  bullets: z.array(z.object({ id: z.string(), text: z.string() })).default([]),
});

/**
 * Apply tightened bullet texts in place, but ONLY when safe:
 *  - every metric from the master bullet must still be present (no fact loss);
 *  - the new text must actually be short enough to drop a line.
 * Anything that fails the guard keeps its original text. Returns count applied.
 */
export function applyTightened(
  resume: ResolvedResume,
  master: Master,
  tightened: { id: string; text: string }[],
  cpl = RESUME_BASELINE.charsPerLine,
): number {
  const idx = bulletIndex(master);
  const byId = new Map(tightened.map((t) => [t.id, t.text]));
  let applied = 0;

  for (const d of resume.allDecisions) {
    if (!d.included) continue;
    const next = byId.get(d.sourceId);
    if (!next) continue;
    const newText = next.trim();
    if (!newText || newText.length >= d.text.length) continue; // must shorten

    // Fact guard: every master metric for this bullet must survive verbatim.
    const metrics = idx.get(d.sourceId)?.metrics ?? [];
    if (!metrics.every((m) => newText.includes(m))) continue;

    // Must actually drop a line (be at/under the previous line boundary).
    const prevLines = Math.ceil(d.text.length / cpl);
    if (Math.ceil(newText.length / cpl) >= prevLines) continue;

    d.text = newText;
    applied++;
  }
  return applied;
}

/**
 * Detect orphan-line bullets and tighten them via one batched model call.
 * Never throws (advisory cosmetic pass) and never drops a fact (applyTightened
 * guards every change). Mutates `resume` in place; returns usage + count fixed.
 */
export async function tightenOrphans(
  resume: ResolvedResume,
  master: Master,
): Promise<{ fixedCount: number; usage: { input: number; output: number } }> {
  const items = detectOrphans(resume);
  if (!items.length) return { fixedCount: 0, usage: { input: 0, output: 0 } };

  try {
    const { data, usage } = await callStructured({
      system: ORPHAN_TIGHTEN_SYSTEM,
      user: buildOrphanUser(items),
      schema: tightenSchema,
      temperature: 0,
      maxTokens: 2000,
    });
    const fixedCount = applyTightened(resume, master, data.bullets);
    return { fixedCount, usage };
  } catch (e) {
    console.error("[tailor] orphan tighten failed (advisory, ignored):", e);
    return { fixedCount: 0, usage: { input: 0, output: 0 } };
  }
}
