import {
  STATUS_META,
  type ApplicationStatus,
} from "@/lib/applications/status-meta";

const GROUP_CLASS: Record<string, string> = {
  pre: "bg-canvas text-muted",
  applied: "bg-accent/10 text-accent",
  interview: "bg-warn/10 text-warn",
  terminal: "bg-danger/10 text-danger",
};

export function StatusBadge({ status }: { status: string }) {
  const meta = STATUS_META[status as ApplicationStatus] ?? {
    label: status,
    group: "pre",
  };
  return (
    <span
      className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${GROUP_CLASS[meta.group]}`}
    >
      {meta.label}
    </span>
  );
}
