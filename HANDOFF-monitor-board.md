# Handoff: Implement new Monitor Board UI from Claude Design

## Task

Reimplement the **Monitor Board** page (`src/app/page.tsx`) to match a new design created in Claude's design mode. Visual redesign only — same data, same behavior, same routes.

## Step 1 — Import the design

Use the claude_design MCP (`https://api.anthropic.com/v1/design/mcp`, auth via `/design-login`) to import this project:

https://claude.ai/design/p/da99afc5-9c17-45af-a911-ebf84474ddfc?file=Monitor+Board.dc.html

Implement: `Monitor Board.dc.html`

The design HTML is the source of truth for layout, spacing, colors, and typography. Translate it into the existing Tailwind setup — do not paste raw HTML/CSS wholesale.

## Step 2 — Know the target

- Page: `src/app/page.tsx` (269 lines) — an async **server component** (`export const dynamic = "force-dynamic"`), title "Monitor Board".
- Data comes from `getBoardData()` in `src/lib/applications/analytics.ts`. Prefer keeping the data contract unchanged; if the design needs extra fields, extend `getBoardData` rather than adding client-side fetching.
- Shared pieces: `StatusBadge` (`src/components/StatusBadge.tsx`), `fmtDate` / `scoreColor` (`src/lib/ui/format.ts`), nav shell in `src/app/layout.tsx`.
- Tailwind uses custom tokens (`bg-canvas`, `bg-surface`, `border-line`, `text-muted`, `bg-accent`, `bg-accent-hover`) — defined in `tailwind.config.ts` / `globals.css`. Map the design's palette onto these tokens (update token values if the design changes the palette globally) instead of hardcoding hex values per element.

## Functionality that must survive the redesign

- Empty state (0 applications) with "Tailor a Resume" CTA → `/tailor`
- Header actions: Download backup (`GET /api/backup`), Backup now (`POST /api/backup` form), Sync Gmail (`POST /api/gmail/sync` form), New tailor link
- Funnel visualization (status counts) and the applications table: company/role, StatusBadge, ATS score (`scoreColor`), variant (`baseline`/`tailored`), dates, links to `/applications/[id]`
- All statuses via constants from `src/lib/applications/status-meta.ts` — never hardcode status strings

## Guardrails

- **Scope: UI only.** Do not touch the tailoring pipeline (`src/lib/tailor/`, `src/lib/ats/`, `src/lib/quality/`, `src/lib/resume/`), prompts, or DB schema. See `CLAUDE.md` — the conservatism gates are load-bearing.
- Keep server/client boundaries: the page stays a server component; extract client components only where the design needs interactivity (`"use client"` leaf components under `src/components/`).
- **Uncommitted WIP exists** — 8 modified files from a prior debugging session (`gmail/sync`, `gmail/client`, `db/settings`, `resume/pdf.ts`, `resume/density.ts`, `ResumeEditor.tsx`, `style.css`, `api/gmail/sync/route.ts`). Do NOT revert, reformat, or commit over them. Ideally commit the redesign separately from these.
- `resume.html` / `style.css` at repo root are the resume's visual SOT — unrelated to the app UI, don't touch.

## If the design covers more than the board

The share file is `Monitor Board.dc.html` only. If the design system (fonts/colors/radius) is meant to apply app-wide, update the Tailwind tokens + `layout.tsx` nav so `/tailor`, `/applications`, `/emails` inherit it — but don't restructure those pages in this pass.

## Verify

1. `npx tsc --noEmit` and `npm run lint` pass
2. `npm run dev` → check `/` in both states: with data and empty (empty state renders when DB has 0 applications)
3. All buttons/links still hit their endpoints (backup, gmail sync, tailor, application detail)
4. Compare side-by-side against the design render for spacing/colors
