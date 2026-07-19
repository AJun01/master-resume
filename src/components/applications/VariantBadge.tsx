import {
  VARIANT_META,
  type ApplicationVariant,
} from "@/lib/applications/status-meta";

/** Small variant tag (Tailored / Baseline / Manual). Server- and client-safe. */
export function VariantBadge({ variant }: { variant: string }) {
  const meta =
    VARIANT_META[variant as ApplicationVariant] ?? VARIANT_META.tailored;
  return (
    <span
      className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${meta.badgeClass}`}
    >
      {meta.label}
    </span>
  );
}
