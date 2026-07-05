/**
 * One-time migration: reorganize output/resumes/ into the month/day layout
 *   output/resumes/{YYYY-MM}/{YYYY-MM-DD}/{YYYY-MM-DD}_{Company}_{Role}/
 * and rewrite the file paths stored in resume_versions to match.
 *
 * Handles both legacy layouts (flat, and month-only) and is idempotent.
 * Takes a WAL-safe DB backup first.
 */
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { db } from "../src/lib/db";
import { resumeVersions } from "../src/lib/db/schema";
import { backupDatabase } from "../src/lib/db/backup";

const ROOT = path.join(process.cwd(), "output", "resumes");
const DAY_DIR = /^(\d{4}-\d{2})-(\d{2})_/; // run folder: starts with full date
const MONTH_DIR = /^\d{4}-\d{2}$/;
const DATE_DIR = /^\d{4}-\d{2}-\d{2}$/;

function moveRun(from: string, month: string, date: string, name: string) {
  const destDir = path.join(ROOT, month, date);
  fs.mkdirSync(destDir, { recursive: true });
  const dest = path.join(destDir, name);
  if (fs.existsSync(dest)) {
    console.log(`SKIP (exists): ${name}`);
    return 0;
  }
  fs.renameSync(from, dest);
  return 1;
}

let moved = 0;
if (fs.existsSync(ROOT)) {
  for (const entry of fs.readdirSync(ROOT)) {
    const full = path.join(ROOT, entry);
    if (!fs.statSync(full).isDirectory()) continue;
    const m = entry.match(DAY_DIR);
    if (m) {
      // legacy flat layout: output/resumes/<DATE_slug>
      moved += moveRun(full, m[1], `${m[1]}-${m[2]}`, entry);
    } else if (MONTH_DIR.test(entry)) {
      // month layout: check for run folders directly under the month
      for (const sub of fs.readdirSync(full)) {
        const subFull = path.join(full, sub);
        if (!fs.statSync(subFull).isDirectory() || DATE_DIR.test(sub)) continue;
        const sm = sub.match(DAY_DIR);
        if (sm) moved += moveRun(subFull, entry, `${sm[1]}-${sm[2]}`, sub);
      }
    }
  }
}
console.log(`folders moved: ${moved}`);

// Rewrite stored paths (html/pdf/txt) to the month/day layout.
const MIGRATED = /output[\\/]resumes[\\/]\d{4}-\d{2}[\\/]\d{4}-\d{2}-\d{2}[\\/]/;
const MONTH_ONLY = /(output[\\/]resumes[\\/]\d{4}-\d{2}[\\/])((\d{4}-\d{2}-\d{2})_[^\\/]+[\\/])/;
const FLAT = /(output[\\/]resumes[\\/])(((\d{4}-\d{2})-\d{2})_[^\\/]+[\\/])/;

function fix(p: string | null): string | null {
  if (!p || MIGRATED.test(p)) return p;
  const monthFixed = p.replace(MONTH_ONLY, (_all, a, b, date) => `${a}${date}/${b}`);
  if (monthFixed !== p) return monthFixed;
  return p.replace(FLAT, (_all, a, b, date, month) => `${a}${month}/${date}/${b}`);
}

const backup = await backupDatabase();
console.log(`db backup: ${backup}`);

const rows = await db.select().from(resumeVersions);
let updated = 0;
for (const r of rows) {
  const patch = {
    htmlPath: fix(r.htmlPath)!,
    pdfPath: fix(r.pdfPath),
    txtPath: fix(r.txtPath),
    dirPath: fix(r.dirPath ? r.dirPath + "/" : null)?.replace(/[\\/]$/, "") ?? r.dirPath,
  };
  if (
    patch.htmlPath !== r.htmlPath ||
    patch.pdfPath !== r.pdfPath ||
    patch.txtPath !== r.txtPath ||
    patch.dirPath !== r.dirPath
  ) {
    await db.update(resumeVersions).set(patch).where(eq(resumeVersions.id, r.id));
    updated++;
  }
}
console.log(`db rows updated: ${updated}`);

// Verify every stored html path exists.
let missing = 0;
for (const r of await db.select().from(resumeVersions)) {
  if (!fs.existsSync(r.htmlPath)) {
    console.error(`MISSING: ${r.htmlPath}`);
    missing++;
  }
}
console.log(missing === 0 ? "verify: all stored html paths exist ✓" : `verify: ${missing} missing files ✗`);
process.exit(missing === 0 ? 0 : 1);
