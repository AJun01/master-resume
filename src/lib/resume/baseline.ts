/**
 * Baseline metrics extracted from the validated SSOT resume (resume.html).
 *
 * This resume got multiple interviews WITHOUT any JD tailoring, so its
 * density, bullet counts, and layout are treated as verified assets.
 * The QA gates (visual-lint, diff-check) compare tailored output against
 * these numbers to enforce the "conservative micro-tuning" principle:
 * stay close to the proven baseline; deviating too far is itself a defect.
 *
 * Source of truth: resume.html + style.css (root of repo).
 */

export interface SectionBaseline {
  /** Number of entries (work items / projects). */
  entries: number;
  /** Bullet counts per entry, in document order. */
  bulletsPerEntry: number[];
  /** Total bullets in the section. */
  totalBullets: number;
}

export interface ResumeBaseline {
  /** Total bullet count across work + projects. */
  totalBullets: number;
  /** Acceptable tailored range for total bullets (keeps it single-page). */
  totalBulletsRange: { min: number; max: number };
  /** Approximate plain-text character count of all bullets (for ±15% checks). */
  approxBodyChars: number;
  /** Allowed character drift ratio versus baseline. */
  charDriftRatio: number;
  /** Average bold (<b>) tags per bullet in the validated version. */
  avgBoldPerBullet: number;
  /** Hard bounds on bold tags per bullet. */
  boldPerBulletRange: { min: number; max: number };
  /** Max times a single keyword may appear across the whole resume. */
  maxKeywordRepeat: number;
  /** Default conservative change budget (fraction of bullets that may be reworded/excluded). */
  changeBudgetRatio: number;
  /**
   * Approx characters that fit on one rendered bullet line at the SSOT column
   * width (Times New Roman 12.5px). Used to detect "orphan" wraps — a bullet
   * whose last line holds only a word or two, wasting a line. Tune if the
   * layout/font changes.
   */
  charsPerLine: number;
  work: SectionBaseline;
  projects: SectionBaseline;
  /** Fixed section order — ATS-safe and matches SSOT. */
  sectionOrder: ReadonlyArray<"education" | "skills" | "work" | "project">;
  /** Skills group labels (exact, fixed). */
  skillsLabels: ReadonlyArray<string>;
}

export const RESUME_BASELINE: ResumeBaseline = {
  totalBullets: 23, // work 5+5+4=14, projects 6+3=9
  totalBulletsRange: { min: 20, max: 23 },
  approxBodyChars: 2750,
  charDriftRatio: 0.15,
  avgBoldPerBullet: 3,
  boldPerBulletRange: { min: 1, max: 6 },
  maxKeywordRepeat: 2,
  changeBudgetRatio: 0.4,
  charsPerLine: 130,
  work: {
    entries: 3,
    bulletsPerEntry: [5, 5, 4],
    totalBullets: 14,
  },
  projects: {
    entries: 2,
    bulletsPerEntry: [6, 3],
    totalBullets: 9,
  },
  sectionOrder: ["education", "skills", "work", "project"],
  skillsLabels: [
    "Languages & Frameworks",
    "AI & Data Infrastructure",
    "Cloud & DevOps",
  ],
};
