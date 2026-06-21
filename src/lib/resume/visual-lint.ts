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
