# Notifications in the uniform PSC Uwazi style — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the Notifications screen and the header bell dropdown into the uniform PSC Uwazi pattern.

**Architecture:** Markup changes in `NotificationCenter.tsx` (the screen renders its own `workspace-subhead` action row, so `App.tsx` only loses its lone unread line) and `PulseBell` in `ProgressiveDashboard.tsx`; looks come from `html[data-theme="psc-uwazi"]` rules in `src/psc-uwazi-theme.css`. Source-text tests in `backend/test` pin the new pattern.

**Tech Stack:** React + Vite, plain CSS, `node --test` source assertions.

**Spec:** `docs/superpowers/specs/2026-12-09-notifications-uniform-uwazi-design.md`

## Global Constraints
- No change to folders, filters, search, email, sent mail, read / important / archive behaviour, or the backend.
- Unavailable buttons carry `title={whyDisabled(...)}` (the disabled-button test enforces it).
- No bold: do not add font-weight above 500.
- `src/App.tsx` line endings stay as they are (check `git diff --stat`).
- Leave report editor, memos and live documents code alone.

## Review Focus
- Narrow screens (≤900px): the preview covers the list; a "Close preview" × must still return to the list.
- Long titles in rows must not be covered by Read / Star / Archive.
- Sent folder: the action row and folder line still work when no notification is selected.
- Other themes (Executive Gold, default light) must not lose the actions now that the header moved.
- Bell with zero unread shows "You're up to date." and the footer button.

---

### Task 1: Screen markup — one action row, no second title, no duplicate counts, no back button
**Files:** Modify `src/NotificationCenter.tsx`, `src/App.tsx` (notification subhead, ~line 11152), `src/notifications.css` (keep layout for the new classes). Test: new `backend/test/notifications-uniform-uwazi.test.js`; update `notification-inbox-ux-polish-v1-3`, `notifications-inbox-action-centre-v2`, `notifications-notices-v3-task-command-centre`, `notification-reading-pane-follow-v1-3-1` where they pin removed parts.
- [ ] Test: NotificationCenter has `className="notification-mailbox-header assignment-page-head workspace-subhead"`, no `INBOX & ACTION CENTRE`, no `<h2>{folder}</h2>`, no `notification-v2-status-strip` element, a `notification-folder-line` showing `{folder}` and the summary, `aria-label="Close preview"`, no `Back to inbox` text; the row and preview state buttons use `whyDisabled(loading`; App.tsx notification section has no `workspace-subhead`.
- [ ] Run the test: fails. Implement. Run all notification tests: pass. Commit.

### Task 2: PSC Uwazi styles for the screen
**Files:** Modify `src/psc-uwazi-theme.css` (new block "Notifications: uniform screen").
- [ ] Rows: surface background, unread = 3px `--psc-green` left edge, read = border colour; no gradients. Quick actions sit in their own grid column, never over the title. Close preview × hidden above 900px. Folder line in `--text-secondary`.
- [ ] Screenshot in the browser, commit.

### Task 3: Bell dropdown
**Files:** Modify `src/modules/dashboard/ProgressiveDashboard.tsx` (`PulseBell`), `src/psc-uwazi-theme.css`.
- [ ] Test: PulseBell header reads `Notifications` with the unread count (`pulse-inbox-count`), rows are `pulse-inbox-item`, footer button `pulse-inbox-footer`, list wrapper `pulse-inbox-list`.
- [ ] Implement; Uwazi styles: green band header (`--uw-band`, white text), fixed max-height list that scrolls, footer button full width. Screenshot, run tests, commit.
