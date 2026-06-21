"use client";

import { useState } from "react";
import { ResumeEditor } from "@/components/resume/ResumeEditor";
import {
  OrphanTidyDialog,
  type OrphanLine,
  type OrphanRemoval,
} from "@/components/applications/OrphanTidyDialog";

/** Remove the words at the given global indices from one bullet <li>. Indices
 *  match the measurement's tokenization (text nodes in order, /\S+/ words).
 *  Operates on text nodes only and drops an emptied <b>. */
function removeWordsAtIndices(li: Element, indices: number[]) {
  const doc = li.ownerDocument!;
  const targets = new Set(indices);
  const walker = doc.createTreeWalker(li, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  let n: Node | null;
  while ((n = walker.nextNode())) nodes.push(n as Text);

  let gi = 0;
  for (const node of nodes) {
    const toks = (node.textContent ?? "").split(/(\s+)/); // keep whitespace tokens
    // map each word token to its global index, then remove from the end so the
    // token positions stay valid as we splice.
    const wordPositions: { tokIdx: number; globalIdx: number }[] = [];
    for (let j = 0; j < toks.length; j++) {
      if (!toks[j] || /^\s+$/.test(toks[j])) continue;
      wordPositions.push({ tokIdx: j, globalIdx: gi });
      gi++;
    }
    const drop = wordPositions
      .filter((p) => targets.has(p.globalIdx))
      .sort((a, b) => b.tokIdx - a.tokIdx);
    for (const p of drop) {
      const j = p.tokIdx;
      toks.splice(j, 1);
      if (j - 1 >= 0 && /^\s+$/.test(toks[j - 1] ?? "")) toks.splice(j - 1, 1);
      else if (/^\s+$/.test(toks[j] ?? "")) toks.splice(j, 1);
    }
    node.textContent = toks.join("");
    const parent = node.parentElement;
    if (
      (node.textContent ?? "").trim() === "" &&
      parent &&
      parent.tagName === "B" &&
      (parent.textContent ?? "").trim() === ""
    ) {
      parent.remove();
    }
  }

  // Collapse any double spaces the removals left behind.
  const tw2 = doc.createTreeWalker(li, NodeFilter.SHOW_TEXT);
  let m: Node | null;
  while ((m = tw2.nextNode())) {
    if (m.textContent && /\s{2,}/.test(m.textContent)) {
      m.textContent = m.textContent.replace(/\s{2,}/g, " ");
    }
  }
}

function applyRemovals(html: string, removals: OrphanRemoval[]): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const lis = Array.from(
    doc.querySelectorAll("section.work li, section.project li"),
  );
  for (const r of removals) {
    const li = lis[r.index];
    if (li) removeWordsAtIndices(li, r.wordIndices);
  }
  return "<!DOCTYPE html>\n" + doc.documentElement.outerHTML;
}

export function ApplicationWorkspace({
  resumeVersionId,
  initialHtml,
  version,
  qaPassed,
}: {
  resumeVersionId: string;
  initialHtml: string;
  version: number;
  qaPassed: boolean;
}) {
  const [html, setHtml] = useState(initialHtml); // controlled value for the editor
  const [currentHtml, setCurrentHtml] = useState(initialHtml); // live draft
  const [exporting, setExporting] = useState(false);
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const [exportErr, setExportErr] = useState<string | null>(null);

  const [tidying, setTidying] = useState(false);
  const [applying, setApplying] = useState(false);
  const [orphans, setOrphans] = useState<OrphanLine[] | null>(null);
  const [tidyMsg, setTidyMsg] = useState<string | null>(null);

  async function exportPdf() {
    setExporting(true);
    setExportMsg(null);
    setExportErr(null);
    try {
      const res = await fetch("/api/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resumeVersionId, html: currentHtml, force: !qaPassed }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Export failed");
      setExportMsg(
        `PDF saved (${data.pageCount} page${data.pageCount > 1 ? "s" : ""}): ${data.pdfPath}`,
      );
    } catch (e) {
      setExportErr(e instanceof Error ? e.message : "Export failed");
    } finally {
      setExporting(false);
    }
  }

  async function checkOrphans() {
    setTidying(true);
    setTidyMsg(null);
    setExportErr(null);
    try {
      const res = await fetch(`/api/resume-versions/${resumeVersionId}/orphans`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ html: currentHtml }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Measurement failed");
      const found = (data.orphans as OrphanLine[]) ?? [];
      if (!found.length) setTidyMsg("No orphan lines — the resume is tight.");
      else setOrphans(found);
    } catch (e) {
      setExportErr(e instanceof Error ? e.message : "Measurement failed");
    } finally {
      setTidying(false);
    }
  }

  async function applyTidy(removals: OrphanRemoval[]) {
    setApplying(true);
    try {
      const newHtml = applyRemovals(currentHtml, removals);
      const res = await fetch(`/api/resume-versions/${resumeVersionId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ html: newHtml }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Save failed");
      setHtml(newHtml);
      setCurrentHtml(newHtml);
      setOrphans(null);
      setTidyMsg(
        `Tidied ${removals.length} line${removals.length === 1 ? "" : "s"} & saved — re-export when ready.`,
      );
    } catch (e) {
      setExportErr(e instanceof Error ? e.message : "Save failed");
      setOrphans(null);
    } finally {
      setApplying(false);
    }
  }

  return (
    <div className="flex h-full flex-col">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">
          Resume · v{version}
        </h2>
        <div className="flex items-center gap-2">
          <button
            onClick={checkOrphans}
            disabled={tidying || exporting}
            className="rounded border border-line px-3 py-1.5 text-xs font-medium hover:bg-canvas disabled:opacity-50"
            title="Find lines that wrap a single word and trim them to fit one page"
          >
            {tidying ? "Checking…" : "Tidy line breaks"}
          </button>
          <button
            onClick={exportPdf}
            disabled={exporting}
            className="rounded bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-50"
          >
            {exporting ? "Generating PDF…" : "Export PDF"}
          </button>
        </div>
      </div>

      <ResumeEditor
        resumeVersionId={resumeVersionId}
        initialHtml={html}
        heightClass="h-[calc(100vh-220px)]"
        onHtmlChange={setCurrentHtml}
      />

      {(exportMsg || exportErr || tidyMsg) && (
        <p
          className={`mt-2 break-all text-xs ${exportErr ? "text-danger" : "text-muted"}`}
        >
          {exportErr ?? tidyMsg ?? exportMsg}
        </p>
      )}

      {orphans && (
        <OrphanTidyDialog
          orphans={orphans}
          applying={applying}
          onConfirm={applyTidy}
          onCancel={() => setOrphans(null)}
        />
      )}
    </div>
  );
}
