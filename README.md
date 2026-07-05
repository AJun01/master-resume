# Resume Tailor

A full-stack platform that performs **conservative micro-tuning** of a resume against each job description (JD), with ATS/HR quality gates, application tracking, and Gmail-driven status automation.

## Core principle: conservative micro-tuning

The baseline resume (`profile/resume.html`) already earns interviews **without** any JD tailoring, so its wording, metrics, density, and layout are treated as **verified assets**. The system's job is to make minimal, surgical adjustments — never to rewrite a working resume into generic AI prose.

- **Baseline is the default.** Every bullet defaults to its master text; changes require a JD-cited reason.
- **Change budget.** At most ~30% of bullets may be reworded/excluded; exceeding this is a QA blocker.
- **Diff-first.** Output is a change-set you can review, not a fresh document.
- **Facts are protected.** Numbers/metrics must survive verbatim; fabrication is a blocker.
- **Measurable lift.** Mark some applications as the untailored `baseline` control to measure whether tailoring actually improves interview rate.

## Source-of-truth files

| File | Role |
|---|---|
| `profile/master.json` | Content SOT — bullets, facts, metrics, keywords, bold terms. Text stays in sync with `resume.html`. |
| `profile/resume.html` + `profile/style.css` | Visual SOT — DOM structure, layout, print rules. The renderer injects content into this exact structure. |

## Architecture

```
JD ──▶ Pass 1: JD Analyzer (Claude)  ──▶ keywords / seniority / archetype
master.json + analysis ──▶ Pass 2: Conservative Tailor (Claude) ──▶ keep/reorder/reword/exclude diff
        ──▶ Resolve (enforce keep=verbatim, skills=permutation)
        ──▶ Render SSOT HTML ──▶ Pass 3: QA Gate
                                   ├─ ATS keyword score + format-lint
                                   ├─ fact-check (metric grounding)
                                   ├─ diff-check (change budget / over-tuning)
                                   ├─ hr-lint (passive voice, cliché, stuffing)
                                   └─ visual-lint (structure, density, bold)
        ──▶ persist (SQLite) + write artifacts ──▶ PDF export (gated on QA)
```

### Tech stack
- **Next.js 15** (App Router, API routes) + **TypeScript** + **Tailwind**
- **SQLite** via **Drizzle ORM** (schema auto-created on boot)
- **@anthropic-ai/sdk** (server-side only; key never reaches the browser)
- **puppeteer** for text-based PDF generation from the SSOT HTML
- **googleapis** for Gmail OAuth + read-only polling

## Setup

```bash
# 1. install
npm install

# 2. configure environment
cp .env.local.example .env.local
#   set ANTHROPIC_API_KEY (required)
#   set GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET for Gmail (optional, Phase 4)

# 3. run
npm run dev
# open http://localhost:3000
```

The SQLite database (`data/app.db`) and generated resumes (`output/resumes/`) are created automatically and are git-ignored.

## Usage

1. **Tailor** (`/tailor`): paste a JD, optionally set company/role/channel, click *Tailor Resume*. Review the ATS score, QA findings, and the highlighted diff, then preview the rendered resume.
2. **Export**: complete the pre-apply checklist, then *Export PDF* (blocked if QA has blockers, unless you explicitly override).
3. **Track** (`/applications`): manage status; the timeline records every transition. Export CSV for offline analysis.
4. **Board** (`/`): pipeline funnel, channel conversion, tailored-vs-baseline lift, and pending queues (QA blocked, not-yet-applied, ghost risk, emails to review).
5. **Gmail** (Phase 4): click *Sync Gmail* (authorize on first use). Recruiting emails are parsed by Claude; high-confidence matches auto-update status, the rest go to `/emails` for one-click triage.

### Gmail (Google Cloud) setup
1. Create a project at <https://console.cloud.google.com/>.
2. Enable the **Gmail API** (APIs & Services → Library).
3. Create an **OAuth client ID** (Web application) with redirect URI `http://localhost:3000/api/gmail/callback`.
4. Add yourself as a test user on the OAuth consent screen.
5. Put the client id/secret in `.env.local`, then click *Sync Gmail* on the board.


## Personal content lives in `profile/` (git-ignored)

Your `master.json`, `resume.html`, `style.css`, and optional `character.md`
(referral character profile) live in a git-ignored `profile/` directory —
app code stays mergeable across users. Run `npm run profile:init` to scaffold
it (see `profile.example/README.md`).

**Upgrading a pre-profile checkout** (personal files at the repo root):

1. Back up YOUR files first: `cp master.json resume.html style.css ~/rt-backup/`
2. Commit or stash your local changes, then merge/pull the new version.
   For modify/delete conflicts on the three personal files, accept the deletion.
3. `npm run profile:init` — then place your backed-up files in `profile/`
   and write your own `profile/character.md`.
4. `npm run migrate:output` — one-time move of `output/resumes/` to the
   month/day layout + DB path rewrite (WAL-safe backup taken automatically).
5. `npm run dev`. Your `data/` and `output/` are untouched throughout.

## Data persistence (local-only)

All application data lives in a local **SQLite** database at `data/app.db` and **persists across restarts** — turning the server off does not lose anything. Generated resumes live in `output/resumes/`. Both are git-ignored (your data stays on your machine).

Durability is hardened for a single-user local tool:
- **WAL journal + `synchronous = FULL`** — a committed write is fsync'd to disk, surviving app crashes and power loss.
- **Auto-checkpoint** folds the write-ahead log back into `app.db` so the main file stays current.
- **Graceful-shutdown checkpoint** — on `SIGINT`/`SIGTERM`/exit the WAL is flushed so `app.db` is self-contained.
- **Auto-backup on boot** — each time the server starts it snapshots the previous session's data (if >30 min since the last backup) to `data/backups/`.

### Backups & restore

| Action | Command / UI |
|---|---|
| Binary backup (WAL-safe, full DB) | `npm run db:backup` → `data/backups/app-<ts>.db` (keeps last 20) |
| JSON snapshot (portable, git-friendly) | `npm run db:snapshot` → `data/snapshots/snapshot-<ts>.json` |
| Fold WAL into `app.db` | `npm run db:checkpoint` |
| Download snapshot from UI | Board → **Download backup** (`GET /api/backup`) |
| Make a backup from UI | Board → **Backup now** (`POST /api/backup`) |
| Restore a JSON snapshot | `npm run db:restore -- data/snapshots/<file>.json` (replaces all rows; takes a safety backup first) |
| Restore a binary backup | stop the server, then `npm run db:restore -- data/backups/<file>.db` |

> The binary backup uses SQLite's online backup API, so it captures everything including un-checkpointed WAL data — a plain `cp data/app.db` can miss recent writes, so prefer `npm run db:backup`.

To move your data to another machine, copy the whole `data/` folder, or use a JSON snapshot.

## Output layout

```
output/resumes/{YYYY-MM}/{YYYY-MM-DD}/{YYYY-MM-DD}_{Company}_{Role}/
  Resume_AJ_Liu_{Company}_{Role}_{date}.html   # SSOT-conformant
  Resume_AJ_Liu_{Company}_{Role}_{date}.pdf    # generated on export
  Resume_AJ_Liu_{Company}_{Role}_{date}.txt    # ATS-debug plain text
  tailor_result.json  jd_analysis.json  qa_report.json  jd.txt
```

## Scripts
- `npm run dev` — dev server
- `npm run build` / `npm run start` — production build/run
- `npm run db:push` — sync Drizzle schema (optional; tables also auto-create)
