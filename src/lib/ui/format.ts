export function fmtDate(ms: number | Date | null | undefined): string {
  if (ms == null) return "—";
  const d = ms instanceof Date ? ms : new Date(ms);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function daysSince(ms: number | Date | null | undefined): number | null {
  if (ms == null) return null;
  const d = ms instanceof Date ? ms : new Date(ms);
  if (isNaN(d.getTime())) return null;
  return Math.floor((Date.now() - d.getTime()) / (1000 * 60 * 60 * 24));
}

export function scoreColor(score: number | null | undefined): string {
  if (score == null) return "text-muted";
  if (score >= 70) return "text-accent";
  if (score >= 50) return "text-warn";
  return "text-danger";
}
