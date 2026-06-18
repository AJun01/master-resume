import type { QaFinding } from "../qa/types";
import type { Master } from "../master/schema";
import { bulletIndex } from "../master/validate";
import type { ResolvedResume } from "../resume/resolve";

/** Extract numeric tokens (40+, 96%, 40,000+, 150+, 5,000) from a string. */
function numbers(text: string): string[] {
  const matches = text.match(/\d[\d,]*\+?%?/g) ?? [];
  return matches.map((m) => m.trim());
}

/**
 * Guard the candidate's verified facts:
 *  - every metric from an INCLUDED master bullet must survive in the output
 *  - reworded bullets must not introduce numbers absent from the master bullet
 *
 * This is the anti-hallucination gate; metric loss/fabrication is a blocker
 * because it directly causes interview embarrassment.
 */
export function factCheck(
  master: Master,
  resume: ResolvedResume,
): QaFinding[] {
  const findings: QaFinding[] = [];
  const idx = bulletIndex(master);

  for (const d of resume.allDecisions) {
    if (!d.included) continue;
    const m = idx.get(d.sourceId);
    if (!m) continue;

    // 1. Preserve every metric from this bullet.
    for (const metric of m.metrics) {
      if (!d.text.includes(metric)) {
        findings.push({
          check: "fact.metric-dropped",
          severity: "blocker",
          message: `Bullet ${d.sourceId} dropped/altered metric "${metric}".`,
        });
      }
    }

    // 2. Reworded bullets must not invent numbers.
    if (d.action === "reword") {
      const originalNums = new Set(numbers(d.originalText));
      for (const n of numbers(d.text)) {
        if (!originalNums.has(n)) {
          findings.push({
            check: "fact.number-fabricated",
            severity: "blocker",
            message: `Bullet ${d.sourceId} introduced number "${n}" not present in the master.`,
          });
        }
      }
    }
  }

  return findings;
}
