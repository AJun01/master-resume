import path from "node:path";
import { slug } from "../util/id";
import { LOCAL_USER_ID } from "../auth/current-user";

export const OUTPUT_ROOT = path.join(process.cwd(), "output", "resumes");

export interface ResumePaths {
  dir: string;
  baseName: string;
  html: string;
  pdf: string;
  txt: string;
  tailorResultJson: string;
  jdAnalysisJson: string;
  qaReportJson: string;
  jdTxt: string;
}

function today(): string {
  return new Date().toISOString().slice(0, 10); // YYYY-MM-DD
}

/**
 * Build the output directory + canonical file names for a tailor run.
 * Runs are grouped under month/day folders so the output tree stays
 * chronologically browsable:
 * output/resumes/{YYYY-MM}/{YYYY-MM-DD}/{date}_{company}_{role}/.
 * Files use underscores and embed company/role/date so a recruiter's
 * downloaded copy is searchable and unambiguous.
 */
export function buildResumePaths(opts: {
  name: string;
  company: string;
  roleTitle: string;
  version: number;
  /** Owner of the artifacts. The bootstrap local user keeps the legacy
   * layout (no user segment); every other user is isolated under
   * output/resumes/users/{userId}/ (roadmap P1; S3 keys mirror this in P5). */
  userId?: string;
}): ResumePaths {
  const date = today();
  const companySlug = slug(opts.company);
  const roleSlug = slug(opts.roleTitle);
  const nameSlug = slug(opts.name);
  const versionSuffix = opts.version > 1 ? `_v${opts.version}` : "";

  const userSegment =
    opts.userId && opts.userId !== LOCAL_USER_ID
      ? ["users", opts.userId]
      : [];

  const dir = path.join(
    OUTPUT_ROOT,
    ...userSegment,
    date.slice(0, 7), // YYYY-MM month bucket
    date, // YYYY-MM-DD day bucket
    `${date}_${companySlug}_${roleSlug}${versionSuffix}`,
  );
  const baseName = `Resume_${nameSlug}_${companySlug}_${roleSlug}_${date}`;

  return {
    dir,
    baseName,
    html: path.join(dir, `${baseName}.html`),
    pdf: path.join(dir, `${baseName}.pdf`),
    txt: path.join(dir, `${baseName}.txt`),
    tailorResultJson: path.join(dir, "tailor_result.json"),
    jdAnalysisJson: path.join(dir, "jd_analysis.json"),
    qaReportJson: path.join(dir, "qa_report.json"),
    jdTxt: path.join(dir, "jd.txt"),
  };
}
