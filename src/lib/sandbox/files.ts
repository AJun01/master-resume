import { promises as fs } from "node:fs";
import path from "node:path";
import { SANDBOX_BASENAME, parseVersionFile, printFileName } from "./naming";

/**
 * Manual-tailor sandbox file layer (server-only, LOCAL feature: it edits
 * AJ's real files in ~/Desktop/Resume — the folder above the repo).
 * On a deployment those paths don't exist and the API reports
 * `available:false`; the page explains itself.
 *
 *   SANDBOX_DIR      (default: parent of cwd)          — where dated PDFs live
 *   SANDBOX_SRC_DIR  (default: SANDBOX_DIR/Resume_Yujun Liu) — resume.html + style.css
 */

export function sandboxDir(): string {
  return process.env.SANDBOX_DIR ?? path.resolve(process.cwd(), "..");
}

export function sandboxSrcDir(): string {
  return process.env.SANDBOX_SRC_DIR ?? path.join(sandboxDir(), "Resume_Yujun Liu");
}

export async function sandboxAvailable(): Promise<boolean> {
  try {
    await fs.access(path.join(sandboxSrcDir(), "resume.html"));
    return true;
  } catch {
    return false;
  }
}

export async function readSource(): Promise<{ html: string; css: string }> {
  const dir = sandboxSrcDir();
  const html = await fs.readFile(path.join(dir, "resume.html"), "utf8");
  const css = await fs
    .readFile(path.join(dir, "style.css"), "utf8")
    .catch(() => "");
  return { html, css };
}

/** Save the edited HTML back; keep one rolling backup of the previous state. */
export async function saveSource(html: string): Promise<void> {
  const file = path.join(sandboxSrcDir(), "resume.html");
  try {
    await fs.copyFile(file, `${file}.bak`);
  } catch {
    /* first save / missing file — no backup to roll */
  }
  await fs.writeFile(file, html, "utf8");
}

export interface SandboxVersion {
  file: string;
  label: string; // "2.13.26" | "original"
  dateIso: string; // resolved date for sorting/display
}

/** All dated siblings of the base name in SANDBOX_DIR, newest first. */
export async function listVersions(): Promise<SandboxVersion[]> {
  const dir = sandboxDir();
  const entries = await fs.readdir(dir).catch(() => [] as string[]);
  const out: SandboxVersion[] = [];
  for (const name of entries) {
    let mtimeYear: number | undefined;
    let mtime: Date | null = null;
    const probe = parseVersionFile(name, SANDBOX_BASENAME);
    // mtime is needed for the undated original AND any year-less suffix
    // ("5.25", "10:7") — i.e. whenever the label doesn't end in ".YY".
    const yearless = probe?.label != null && !/\.\d\d$/.test(probe.label);
    if (probe && (probe.date === null || yearless)) {
      // needs mtime (undated file, or year-less suffix)
      try {
        const st = await fs.stat(path.join(dir, name));
        mtime = st.mtime;
        mtimeYear = st.mtime.getFullYear();
      } catch {
        /* keep defaults */
      }
    }
    const v = parseVersionFile(name, SANDBOX_BASENAME, mtimeYear);
    if (!v) continue;
    const date = v.date ?? mtime ?? new Date(0);
    out.push({
      file: v.file,
      label: v.label ?? "original",
      dateIso: date.toISOString(),
    });
  }
  out.sort((a, b) => b.dateIso.localeCompare(a.dateIso));
  return out;
}

/** Inline style.css (and drop the local <link>) so preview/PDF are
 * self-contained — the browser iframe and puppeteer can't resolve ./style.css. */
export function inlineCss(html: string, css: string): string {
  const withoutLink = html.replace(
    /<link[^>]*href=["']\.\/?style\.css["'][^>]*>/i,
    "",
  );
  if (!css.trim()) return withoutLink;
  if (/<\/head>/i.test(withoutLink)) {
    return withoutLink.replace(/<\/head>/i, `<style>\n${css}\n</style></head>`);
  }
  return `<style>\n${css}\n</style>\n${withoutLink}`;
}

/** Write today's dated PDF per the naming convention; returns the filename. */
export async function writeDatedPdf(pdf: Uint8Array): Promise<string> {
  const name = printFileName();
  await fs.writeFile(path.join(sandboxDir(), name), pdf);
  return name;
}

/** Read one version PDF (caller must have validated the name). */
export async function readVersionPdf(name: string): Promise<Buffer> {
  return fs.readFile(path.join(sandboxDir(), name));
}
