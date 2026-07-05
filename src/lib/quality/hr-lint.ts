import type { QaFinding } from "../qa/types";
import type { ResolvedResume } from "../resume/resolve";
import type { JdAnalysis } from "../ats/jd-analyzer";

const PASSIVE_PATTERNS = [
  /\bresponsible for\b/i,
  /\bworked on\b/i,
  /\bhelped (to )?\b/i,
  /\btasked with\b/i,
  /\bin charge of\b/i,
];

/** Overused AI-resume verbs; fine in moderation, suspicious in bulk. */
const CLICHE_WORDS = [
  "leveraged",
  "leveraging",
  "spearheaded",
  "utilized",
  "utilizing",
  "seamlessly",
  "robust",
  "cutting-edge",
];

function trigrams(s: string): Set<string> {
  const norm = s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  const set = new Set<string>();
  for (let i = 0; i < norm.length - 2; i++) set.add(norm.slice(i, i + 3));
  return set;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

/**
 * Detect patterns that make a resume read as machine-generated or weak:
 * passive voice, cliché-verb stuffing, overlong bullets, and a skills line
 * that looks copy-pasted from the JD.
 */
export function hrLint(
  resume: ResolvedResume,
  analysis: JdAnalysis,
): QaFinding[] {
  const findings: QaFinding[] = [];

  const allText = resume.allDecisions
    .filter((d) => d.included)
    .map((d) => d.text)
    .join(" ");

  // Passive voice.
  for (const d of resume.allDecisions.filter((x) => x.included)) {
    for (const p of PASSIVE_PATTERNS) {
      if (p.test(d.text)) {
        findings.push({
          check: "hr.passive-voice",
          severity: "warning",
          message: `Bullet ${d.sourceId} uses passive/weak phrasing ("${
            d.text.match(p)?.[0]
          }").`,
        });
        break;
      }
    }
  }

  // Cliché frequency.
  const lower = allText.toLowerCase();
  for (const w of CLICHE_WORDS) {
    const count = (lower.match(new RegExp(`\\b${w}\\b`, "g")) ?? []).length;
    if (count > 2) {
      findings.push({
        check: "hr.cliche-overuse",
        severity: "warning",
        message: `"${w}" appears ${count} times; reads as AI-generated. Vary the language.`,
      });
    }
  }

  // Overlong bullets. Baseline has a couple of dense ~260-char bullets that
  // are verified, so only flag genuinely bloated ones (>290).
  for (const d of resume.allDecisions.filter((x) => x.included)) {
    if (d.text.length > 290) {
      findings.push({
        check: "hr.bullet-too-long",
        severity: "warning",
        message: `Bullet ${d.sourceId} is ${d.text.length} chars (too long); tighten it.`,
      });
    }
  }

  // Keyword stuffing: any keyword appearing > maxRepeat times. Count only
  // whole-token occurrences — raw substring counting made 1-2 char keywords
  // absurd ("C" matched every letter c in the resume).
  for (const k of analysis.must_have_keywords) {
    const kl = k.trim().toLowerCase();
    if (!kl) continue;
    const esc = kl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // \b breaks next to "+"/"#" (c++, c#), so use explicit token-edge lookarounds.
    const re = new RegExp(`(?<![a-z0-9+#])${esc}(?![a-z0-9+#])`, "g");
    const count = (lower.match(re) ?? []).length;
    if (count > 2) {
      findings.push({
        check: "hr.keyword-stuffing",
        severity: "warning",
        message: `Keyword "${k}" appears ${count} times; cap at 2 to avoid stuffing.`,
      });
    }
  }

  // Skills line resembling the JD (copy-paste smell).
  const skillsText = resume.skills.map((g) => g.items.join(" ")).join(" ");
  const jdKeywordText = [
    ...analysis.must_have_keywords,
    ...analysis.nice_to_have_keywords,
  ].join(" ");
  const sim = jaccard(trigrams(skillsText), trigrams(jdKeywordText));
  if (sim > 0.6) {
    findings.push({
      check: "hr.skills-copy-paste",
      severity: "warning",
      message: `Skills section is ${(sim * 100).toFixed(
        0,
      )}% similar to the JD keyword list; looks copy-pasted.`,
    });
  }

  return findings;
}
