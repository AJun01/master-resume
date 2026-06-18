export type QaSeverity = "blocker" | "warning" | "info";

export interface QaFinding {
  check: string;
  severity: QaSeverity;
  message: string;
}

export interface QaReport {
  passed: boolean;
  blockers: QaFinding[];
  warnings: QaFinding[];
  info: QaFinding[];
  /** 0-100 keyword coverage score (must-have weighted). */
  atsScore: number;
  keywordCoverage: {
    mustHave: number;
    niceToHave: number;
    missingMustHave: string[];
    missingNiceToHave: string[];
  };
  /** fraction of bullets reworded/excluded vs baseline. */
  changeRatio: number;
}

export function emptyFindings(): {
  blockers: QaFinding[];
  warnings: QaFinding[];
  info: QaFinding[];
} {
  return { blockers: [], warnings: [], info: [] };
}

export function pushFinding(
  acc: { blockers: QaFinding[]; warnings: QaFinding[]; info: QaFinding[] },
  f: QaFinding,
): void {
  if (f.severity === "blocker") acc.blockers.push(f);
  else if (f.severity === "warning") acc.warnings.push(f);
  else acc.info.push(f);
}
