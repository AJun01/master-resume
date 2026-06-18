import { randomUUID } from "node:crypto";

/** Short, sortable-ish id prefixed by entity type for readable foreign keys. */
export function newId(prefix: string): string {
  return `${prefix}_${randomUUID().slice(0, 12)}`;
}

/** Normalize a company/role string for matching & uniqueness. */
export function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/\b(inc|llc|ltd|corp|co|gmbh|company)\b\.?/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Slug for filesystem paths (PascalCase-ish, no spaces). */
export function slug(s: string): string {
  return (
    s
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 50) || "untitled"
  );
}
