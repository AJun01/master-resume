"use client";

import { useState } from "react";
import { ResumeEditor } from "@/components/resume/ResumeEditor";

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
  const [currentHtml, setCurrentHtml] = useState(initialHtml);
  const [exporting, setExporting] = useState(false);
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const [exportErr, setExportErr] = useState<string | null>(null);

  async function exportPdf() {
    setExporting(true);
    setExportMsg(null);
    setExportErr(null);
    try {
      const res = await fetch("/api/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resumeVersionId,
          html: currentHtml,
          force: !qaPassed,
        }),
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

  return (
    <div className="flex h-full flex-col">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">
          Resume · v{version}
        </h2>
        <button
          onClick={exportPdf}
          disabled={exporting}
          className="rounded bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-50"
        >
          {exporting ? "Generating PDF…" : "Export PDF"}
        </button>
      </div>

      <ResumeEditor
        resumeVersionId={resumeVersionId}
        initialHtml={initialHtml}
        heightClass="h-[calc(100vh-220px)]"
        onHtmlChange={setCurrentHtml}
      />

      {(exportMsg || exportErr) && (
        <p
          className={`mt-2 break-all text-xs ${exportErr ? "text-danger" : "text-muted"}`}
        >
          {exportErr ?? exportMsg}
        </p>
      )}
    </div>
  );
}
