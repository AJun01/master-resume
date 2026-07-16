/** Job-leads module shared types (docs/job-feed-research.md). Client-safe. */

/** One posting, normalized across every source adapter. */
export interface RawPosting {
  /** stable id within the source (ATS job id / aggregator job id). */
  externalId: string;
  title: string;
  company: string;
  locations: string[];
  remote: boolean | null;
  /** canonical application / posting URL. */
  url: string;
  /** plain-text JD; null when the source only gives a snippet we discarded. */
  jdText: string | null;
  /** true = full JD (one-click tailor allowed); false = snippet/truncated. */
  jdComplete: boolean;
  /** upstream's freshness claim — reference only, never the "new" criterion. */
  postedAtClaim: Date | null;
}

export type SourceKind =
  | "ats_greenhouse"
  | "ats_lever"
  | "ats_ashby"
  | "jsearch"
  | "adzuna";

export interface FetchResult {
  kind: SourceKind;
  /** lead_sources.id for ATS adapters; null for aggregators. */
  sourceId: string | null;
  postings: RawPosting[];
}

export interface LeadPick {
  leadId: string;
  rank: number;
  lexicalScore: number;
  llmScore: number | null;
  reasons: string[];
}
