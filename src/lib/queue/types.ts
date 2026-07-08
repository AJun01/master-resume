import type { TailorPipelineInput, TailorProgress } from "../tailor/pipeline";

/**
 * The pg-boss job payload. Deliberately tiny: only the stable job id travels
 * through the queue. Everything the worker needs (input, userId) is read from
 * the authoritative `tailor_jobs` row, so a manual retry can reconstruct the
 * run without re-serialising a large JD into pg-boss.
 */
export interface TailorJobData {
  jobId: string;
}

/** The compact done-payload persisted on a completed job + emitted over SSE.
 * Shape matches the pre-queue `done` event so the frontend contract is stable. */
export interface TailorJobResult {
  applicationId: string;
  resumeVersionId: string;
  version: number;
  company: string;
  roleTitle: string;
  strategy: string;
  atsScore: number;
  qaPassed: boolean;
  costUSD: number;
  criticScore: number | null;
  fitScore: number | null;
  jdFocus: string | null;
  objective: number;
  attempts: number;
  suggestionsCount: number;
}

/** Snapshot of the enqueue input stored on the row (drives worker + retry). */
export type TailorJobInput = TailorPipelineInput;

export type { TailorProgress };
