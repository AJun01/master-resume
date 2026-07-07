import { currentUserId } from "../auth/current-user";
import { getProfileContent } from "../profile/store";

const FONT_AWESOME_CDN =
  "https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0/css/all.min.css";

/** Read the current user's SSOT style.css (profile store handles caching). */
export async function loadStyleCss(userId?: string): Promise<string> {
  const uid = userId ?? (await currentUserId());
  return (await getProfileContent(uid)).styleCss;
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
