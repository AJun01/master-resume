/**
 * Pure, client-safe status metadata and constants. NO db / drizzle / node
 * imports — so client components can import these without dragging the Drizzle
 * ORM (and its CJS/ESM interop) into the browser bundle.
 *
 * This is the canonical definition of the pipeline statuses; db/schema.ts
 * re-exports from here for server-side use.
 */

export const APPLICATION_STATUSES = [
  "draft",
  "jd_analyzed",
  "tailored",
  "qa_passed",
  "ready_to_apply",
  "applied",
  "screening",
  "phone_screen",
  "technical",
  "onsite",
  "offer",
  "rejected",
  "ghosted",
  "withdrawn",
] as const;

export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

/**
 * Application variants. `tailored`/`baseline` feed the lift analytics;
 * `manual` marks applications recorded by hand (sandbox-edited resumes sent
 * outside the tailor pipeline) — excluded from lift math on purpose, since
 * they are neither the treatment nor the control group.
 */
export const APPLICATION_VARIANTS = ["tailored", "baseline", "manual"] as const;
export type ApplicationVariant = (typeof APPLICATION_VARIANTS)[number];

export const VARIANT_META: Record<
  ApplicationVariant,
  { label: string; badgeClass: string }
> = {
  tailored: { label: "Tailored", badgeClass: "bg-accent/10 text-accent" },
  baseline: { label: "Baseline", badgeClass: "bg-canvas text-muted" },
  manual: { label: "Manual", badgeClass: "bg-amber-500/15 text-amber-600" },
};

/** Terminal (closed) statuses. */
export const TERMINAL_STATUSES: ApplicationStatus[] = [
  "rejected",
  "ghosted",
  "withdrawn",
];

/** Statuses that represent a real interview signal (for lift analytics). */
export const INTERVIEW_STATUSES: ApplicationStatus[] = [
  "screening",
  "phone_screen",
  "technical",
  "onsite",
  "offer",
];

/** Human labels + funnel grouping for statuses (shared by UI + analytics). */
export const STATUS_META: Record<
  ApplicationStatus,
  { label: string; group: "pre" | "applied" | "interview" | "terminal" }
> = {
  draft: { label: "Draft", group: "pre" },
  jd_analyzed: { label: "JD Analyzed", group: "pre" },
  tailored: { label: "Tailored", group: "pre" },
  qa_passed: { label: "QA Passed", group: "pre" },
  ready_to_apply: { label: "Ready to Apply", group: "pre" },
  applied: { label: "Applied", group: "applied" },
  screening: { label: "Screening", group: "interview" },
  phone_screen: { label: "Phone Screen", group: "interview" },
  technical: { label: "Technical", group: "interview" },
  onsite: { label: "Onsite", group: "interview" },
  offer: { label: "Offer", group: "interview" },
  rejected: { label: "Rejected", group: "terminal" },
  ghosted: { label: "Ghosted", group: "terminal" },
  withdrawn: { label: "Withdrawn", group: "terminal" },
};

/** Funnel order for the board chart. */
export const FUNNEL_ORDER: ApplicationStatus[] = [
  "tailored",
  "ready_to_apply",
  "applied",
  "screening",
  "phone_screen",
  "technical",
  "onsite",
  "offer",
];
