# Notifications in the uniform PSC Uwazi style — short design

## Why
The other workspaces were made uniform on `design/psc-uwazi-uniform-workspaces`
(one green band per screen, no repeated titles or back buttons, no bold,
every unavailable button says why). Notifications and the header bell
dropdown were left half-done. The user asked for them to be "completed".

## Scope (user picked: screen and bell)
Goals:
1. **No second title.** Remove the `NOTIFICATIONS · INBOX & ACTION CENTRE` /
   `{folder}` heading inside the screen. The green workspace band stays the
   one title.
2. **One action row under the band.** Compose email, Refresh, Mark all read and
   Archive read move into the `workspace-subhead` row in `App.tsx`, next to
   the unread count, in the same row style as the other screens. The current
   folder and its summary ("1 requiring action · 1 high priority · 22 unread")
   become one quiet line at the top of the message list.
3. **No duplicate counts.** Remove the four-box status strip; the folder list
   already has these counts.
4. **Tidy rows.** Read / Star / Archive no longer cover the row title (they get
   their own space at the row's right edge, shown on hover and focus as now).
   Rows lose the blue tint in PSC Uwazi and use the theme's surface colours.
5. **No back button in the preview.** "← Back to inbox" goes on wide screens;
   on narrow screens, where the preview covers the list, a small
   "Close preview" × stays so people can get back to the list.
6. **Every unavailable button says why.** Row and preview state buttons are
   unavailable while a refresh runs and say so (`whyDisabled`).
7. **Bell dropdown.** Same green band header as the screens ("Notifications"
   plus unread count), plain rows with the uniform button style, a fixed
   height that scrolls, and "Open notification centre" as a full-width footer
   button.

Non-goals: no change to folders, filters, search, email, sent mail, read /
important / archive behaviour, or the backend. No changes to the report
editor, memos or live documents code.

Anti-goals: losing any action that exists today; breaking other themes
(changes are theme-neutral markup plus `html[data-theme="psc-uwazi"]` styles).

## Approaches
- **A. Change markup to the uniform pattern + Uwazi CSS (chosen).** Same
  method as the other screens on the design branch: remove duplicate parts in
  the TSX, put actions in `workspace-subhead`, add Uwazi-scoped CSS. The old
  tests that pinned the removed parts (status strip, `<h2>{folder}</h2>`) are
  updated to pin the new pattern instead.
- B. CSS only (hide the second heading and strip). Smaller diff, but leaves
  dead markup and the actions stranded in a hidden header; rejected.
- C. Redesign the mailbox (folder tabs instead of the rail). Bigger than
  "complete the style"; not asked for.

## Left to the builder
Exact spacing and colours, taken from the existing `psc-uwazi-theme.css`
tokens; how the actions reach the subhead (lift into `App.tsx` or render via
the existing props).

## Checks
Screenshots before/after in PSC Uwazi; `backend/test/*notification*` and the
disabled-button test pass; `App.tsx` line endings preserved.
