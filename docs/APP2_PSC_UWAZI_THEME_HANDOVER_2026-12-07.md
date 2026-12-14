# PSC Uwazi theme: hand-over status (7 December 2026)

Status of the work to add a 10th colour theme, **PSC Uwazi** (`data-theme="psc-uwazi"`), that gives app2 the look of the UWAZI system. Use this note to pick the work up in a new session or on another account.

## Where the work is

- **Branch:** `claude/psc-uwazi-theme-413ab9`, in the worktree `C:\Users\Admin\psc-app2\.claude\worktrees\psc-uwazi-theme-413ab9`.
- **Main commit:** `dcb2062` "Add PSC Uwazi theme and fix report editor ribbon contrast".
- **Not pushed, not merged, no pull request.** The user asked to be consulted before any push or merge.
- **Source of the look (read-only, never edit):** `D:\UWAZI-GROUP-REPO`, branch `dominic`, files `src/PSC.Uwazi/wwwroot/css/theme.css`, `uwazi.css` and `uw-desk.css`.

## What is done

| Area | Status |
|---|---|
| Theme name registered (`src/theme-preferences.ts`, `src/api.ts`, Settings picker in `src/App.tsx`, swatch in `src/settings.css`, zod enum in `backend/src/app.js`) | Done |
| Canonical token file `src/psc-uwazi-theme.css`, imported last in `src/app-styles.css`; every rule scoped to `html[data-theme="psc-uwazi"]` | Done |
| Migration `backend/migrations/20261207_01_psc_uwazi_theme.sql` (widens `user_preferences_theme_mode_check`), one line in `backend/src/production-migration-plan.js` | Done |
| Migration applied to the shared design database `psc_app2_design` | Done, with the user's approval. That database has no migration ledger table, so nothing was recorded in one. |
| Test `PSC Uwazi is an additive persisted theme...` in `backend/test/report-builder-routing.test.js` | Done, passing |
| Report editor ribbon contrast fixes (see below) | Done, measured in all 10 themes |
| Front-end build (`npm.cmd run build`) | Passes |
| Backend tests (`npm.cmd test` in `backend/`) | 1508 pass; only the 3 known environmental failures (report-review-comments, report-version-compare, user-account-security-phase1) |

### Deliberate deviation from the brief

`backend/src/schema.sql` was **not** edited. The production migrator pins its checksum as the baseline (`baseline.sha256` in `production-migration-plan.js`). Editing it would make every existing production database refuse to migrate. The new migration carries the constraint change instead. The existing `schema.sql` assertion in the PSC Slate test still passes unchanged.

### Ribbon contrast fixes

- **Executive Gold:** pressed format buttons ("Left", "Paragraph", "Italic") rendered black on black, because the ribbon `.active` rule in `src/styles/executive-gold-records.css` outranked the pressed style. The ribbon tabs on the navy command row had black text (1.2:1). The fixes are in `src/styles/executive-gold-readers.css`.
- **All themes:** the active ribbon tab was white on `#b28a2e` (3.2:1). It now uses `--app2-report-gold-strong: #8a6a1f` (5.0:1). Pressed format buttons now show a soft-gold state. The fix is in `src/modules/report-builder/styles/report-editor-standard.css`.

### PSC Uwazi details worth knowing

- `--yellow` stays dark (`#8a5600`) because about 136 shared rules use it as a text colour. Controls that paint `var(--yellow)` behind dark text are listed in one override block in `psc-uwazi-theme.css` and get PSC gold behind PSC black (6.1:1). If a new gold-background control appears with poor contrast, add its selector to that block.
- Header bands: `.assignment-page-head`, `.workspace-command-header` and `.module-command-centre-head` get the UWAZI `.uw-work-head` gradient and stripe. Chips inside them use the translucent `.uw-stat` look.
- The button minimum width uses UWAZI's small size (104px) and only applies to labelled action buttons, so toolbars do not overflow.

## Verified in the browser

Screenshots of the dashboard, an assignment, the report editor ribbon, the users table, Settings → Themes and the login page after logout are in the session notes folder `side-session-notes\local_ee452969-d311-4cc2-aa40-b36e2d200110\psc-uwazi-screenshots\`.

- Choosing PSC Uwazi in Settings → Themes applies it at once and stores it on the device.
- It stays after a refresh.
- After a logout (clearing only this tab's session), the login page still uses PSC Uwazi.
- A contrast sweep on the dashboard, assignment and users pages found no text below WCAG AA.

## Still to do

1. **Re-check "Save theme"** in Settings now that the migration is applied. Before the migration it failed with a CHECK-constraint 500, which is now expected to be fixed. Then confirm the theme is still active after a real sign-in.
2. **Optional:** spot-check other screens (Research workspace, Meetings, Notifications, Document Repository) for any remaining low-contrast items, and add selectors to `psc-uwazi-theme.css` as needed.
3. **Ask the user** before pushing the branch or opening a pull request.

## How to run this branch locally

The servers on ports 5173 and 8000 belong to the main checkout. This branch was run on separate ports:

- `node_modules` and `backend/node_modules` in the worktree are junctions to the main checkout's folders (same lockfile).
- `backend/.env` is a copy of the main one with `PORT=8001` and `FRONTEND_ORIGIN=http://127.0.0.1:5174,http://localhost:5174`. It is git-ignored.
- `.env.local` holds `VITE_API_URL=http://127.0.0.1:8001/api` and is git-ignored.
- Start the API with `npm.cmd --prefix backend start` and the front end with `npm.cmd run dev -- --host 127.0.0.1 --port 5174 --strictPort`. On this machine use `npm.cmd` and `npx.cmd`, because `npm.ps1` is blocked. Commit with `git commit -F <file>`.

## Things to leave alone

- `backend/src/live-documents/`, `src/modules/live-document` and the report-editor logic belong to the live-documents session (`feature/live-documents-plan-1`).
- Expect a one-line merge conflict in `backend/src/production-migration-plan.js` with that branch.
- Do not restructure files; a separate session owns the repository restructure plan.
