import type { ApplicationStatus } from "../db/schema";

/**
 * Pure, client-safe status metadata (no DB / node imports) so it can be
 * imported by client components without pulling in better-sqlite3.
 */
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
