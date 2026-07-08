"use client";

import { useEffect, useState } from "react";

type Field = "masterRaw" | "styleCss" | "characterMd" | "resumeHtml";

const SECTIONS: { field: Field; label: string; blurb: string; minH: string }[] = [
  {
    field: "masterRaw",
    label: "master.json",
    blurb: "Content SOT — bullets, facts, metrics. Validated on save.",
    minH: "min-h-[300px]",
  },
  {
    field: "styleCss",
    label: "style.css",
    blurb: "Visual SOT stylesheet — layout & print rules.",
    minH: "min-h-[160px]",
  },
  {
    field: "characterMd",
    label: "character.md",
    blurb: "Referral character profile (optional).",
    minH: "min-h-[160px]",
  },
  {
    field: "resumeHtml",
    label: "resume.html",
    blurb: "Visual SOT reference — DOM structure the renderer injects into.",
    minH: "min-h-[160px]",
  },
];

/**
 * Account profile editor: one collapsible section per profile file, each with
 * its own Save (PUT sends just that field). Validation errors from the API —
 * including master.json zod issues — render verbatim in a red box.
 */
export function ProfileEditor() {
  const [values, setValues] = useState<Record<Field, string>>({
    masterRaw: "",
    styleCss: "",
    characterMd: "",
    resumeHtml: "",
  });
  const [open, setOpen] = useState<Record<Field, boolean>>({
    masterRaw: true,
    styleCss: false,
    characterMd: false,
    resumeHtml: false,
  });
  const [loaded, setLoaded] = useState(false);
  const [empty, setEmpty] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState<Field | null>(null);
  const [saved, setSaved] = useState<Field | null>(null);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/account/profile");
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) throw new Error(data.error || "Failed to load profile");
        setEmpty(data.masterRaw == null);
        setValues({
          masterRaw: data.masterRaw ?? "",
          styleCss: data.styleCss ?? "",
          characterMd: data.characterMd ?? "",
          resumeHtml: data.resumeHtml ?? "",
        });
        setLoaded(true);
      } catch (e) {
        if (!cancelled) {
          setLoadError(e instanceof Error ? e.message : "Failed to load profile");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function save(field: Field) {
    setSaving(field);
    setErrors((prev) => ({ ...prev, [field]: undefined }));
    try {
      const res = await fetch("/api/account/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [field]: values[field] }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Save failed");
      setSaved(field);
      setTimeout(() => setSaved((s) => (s === field ? null : s)), 1500);
    } catch (e) {
      setErrors((prev) => ({
        ...prev,
        [field]: e instanceof Error ? e.message : "Save failed",
      }));
    } finally {
      setSaving(null);
    }
  }

  if (loadError) {
    return (
      <div className="rounded border-l-2 border-danger bg-danger/5 px-3 py-2 text-xs text-danger">
        {loadError}
      </div>
    );
  }

  if (!loaded) {
    return <p className="text-xs text-muted">Loading profile…</p>;
  }

  return (
    <div className="space-y-3">
      {empty && (
        <p className="rounded border border-line bg-surface px-3 py-2 text-xs text-muted">
          No profile stored yet — paste your content and save.
        </p>
      )}
      {SECTIONS.map(({ field, label, blurb, minH }) => (
        <div key={field} className="rounded-md border border-line bg-surface">
          <button
            type="button"
            onClick={() => setOpen((o) => ({ ...o, [field]: !o[field] }))}
            className="flex w-full items-center justify-between px-4 py-3 text-left"
          >
            <div>
              <div className="font-mono text-xs font-semibold text-ink">{label}</div>
              <div className="text-[11px] text-muted">{blurb}</div>
            </div>
            <span className="text-[11px] text-muted">
              {open[field] ? "▾" : "▸"}
            </span>
          </button>
          {open[field] && (
            <div className="border-t border-line p-3">
              <textarea
                value={values[field]}
                onChange={(e) =>
                  setValues((v) => ({ ...v, [field]: e.target.value }))
                }
                spellCheck={false}
                className={`w-full resize-y rounded border border-line bg-canvas p-2 font-mono text-[11px] leading-relaxed text-ink ${minH}`}
              />
              {errors[field] && (
                <div className="mt-2 whitespace-pre-wrap rounded border border-danger bg-danger/5 px-2 py-1.5 text-xs text-danger">
                  {errors[field]}
                </div>
              )}
              <div className="mt-2 flex items-center gap-2">
                <button
                  onClick={() => save(field)}
                  disabled={saving !== null}
                  className="rounded bg-accent px-2.5 py-1 text-[11px] font-medium text-white hover:bg-accent-hover disabled:opacity-50"
                >
                  {saving === field ? "Saving…" : "Save"}
                </button>
                {saved === field && (
                  <span className="text-[11px] text-muted">Saved ✓</span>
                )}
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
