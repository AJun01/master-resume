# Orphan-Line Tidy — development plan

**Goal:** replace the inaccurate char-count orphan heuristic with a **PDF-accurate, measure-then-confirm** tool: detect lines that hold only a word or two (mostly whitespace) by measuring the *actual rendered layout*, propose deleting 1-2 words from the offending `<li>`, show the user a confirmation dialog, and on approval apply + save. Also remove the old orphan machinery to speed up generation.

> Proposal for review. No code until approved.

## Why the current approach failed

Char-count estimation (`charsPerLine`) can't model a proportional font (Times New Roman), so it mislabels orphans. The only reliable signal is the **real rendered geometry** — how many line-boxes a bullet occupies and how full the last one is. The app already renders the PDF with puppeteer, so we measure there.

---

## Part 1 — Remove the old orphan machinery (and speed up generation)

Delete the per-run LLM tightening (one fewer model call per tailor → faster pipeline) and the char heuristic.

- **Delete** `src/lib/resume/orphan-fix.ts` and `src/lib/claude/prompts/orphan-tighten-v1.ts`.
- **Edit** `src/lib/tailor/pipeline.ts`: remove the `tightenOrphans(...)` block + its import.
- **Edit** `src/lib/tailor/objective.ts`: remove `ENABLE_ORPHAN_FIX`.
- **Edit** `src/lib/resume/visual-lint.ts`: remove the `visual.orphan-lines` check (the whole orphan loop).
- **Edit** `src/lib/resume/baseline.ts`: remove the now-unused `charsPerLine` field (+ interface entry).
- Net effect: generation does fewer steps; orphan-fixing becomes a separate, on-demand, PDF-accurate tool in the preview panel.

---

## Part 2 — New "Tidy line breaks" tool (on-demand, in the preview panel)

### Flow
1. User clicks **Tidy line breaks** in the preview panel.
2. Backend renders the current HTML in puppeteer **at the exact PDF layout**, measures every bullet `<li>`, and returns the orphan lines + a proposed word to remove for each.
3. A **confirmation dialog** lists each orphan: the bullet, the proposed deletion (struck-through), and the before→after. The user can accept the suggestion, pick a different word, or skip the bullet.
4. On confirm, the chosen word(s) are removed from the matching `<li>` in the HTML, the resume version is saved (existing PATCH), and the preview re-renders.

### Measurement — the correctness crux (`src/lib/resume/line-measure.ts`, new)
- Reuse puppeteer: **export `launchBrowser()`** from `pdf.ts` (or factor a small `puppeteer-util.ts`).
- **Match the PDF exactly**, not the screen: `await page.emulateMediaType("print")` and set the viewport width to the A4 print content width (≈794px − the `2.5rem` side margins) so `@media print` rules + wrapping match `page.pdf()`. *(This is why the old preview/char guesses were wrong; this is the fix.)*
- In `page.evaluate`, for each bullet `<li>` (selector `section.work li, section.project li`):
  - Build a `Range` over the `<li>` contents and call `range.getClientRects()` → one rect per rendered line. `lineCount = rects.length`.
  - If `lineCount >= 2`, take the last rect; `lastLineFill = lastRect.width / li.clientWidth`. Flag as **orphan** when `lastLineFill <= 0.20` (≈ a 1-2 word last line; threshold tunable).
  - Map the last line back to its words (walk word ranges, find those whose rects sit on the last line) → return `lastLineWords`.
  - Return per orphan: `{ index (li order), text, lineCount, lastLineFill, lastLineWords }`.

### Proposing the deletion
- Compute a **default removable word** per orphan, with **protected tokens never proposed**: anything inside `<b>…</b>`, any number/percentage/metric (`/\d/`), and capitalized proper nouns.
- Preference order for the suggestion: a low-value filler (article/adjective/adverb: "a", "the", "robust", "comprehensive", "various", "successfully", "extensive", "seamlessly") whose removal is plausible → else the trailing orphan word itself.
- **Verify it actually collapses**: in the *same* puppeteer pass, also measure a candidate-edited version of each orphan `<li>` (word removed) and only surface proposals that drop the line count. If the single-word removal doesn't collapse it, propose two words. (One extra `evaluate`, no extra browser launch.)
- The suggestion is **best-effort** — the dialog's human check is the real guarantee.

### Confirmation dialog (`src/components/applications/OrphanTidyDialog.tsx`, new)
- Lists each orphan bullet with the proposed word struck through and the resulting text.
- Per bullet: **Accept** (checkbox, default on) / **pick a different word** (click any non-protected word to toggle what gets removed) / **Skip**.
- Footer: "Apply N edits" / "Cancel". Shows count of lines reclaimed.

### Apply + save (`ApplicationWorkspace.tsx`, edit)
- Add the **Tidy line breaks** button next to the existing actions.
- On confirm: in the browser, `DOMParser` the current HTML, enumerate the same bullet `<li>` order, remove the confirmed word(s) from each matching `<li>` (operating on text nodes only, never inside `<b>` or on protected tokens), serialize back, `setCurrentHtml`, and **save via the existing `PATCH /api/resume-versions/[id]`**.
- Re-render preview; optionally auto-re-run Tidy once to catch any new orphan caused by reflow.

### API (`src/app/api/resume-versions/[id]/orphans/route.ts`, new)
- `POST { html }` → run `measureOrphanLines(html)` → return `{ orphans: [...] }`. Analysis only; saving stays on the existing PATCH. `runtime = "nodejs"`, short `maxDuration`.

## File inventory

**Remove:** `orphan-fix.ts`, `orphan-tighten-v1.ts` · edits to `pipeline.ts`, `objective.ts`, `visual-lint.ts`, `baseline.ts`.
**Add:** `src/lib/resume/line-measure.ts`, `src/app/api/resume-versions/[id]/orphans/route.ts`, `src/components/applications/OrphanTidyDialog.tsx` · edits to `pdf.ts` (export `launchBrowser`) and `ApplicationWorkspace.tsx`.

## Key decisions / risks

1. **Print-accuracy** is everything: must `emulateMediaType("print")` + A4 content width, or measurements won't match the PDF (the old bug). Highest-risk detail.
2. **Which word to remove** is a judgment call → kept human-in-the-loop via the dialog; the system only suggests + verifies collapse.
3. **Never touch protected tokens** (bold, numbers, proper nouns) — preserves facts/emphasis; the user confirms anyway.
4. **Performance:** one puppeteer launch per click (~1-2s). Acceptable for an on-demand button; reuses the PDF infra.
5. **Editing HTML safely:** operate on text nodes outside `<b>`; re-serialize via DOMParser to avoid breaking markup.

## Verification

- Unit-test the HTML word-removal helper (removes the right word, never inside `<b>`, preserves numbers).
- Manual: run on the Klaviyo resume that's currently full of orphans → confirm it flags exactly those lines, proposals collapse them, and the saved PDF drops to one page.
- Confirm generation got faster (one fewer LLM call) and no orphan code remains.

## Open questions for you

1. **Orphan threshold** — flag last lines ≤ **20%** full (≈ 1-2 words)? Looser (≤30%) catches more but may over-trigger.
2. **Auto-apply vs always-confirm** — you asked for a confirm dialog; keep it always-on, or add a "trust it, apply all" shortcut once you've seen it work?
3. **Re-run after apply** — auto-re-tidy once after applying (reflow can create a new orphan), or one pass per click?
