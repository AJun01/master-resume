const REQUIRED_SECTIONS = [
  "EDUCATION",
  "SKILLS",
  "WORK EXPERIENCE",
  "PROJECTS",
];

export interface HtmlLintIssue {
  severity: "warning" | "error";
  message: string;
}

/** Lightweight structural checks for manually edited HTML. */
export function lintResumeHtml(html: string): HtmlLintIssue[] {
  const issues: HtmlLintIssue[] = [];

  if (!html.trim()) {
    issues.push({ severity: "error", message: "HTML is empty." });
    return issues;
  }

  if (/<table[\s>]/i.test(html)) {
    issues.push({
      severity: "error",
      message: "Avoid <table> layouts — ATS parsers misread them.",
    });
  }

  for (const sec of REQUIRED_SECTIONS) {
    if (!html.includes(`<h3>${sec}</h3>`)) {
      issues.push({
        severity: "error",
        message: `Missing section header: ${sec}.`,
      });
    }
  }

  if (!html.includes("<header>")) {
    issues.push({
      severity: "warning",
      message: "Contact <header> block not found.",
    });
  }

  if (!html.includes("<style")) {
    issues.push({
      severity: "warning",
      message: "No inlined <style> — preview may look unstyled.",
    });
  }

  return issues;
}
