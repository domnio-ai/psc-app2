# Managing stored work in app2: research, 9 Dec 2026

**Scope:** where app2 work is stored on this computer, the risks in how it is stored now, and
a proposed way to keep it in order. This is read-only research. No branch, worktree, database
or remote was changed. (The user clarified that the question is about managing stored work,
not about publishing to GitHub. A short GitHub note is at the end for later.)

## 1. Where the work lives today

The main checkout is `C:\Users\Admin\psc-app2`, on `design/app2-psc-uwazi-style-2026-12-01`
(the **base branch**, `7ee84a0`). The approved restructure plan names this branch as the target
for all work. `main` (`c6e4a9f`, Aug 2026) is 558 commits behind it and is not the working line.

| Worktree (`.claude/worktrees/…`) | Branch | Commits on top of base | Saved only on this PC? | Uncommitted work |
|---|---|---|---|---|
| `live-documents-plan-1` | `feature/live-documents-plan-1` | 31: live documents (Tiptap/Yjs/Hocuspocus), task reports on the live editor, Playwright scaffold, editor frame and A4 pages | **yes** | **assignment reports on the live editor (another session is working on it):** 8 changed files, +416/-22, plus 5 new files, including migration `20261209_01_assignment_report_documents.sql` |
| `uniform-workspaces` | `design/psc-uwazi-uniform-workspaces` | 14: the PSC Uwazi theme (includes the 2 theme commits), one green band per screen, reasons on disabled buttons, no bold lettering, My work / Manage team tabs | **yes** | **report recall (in progress):** `report-recall.js`, migration `20261209_01_report_recall.sql`, edits to `app.js`, `meetings-routes.js` and `production-migration-plan.js` |
| `psc-uwazi-theme-413ab9` | `claude/psc-uwazi-theme-413ab9` | 2: the PSC Uwazi theme, ribbon contrast fix, hand-over note | yes | none |
| `live-docs-preview` | `preview/live-docs-with-theme` | merges only: 10 merges of the two branches above, with no commits of its own | yes | none |
| `youthful-shaw-653a9a` | `claude/youthful-shaw-653a9a` | 0 (already merged as PR #34) | no (on GitHub) | `.claude/launch.json` reformatted |

All three working branches start from `6072a84`. They don't yet have the 4 newest base commits
(the restructure design and plan, PR #34). Those commits are documents only, so they won't conflict.

How the branches nest:

- `claude/psc-uwazi-theme-413ab9` is entirely contained in `design/psc-uwazi-uniform-workspaces`. It is
  not a separate piece of work any more.
- `preview/live-docs-with-theme` = live documents + uniform workspaces. It is a throwaway
  integration view and holds nothing that isn't in the other two.

Other local branches: `import/app2-recovery-2026-11-19` (6 commits, never pushed, recovery
import from 19–21 Nov), plus `integration/app2-2026-12-01` and `design/app2-modern-ui-2026-11-26-r2`
(both already on GitHub, older and contained in the base). There are no stashes.

**Update, 13:00:** report recall has since been committed on `design/psc-uwazi-uniform-workspaces`
(`d7e806a`, `209f784`), and `preview/live-docs-with-theme` moved to `b8f540a`. That worktree now
holds only the uncommitted `src/components/ConfirmAction.tsx` and `confirm-action.css`. A backup is in
`C:\Users\Admin\app2-backup-2026-12-09\` (a bundle of all 10 branches, plus copies of the uncommitted
work; see its `README.txt`).

## 2. Risks in the current arrangement

1. **Work in progress has never been committed.** The assignment reports work and report recall
   exist only as files in two worktrees. Removing a worktree or running a cleanup would lose them.
2. **Report recall is in the wrong place.** It is a backend feature (a new migration, routes in
   `app.js` and `meetings-routes.js`) sitting uncommitted in the *design* worktree. It will
   travel with the theme work unless it gets its own branch.
3. **Two new migrations both use `20261209_01_`, and both edit the same lines of
   `production-migration-plan.js`.** `migrate-production.js` records each migration by file name
   in `redesy_schema_migrations` and applies them in the plan's array order. The shared prefix
   is therefore legal, but:
   - the two branches will conflict on the plan file (both add a line after the same entry);
   - the order is decided by whoever resolves that conflict, not by the date;
   - every entry pins a sha256. Once a migration is applied to any database, editing the file
     makes `migrate-production` refuse to run ("Applied checksum differs"). The two
     `20261209_01` files must be final before they reach any shared database.
   The same pattern already happened once: `20261207_01_live_documents.sql` and
   `20261207_01_psc_uwazi_theme.sql`. In the preview merge the theme was placed first, then
   live documents, then `20261208_01/02`, then `20261208_10_psc_uwazi_default`. That order works,
   and the final merge should keep it.
4. **The preview branch is rebuilt by repeated merges** (10 so far). Each merge re-resolves the
   same `production-migration-plan.js` and CSS conflicts by hand, with a chance of a different
   result each time.
5. **The restructure is blocked** until live documents merges into the base (plan Task 0.1).
   The longer live documents stays open, the longer the restructure waits. It also touches
   `App.tsx` and `app.js`, the two files the restructure splits.
6. A reformatted `.claude/launch.json` is uncommitted in the main checkout and in
   `youthful-shaw`. It is harmless, but it is noise.

## 3. Proposed way of managing it

**Rule of thumb:** one branch per piece of work, one worktree per branch, nothing uncommitted
overnight, and the base branch as the single line everything lands on.

### Step A: secure what isn't committed (no push needed)

1. In `live-documents-plan-1`, once its session reaches a stopping point, commit the assignment
   reports work on a new branch `feature/live-assignment-reports`, cut from
   `feature/live-documents-plan-1`. It could also be a WIP commit on the live documents branch.
   Coordinate with that session; don't commit under it.
2. Move report recall out of `uniform-workspaces` onto its own branch `feature/report-recall`.
   Cut that branch from the base, or from live documents if recall depends on the live report
   tables. Commit it there, and leave `uniform-workspaces` with design work only.
3. **Rename one of the two `20261209_01_` migrations** (for example recall becomes
   `20261209_02_report_recall.sql`) and its plan entry, *before* it is applied to any
   database. Decide the final order now.
4. Optional extra safety: a local offline backup with
   `git bundle create C:\Users\Admin\app2-backup-2026-12-09.bundle --all`. It holds every branch,
   but not uncommitted files.

### Step B: shrink the branch list

- Retire `claude/psc-uwazi-theme-413ab9`: everything in it is in `design/psc-uwazi-uniform-workspaces`.
  Removing its worktree and branch is safe once you agree. Per your instruction, nothing has been touched.
- Remove the `youthful-shaw-653a9a` worktree (already merged as PR #34) after discarding or
  keeping its `launch.json` change.
- Keep `preview/live-docs-with-theme` only as a disposable view. Recreate it fresh from the two
  branches when you need a combined preview, instead of merging into it again and again. Never
  build on it.
- Decide what to do with `import/app2-recovery-2026-11-19` (6 unpushed commits): keep, bundle or drop.

### Step C: land work on the base in this order (locally, or as PRs later)

| # | Branch | Content | Why this order | Expected conflicts | Checks |
|---|---|---|---|---|---|
| 1 | `feature/live-documents-plan-1` | live documents, task reports, editor frame | unblocks the restructure (Task 0.1); largest backend change | none with the base (only docs differ) | root `npm run build`; `backend`: `npm run check`, `npm test`; `npm run e2e` (Playwright); `production-migration-plan.test.js` |
| 2 | `design/psc-uwazi-uniform-workspaces` | PSC Uwazi theme + uniform workspaces + My work/Manage team (theme branch included) | design work on top of the live editor | `production-migration-plan.js` (keep the preview order: theme 07_01, live 07_01, 08_01, 08_02, 08_10); editor CSS and toolbars (`e3adb84` vs `1dfd27a` "why unavailable", bold rules); `App.tsx` | same, plus a visual check of all themes and the editor ribbon |
| 3 | `feature/live-assignment-reports` | assignment reports on the live editor | depends on 1 | plan-file line order with 4 | same + `live-assignment-reports.test.js`, `e2e/assignment-report.spec.ts` |
| 4 | `feature/report-recall` | report recall | small; after 3 so its migration comes last | plan file; `app.js` route area | same |
| 5+ | `restructure/stage-0`… | restructure plan, stage by stage | the plan forbids starting before 1 | — | per plan |

The preview merge shows how 1 and 2 combine: Git resolved them with 10 merges, and the conflict
fixes in those merges are a ready reference.

**Databases:** run migrations only against the isolated test database the live documents
branch sets up for tests, and against a throwaway local database. Never against
`psc_app2_design`. Check each step with `npm run db:migrate:production` on a fresh throwaway
database, so the sha256 pins and the order are tested end to end.

## 4. Later: putting it on GitHub (for reference only)

- On GitHub, the effective line is `origin/design/app2-psc-uwazi-style-2026-12-01`. PR #34 targeted it.
  `main` only receives large integration PRs (#33 is open, `integration/app2-2026-12-01 → main`).
  There are also many stale open PRs and Dependabot PRs.
- Conventions: titles in the style `feat(area): …` / `fix(area): …` / `security(area): …`.
  Recent PR bodies are short summaries ending with the Claude Code line.
- CI today: `codeql.yml` (PRs to `main`), `felix-scheduled-reviews.yml` (PRs: build, backend
  check, audit, secret grep), `research-milestone-task-verification.yml`, `security*.yml`.
  None of them runs `npm test` or Playwright on PRs into the base branch. Restructure Task 0.2 adds
  `app2-ci.yml` for that.
- The landing order in §3 Step C is also the PR order.

## 5. Questions for you to decide

1. Do you want a local backup bundle now (Step A.4)?
2. Report recall: should it get its own branch, separate from the theme work? Should it be cut from the base or from
   live documents?
3. Which order for the two `20261209` migrations: assignment report documents first, then
   recall? Is it OK to rename recall to `20261209_02_…` before it touches any database?
4. May the `claude/psc-uwazi-theme-413ab9` and `youthful-shaw-653a9a` worktrees and branches be
   removed? Their content is preserved elsewhere.
5. Should `preview/live-docs-with-theme` be dropped and recreated on demand, or kept?
6. What should happen to `import/app2-recovery-2026-11-19` (keep, bundle, or drop)?
7. Should landing happen locally on the base branch, or wait until you want PRs on GitHub?
