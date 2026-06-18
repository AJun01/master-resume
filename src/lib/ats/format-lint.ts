import type { QaFinding } from "../qa/types";
import type { ResolvedResume } from "../resume/resolve";

const REQUIRED_SECTIONS = [
  "EDUCATION",
  "SKILLS",
  "WORK EXPERIENCE",
  "PROJECTS",
];

/**
 * Verify the generated HTML is ATS-parser-safe. We control rendering so most
 * of these pass by construction, but linting catches regressions if the
 * template ever drifts.
 */
export function formatLint(html: string, resume: ResolvedResume): QaFinding[] {
  const findings: QaFinding[] = [];

  // No multi-column / table layout (ATS parsers mangle these).
  if (/<table[\s>]/i.test(html)) {
    findings.push({
      check: "format.no-table",
      severity: "blocker",
      message: "Resume HTML contains a <table>; ATS parsers misread tabular layouts.",
    });
  }

  // Standard section headers present.
  for (const sec of REQUIRED_SECTIONS) {
    if (!html.includes(`<h3>${sec}</h3>`)) {
      findings.push({
        check: "format.section-header",
        severity: "blocker",
        message: `Missing standard section header: ${sec}.`,
      });
    }
  }

  // Contact info must be in body header (not a PDF header/footer).
  if (!html.includes(`<header>`)) {
    findings.push({
      check: "format.contact-top",
      severity: "blocker",
      message: "Contact header block missing from document body.",
    });
  }

  // No emoji / exotic unicode in visible text.
  const bodyText = html
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z]+;/g, " ");
  const emoji = bodyText.match(
    /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F1E6}-\u{1F1FF}]/u,
  );
  if (emoji) {
    findings.push({
      check: "format.no-emoji",
      severity: "warning",
      message: `Non-standard unicode/emoji found ("${emoji[0]}"); strip for ATS safety.`,
    });
  }

  // Date format sanity on experience entries (Month YYYY ...).
  const dateRe =
    /^[A-Z][a-z]+ \d{4}( - ([A-Z][a-z]+ \d{4}|Present))?$/;
  for (const exp of resume.experience) {
    if (!dateRe.test(exp.dates)) {
      findings.push({
        check: "format.date-format",
        severity: "warning",
        message: `Non-standard date format in "${exp.company}": "${exp.dates}".`,
      });
    }
  }

  return findings;
}
