import { launchBrowser } from "./pdf";

/** A word in a bullet, with flags for the tidy dialog. */
export interface BulletWord {
  text: string;
  bold: boolean;
  /** Locked = never auto-removable (bold term or contains a number). */
  locked: boolean;
}

/** A bullet that wraps to >=2 lines with a near-empty last line. */
export interface OrphanLine {
  /** Index of this <li> among all work+project bullets, in document order. */
  index: number;
  /** Full plain text of the bullet (whitespace-collapsed). */
  text: string;
  lineCount: number;
  /** Last line width / widest line width (0..1). Low = orphan. */
  lastLineFill: number;
  /** Every word in the bullet, in order. */
  words: BulletWord[];
  /** Word indices the system suggests deleting (verified to drop a line). */
  suggested: number[];
}

// A4 at 96dpi. With `@media print` emulated, the body's 2.5rem side margins
// apply, so wrapping matches the exported PDF.
const A4_WIDTH_PX = 794;
const A4_HEIGHT_PX = 1123;

/**
 * Render the resume HTML at the EXACT PDF layout and report bullets whose last
 * wrapped line is a near-empty orphan. For each, it finds a FILLER word
 * (article/padding word) whose removal actually collapses the line (verified by
 * re-measuring a clone) — so the suggested edit keeps the sentence readable,
 * unlike deleting the orphan word itself.
 */
export async function measureOrphanLines(
  html: string,
  threshold = 0.2,
): Promise<OrphanLine[]> {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: A4_WIDTH_PX, height: A4_HEIGHT_PX });
    await page.emulateMediaType("print");
    await page.setContent(html, { waitUntil: "load" });

    return await page.evaluate((thresh: number) => {
      // Padding words that are safe to drop without breaking grammar/meaning.
      const FILLERS = new Set([
        "a", "an", "the", "robust", "comprehensive", "extensive", "various",
        "successfully", "seamlessly", "effectively", "efficiently", "highly",
        "significantly", "dynamic", "overall", "fully", "multiple", "several",
        "key", "core", "advanced", "modern", "custom", "more", "that",
      ]);

      function lineTops(node: Element): number[] {
        const range = document.createRange();
        range.selectNodeContents(node);
        const rects = Array.from(range.getClientRects()).filter(
          (r) => r.width > 0 && r.height > 0,
        );
        const tops: number[] = [];
        for (const r of rects) {
          if (!tops.some((t) => Math.abs(t - r.top) < 4)) tops.push(r.top);
        }
        return tops.sort((a, b) => a - b);
      }

      function lineGeom(node: Element) {
        const range = document.createRange();
        range.selectNodeContents(node);
        const rects = Array.from(range.getClientRects()).filter(
          (r) => r.width > 0 && r.height > 0,
        );
        const lines: { top: number; left: number; right: number }[] = [];
        for (const r of rects) {
          const l = lines.find((x) => Math.abs(x.top - r.top) < 4);
          if (l) {
            l.left = Math.min(l.left, r.left);
            l.right = Math.max(l.right, r.right);
          } else {
            lines.push({ top: r.top, left: r.left, right: r.right });
          }
        }
        return lines.sort((a, b) => a.top - b.top);
      }

      // Remove the word at global index `target` from a node's text (in place).
      function removeWordAt(root: Element, target: number) {
        let idx = 0;
        const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let n: Node | null;
        while ((n = w.nextNode())) {
          const toks = (n.textContent ?? "").split(/(\s+)/);
          for (let j = 0; j < toks.length; j++) {
            if (!toks[j] || /^\s+$/.test(toks[j])) continue;
            if (idx === target) {
              toks.splice(j, 1);
              if (j - 1 >= 0 && /^\s+$/.test(toks[j - 1] ?? "")) toks.splice(j - 1, 1);
              else if (/^\s+$/.test(toks[j] ?? "")) toks.splice(j, 1);
              n.textContent = toks.join("");
              return;
            }
            idx++;
          }
        }
      }

      const lis = Array.from(
        document.querySelectorAll("section.work li, section.project li"),
      );
      const out: OrphanLine[] = [];

      lis.forEach((li, index) => {
        const lines = lineGeom(li);
        if (lines.length < 2) return;
        const last = lines[lines.length - 1];
        const maxWidth = Math.max(...lines.map((l) => l.right - l.left)) || 1;
        const fill = (last.right - last.left) / maxWidth;
        if (fill > thresh) return;

        // Tokenize the whole bullet (in order) + flag bold/locked, and count
        // how many words sit on the last line.
        const words: { text: string; bold: boolean; locked: boolean }[] = [];
        let lastLineWordCount = 0;
        const walker = document.createTreeWalker(li, NodeFilter.SHOW_TEXT);
        let node: Node | null;
        while ((node = walker.nextNode())) {
          const content = node.textContent ?? "";
          const re = /\S+/g;
          let m: RegExpExecArray | null;
          while ((m = re.exec(content))) {
            const el = node.parentElement;
            const bold = !!(el && el.closest("b"));
            words.push({ text: m[0], bold, locked: bold || /\d/.test(m[0]) });
            const wr = document.createRange();
            wr.setStart(node, m.index);
            wr.setEnd(node, m.index + m[0].length);
            const rect = wr.getBoundingClientRect();
            if (rect.width > 0 && Math.abs(rect.top - last.top) < 4) {
              lastLineWordCount++;
            }
          }
        }
        if (lastLineWordCount > 2) return; // only a genuine 1-2 word orphan

        // Find a FILLER whose removal drops a line (test latest-first: a filler
        // nearer the orphan is more likely to pull it up + reads least changed).
        const baseLines = lines.length;
        const ul = li.parentElement;
        const fillerIdx = words
          .map((w, i) => (!w.locked && FILLERS.has(w.text.toLowerCase()) ? i : -1))
          .filter((i) => i >= 0);
        let suggested: number[] = [];
        if (ul) {
          for (let k = fillerIdx.length - 1; k >= 0; k--) {
            const clone = li.cloneNode(true) as Element;
            removeWordAt(clone, fillerIdx[k]);
            ul.appendChild(clone);
            const collapsed = lineTops(clone).length < baseLines;
            ul.removeChild(clone);
            if (collapsed) {
              suggested = [fillerIdx[k]];
              break;
            }
          }
        }

        out.push({
          index,
          text: (li.textContent ?? "").replace(/\s+/g, " ").trim(),
          lineCount: baseLines,
          lastLineFill: fill,
          words,
          suggested,
        });
      });

      return out;
    }, threshold);
  } finally {
    await browser.close();
  }
}
