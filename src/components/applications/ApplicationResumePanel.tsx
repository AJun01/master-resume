"use client";

import { ResumeEditor } from "@/components/resume/ResumeEditor";

export function ApplicationResumePanel({
  resumeVersionId,
  initialHtml,
  version,
}: {
  resumeVersionId: string;
  initialHtml: string;
  version: number;
}) {
  return (
    <div>
      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
        Latest resume (v{version})
      </h2>
      <ResumeEditor
        resumeVersionId={resumeVersionId}
        initialHtml={initialHtml}
        heightClass="h-[700px]"
      />
    </div>
  );
}
