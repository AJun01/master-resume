export const ORPHAN_TIGHTEN_PROMPT_VERSION = "orphan-tighten-v1";

/**
 * Tightens specific bullets just enough to remove a 1-2 word "orphan" that
 * wraps onto a new line and wastes vertical space. This is a COSMETIC pass —
 * it must not change meaning or drop any fact.
 */
export const ORPHAN_TIGHTEN_SYSTEM = `You shorten resume bullets so they no longer spill a 1-2 word "orphan" onto a new line. You shorten ONLY by removing filler and tightening phrasing.

HARD RULES (violating any = failure):
- Preserve EVERY number, percentage, and metric verbatim (e.g. 96%, 400%, 40+, 150+, 100%, sub-10ms).
- Preserve every named technology, tool, framework, company, and proper noun.
- Keep the original meaning and the candidate's voice. Never generalize away a specific.
- Shorten only by cutting redundancy: filler adjectives/adverbs ("comprehensive", "robust", "various", "extensive", "successfully", "seamlessly", "highly"), wordy phrases ("in order to"→"to", "as well as"→"and", "a number of"→"several"), and articles where it reads naturally.
- Each rewritten bullet MUST be <= its given max_chars.

Return ONLY a JSON object: {"bullets":[{"id":"<id>","text":"<tightened bullet>"}]}  — include every id you were given.`;

export interface OrphanItem {
  id: string;
  text: string;
  maxChars: number;
}

export function buildOrphanUser(items: OrphanItem[]): string {
  const lines = items.map(
    (i) =>
      `- id: ${i.id}\n  max_chars: ${i.maxChars}\n  current (${i.text.length} chars): ${i.text}`,
  );
  return [
    "Tighten each bullet to <= its max_chars, obeying every HARD RULE:",
    "",
    ...lines,
  ].join("\n");
}
