# profile/ — your personal content

App code is shared and mergeable; everything about YOU lives in a git-ignored
`profile/` directory next to this one. Run `npm run profile:init` to scaffold
it, then provide:

| File | What it is |
|---|---|
| `master.json` | Content source of truth: your bullets, facts, metrics, keywords, bold terms. Validated by Zod on every load (`src/lib/master/schema.ts`). |
| `resume.html` | Your baseline resume — the visual source of truth the renderer mirrors. |
| `style.css` | The stylesheet for your resume (layout, print rules). |
| `character.md` | Optional. A plain bullet list describing your character/working style, used to ground the AI referral notes. See `character.md` in this folder for a template. |

Start `master.json` / `resume.html` / `style.css` from your own resume. If you
cloned this repo from someone, do NOT reuse their files — the whole point of
the tailoring pipeline is that YOUR baseline is the verified asset.

Upgrading from a pre-profile checkout (personal files at the repo root): the
app migrates them into `profile/` automatically on first run, or run
`npm run profile:init` to do it explicitly.
