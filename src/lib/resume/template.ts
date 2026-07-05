import { promises as fs } from "node:fs";
import { profilePath } from "../profile/paths";

/** Path to the SSOT stylesheet (profile dir). */
export function styleCssPath(): string {
  return profilePath("style.css");
}

const FONT_AWESOME_CDN =
  "https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0/css/all.min.css";

let cssCache: { mtimeMs: number; css: string } | null = null;

/** Read the SSOT style.css, cached by mtime. */
export async function loadStyleCss(): Promise<string> {
  const stat = await fs.stat(styleCssPath());
  if (cssCache && cssCache.mtimeMs === stat.mtimeMs) return cssCache.css;
  const css = await fs.readFile(styleCssPath(), "utf8");
  cssCache = { mtimeMs: stat.mtimeMs, css };
  return css;
}

/**
 * Wrap rendered section HTML in the same document shell as resume.html.
 * CSS is inlined so the file is self-contained for puppeteer/PDF and for
 * direct preview in an iframe (no relative path dependency).
 */
export function wrapDocument(opts: {
  title: string;
  bodyInner: string;
  css: string;
}): string {
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${opts.title}</title>
    <link rel="stylesheet" href="${FONT_AWESOME_CDN}" />
    <style>
${opts.css}
    </style>
  </head>
  <body>
${opts.bodyInner}
  </body>
</html>`;
}
