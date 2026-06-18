import type { QaFinding } from "../qa/types";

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
  // Lazy import keeps puppeteer out of the edge/client bundle.
  const puppeteer = (await import("puppeteer")).default;
  const browser = await puppeteer.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });

  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: "load" });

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
