import type { Browser, LaunchOptions } from "puppeteer";
import type { QaFinding } from "../qa/types";

/**
 * Launch a headless Chrome for PDF rendering.
 *
 * Puppeteer normally downloads a pinned Chrome build into its cache during
 * `npm install`. If that download was skipped or failed the bundled browser is
 * missing and `launch()` throws "Could not find Chrome (ver. …)". To keep the
 * local tool working without forcing a ~150MB download, we fall back to a
 * Google Chrome that's already installed on the machine (`channel: "chrome"`)
 * before giving up with an actionable error.
 */
export async function launchBrowser(): Promise<Browser> {
  // Lazy import keeps puppeteer out of the edge/client bundle.
  const puppeteer = (await import("puppeteer")).default;
  const baseOpts: LaunchOptions = {
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  };

  // Allow an explicit override for non-standard installs.
  const explicit = process.env.PUPPETEER_EXECUTABLE_PATH;
  if (explicit) {
    return puppeteer.launch({ ...baseOpts, executablePath: explicit });
  }

  try {
    // Preferred: puppeteer's own managed (bundled) Chrome.
    return await puppeteer.launch(baseOpts);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const missingBrowser =
      msg.includes("Could not find Chrome") ||
      msg.includes("Could not find expected browser") ||
      msg.includes("Browser was not found");
    if (!missingBrowser) throw err;

    try {
      // Fallback: a system-installed Google Chrome (stable channel).
      return await puppeteer.launch({ ...baseOpts, channel: "chrome" });
    } catch {
      throw new Error(
        "PDF export needs a Chrome browser but none was found. Run " +
          "`npx puppeteer browsers install chrome` in the project directory, " +
          "or install Google Chrome and retry. You can also point " +
          "PUPPETEER_EXECUTABLE_PATH at an existing Chrome binary.\n" +
          `Original error: ${msg}`,
      );
    }
  }
}

/**
 * Neutralize the legacy print layout that vertically-centers the page with a
 * fixed `height: 100vh` + `justify-content: center`. That layout clips the
 * header off the top and spills a blank 2nd page the instant content is even a
 * hair over one page. We override it to natural top-down flow.
 *
 * This runs at PDF-generation time so it fixes ALREADY-STORED resumes (whose
 * HTML baked in the old CSS) without needing to re-tailor — newly rendered
 * resumes already carry the fixed style.css. `!important` + late source order
 * guarantees the override wins.
 */
const PRINT_LAYOUT_OVERRIDE = `<style id="pdf-print-fix">@media print {
  body {
    display: block !important;
    height: auto !important;
    min-height: 0 !important;
    justify-content: initial !important;
    margin: 1rem 2.5rem !important;
  }
}</style>`;

function injectPrintFix(html: string): string {
  if (html.includes("</head>")) {
    return html.replace("</head>", `${PRINT_LAYOUT_OVERRIDE}</head>`);
  }
  if (html.includes("</body>")) {
    return html.replace("</body>", `${PRINT_LAYOUT_OVERRIDE}</body>`);
  }
  return html + PRINT_LAYOUT_OVERRIDE;
}

/**
 * Render the SSOT HTML to a text-based A4 PDF using puppeteer, and measure
 * whether it stays a single page. PDF is generated from the exact same HTML
 * that previews in the UI, so visual fidelity matches the verified resume.
 */
export async function htmlToPdf(html: string): Promise<{
  pdf: Buffer;
  pageCount: number;
  findings: QaFinding[];
}> {
  const browser = await launchBrowser();

  try {
    const page = await browser.newPage();
    await page.emulateMediaType("print");
    await page.setContent(injectPrintFix(html), { waitUntil: "load" });

    // Measure rendered height at A4 width to estimate page count.
    const metrics = await page.evaluate(() => {
      const body = document.body;
      const html = document.documentElement;
      const height = Math.max(
        body.scrollHeight,
        body.offsetHeight,
        html.clientHeight,
        html.scrollHeight,
        html.offsetHeight,
      );
      return { height };
    });

    const pdfData = await page.pdf({
      format: "A4",
      printBackground: true,
      preferCSSPageSize: true,
      margin: { top: "0", bottom: "0", left: "0", right: "0" },
    });
    const pdf = Buffer.from(pdfData);

    // A4 at 96dpi ≈ 1123px tall. Allow a small tolerance.
    const A4_PX = 1123;
    const pageCount = Math.max(1, Math.ceil(metrics.height / A4_PX));

    const findings: QaFinding[] = [];
    if (pageCount > 1) {
      findings.push({
        check: "pdf.single-page",
        severity: "warning",
        message: `Rendered resume spans ~${pageCount} pages (height ${metrics.height}px). Trim a bullet or two to keep it to one page.`,
      });
    }

    return { pdf, pageCount, findings };
  } finally {
    await browser.close();
  }
}
