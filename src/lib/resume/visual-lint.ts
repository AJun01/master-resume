import type { QaFinding } from "../qa/types";
import type { ResolvedResume } from "./resolve";
import { RESUME_BASELINE } from "./baseline";

/**
 * Verify the tailored resume stays structurally faithful to the SSOT and
 * within the verified density envelope. Page-height (single page) is measured
 * separately by the PDF step via puppeteer; this handles structure/density.
 */
export function visualLint(
  resume: ResolvedResume,
  html: string,
): QaFinding[] {
  const findings: QaFinding[] = [];
  const b = RESUME_BASELINE;

  // Section order matches SSOT.
  const order = ["edu", "skills", "work", "project"];
  const positions = order.map((cls) => html.indexOf(`class="${cls}"`));
  for (let i = 1; i < positions.length; i++) {
    if (positions[i] !== -1 && positions[i - 1] !== -1 && positions[i] < positions[i - 1]) {
      findings.push({
        check: "visual.section-order",
        severity: "blocker",
        message: `Section order deviates from SSOT (expected ${order.join(" > ")}).`,
      });
      break;
    }
  }

  // Skills group count + labels fixed.
  if (resume.skills.length !== b.skillsLabels.length) {
    findings.push({
      check: "visual.skills-rows",
      severity: "blocker",
      message: `Skills should have ${b.skillsLabels.length} rows, found ${resume.skills.length}.`,
    });
  }

  // Total bullet count within verified range.
  const totalBullets =
    resume.experience.reduce((s, e) => s + e.bullets.length, 0) +
    resume.projects.reduce((s, p) => s + p.bullets.length, 0);
  if (
    totalBullets < b.totalBulletsRange.min ||
    totalBullets > b.totalBulletsRange.max
  ) {
    findings.push({
      check: "visual.bullet-count",
      severity: "warning",
      message: `Total bullets = ${totalBullets}, outside verified range ${b.totalBulletsRange.min}-${b.totalBulletsRange.max} (single-page risk).`,
    });
  }

  // Character drift vs baseline.
  const bodyChars =
    resume.experience
      .flatMap((e) => e.bullets)
      .reduce((s, x) => s + x.text.length, 0) +
    resume.projects
      .flatMap((p) => p.bullets)
      .reduce((s, x) => s + x.text.length, 0);
  const lo = b.approxBodyChars * (1 - b.charDriftRatio);
  const hi = b.approxBodyChars * (1 + b.charDriftRatio);
  if (bodyChars < lo || bodyChars > hi) {
    findings.push({
      check: "visual.char-drift",
      severity: "info",
      message: `Body length ${bodyChars} chars drifted from baseline ~${b.approxBodyChars} (±${(b.charDriftRatio * 100).toFixed(0)}%).`,
    });
  }

  const allBullets = [
    ...resume.experience.flatMap((e) => e.bullets),
    ...resume.projects.flatMap((p) => p.bullets),
  ];

  // Orphan-line detection: a bullet that wraps but whose LAST line holds only a
  // word or two wastes a whole line of vertical space (the main cause of
  // spilling onto a 2nd page). Estimate lines from char count and flag the ones
  // where trimming a few characters reclaims a line. Approximate (proportional
  // font), so it's advisory — it pinpoints the cheap single-page wins.
  const cpl = b.charsPerLine;
  const ORPHAN_MAX_LAST_LINE = 22; // last-line chars <= this ≈ 1-3 short words
  const orphans: { id: string; trim: number; tail: string }[] = [];
  for (const bul of allBullets) {
    const len = bul.text.length;
    const lines = Math.ceil(len / cpl);
    if (lines < 2) continue;
    const lastLine = len - (lines - 1) * cpl;
    if (lastLine > 0 && lastLine <= ORPHAN_MAX_LAST_LINE) {
      const words = bul.text.trim().split(/\s+/);
      orphans.push({
        id: bul.sourceId,
        trim: lastLine,
        tail: words.slice(-4).join(" "),
      });
    }
  }
  if (orphans.length) {
    findings.push({
      check: "visual.orphan-lines",
      severity: "warning",
      message:
        `${orphans.length} bullet(s) wrap with a near-empty last line — ~${orphans.length} line(s) reclaimable toward one page. ` +
        `Trim ~the listed chars from each to save a line: ` +
        orphans
          .map((o) => `${o.id} (~${o.trim}ch, ends “…${o.tail}”)`)
          .join("; "),
    });
  }

  // Bold density per bullet.
  for (const bul of allBullets) {
    const boldCount = bul.boldTerms.length;
    if (boldCount < b.boldPerBulletRange.min) {
      findings.push({
        check: "visual.bold-too-few",
        severity: "warning",
        message: `Bullet ${bul.sourceId} has no bold emphasis; add 1-4 key terms.`,
      });
    } else if (boldCount > b.boldPerBulletRange.max) {
      findings.push({
        check: "visual.bold-too-many",
        severity: "warning",
        message: `Bullet ${bul.sourceId} has ${boldCount} bold terms (>${b.boldPerBulletRange.max}); reduce to keep emphasis meaningful.`,
      });
    }
  }

  return findings;
}
