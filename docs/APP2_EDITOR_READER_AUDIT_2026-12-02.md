# APP2 report editors and readers: audit, 2 December 2026

Scope: the three working areas — **Task reports**, **Assignment reports**, **Research reports** — their shared
editor (`src/modules/report-editor/App2LexicalReportEditor.tsx`, Lexical 0.52), the workspaces around it
(`TaskSectionWorkspace.tsx` for task and assignment reports, `ResearchReportWorkspace.tsx` for research) and the
readers (`AssignmentReportReader.tsx`, the research preview, the task report preview, server PDF export).

Method: every control was exercised live in the browser against the design database, with the saved database
content checked afterwards. Test records: assignment "AUDIT editor persistence test", its final report, task
"AUDIT task report editor test", research project "research 7".

Already fixed today (commit fbf082a): unsaved text lost when a record closed; assignment reports saved only on
Save/Close; Blank document not remembered. Re-verified in this audit for all three areas, including task reports.

## What works
Bold, italic, underline, strikethrough; left/centre/right/justify; paragraph and quote; clear formatting;
undo/redo; font family and size; links and unlink; tables (insert, add/delete row and column, header row,
merge/split, delete); autosave and save on close in all three areas; section outline navigation; research
preview with PDF download; assignment reader content is current.

## Defects found

| # | Area | Defect | Evidence |
|---|---|---|---|
| D1 | All | Pressing **• List** or **1. List** again does not remove the list | toggled twice, text stayed `<li>` |
| D2 | Task, Assignment | **Heading 1** makes a level-2 heading and **Heading 2** a level-3 one | `<h2>` / `<h3>` produced |
| D3 | Task, Assignment | **Find next** always returns to the first match; no "not found", no count, no replace; misses words split by formatting | code: walker always starts at the top |
| D4 | Task, Assignment | The find box has no label or placeholder | accessibility tree |
| D5 | All | Every button and dropdown gets a generic tooltip ("Use Bold to continue to the described action"); dropdown tooltips list all options ("Choose CalibriArialGeorgia…") | `App.tsx` global observer |
| D6 | Research | B / I / U / S buttons have no names; no indent, find, Heading 4, print or Word | control inventory |
| D7 | All | Font sizes are applied in screen pixels, so "12" is about 9 pt | `font-size: 12px` in saved HTML |
| D8 | Task, Assignment | **Word** and **Print** export only the current section, unlabelled as such | captured download and print output |
| D9 | Task, Assignment | **Full screen** changes nothing at desktop sizes; its label flips to "Window view" | width unchanged |
| D10 | Task, Assignment | Import: DOCX rejected although the button says "PDF or DOCX"; binary Word 97 `.doc` read as text (garbage); PDF pages flattened into one paragraph each | `importReport` |
| D11 | Task, Assignment | Links are added through a browser `prompt()` box | intercepted prompt |
| D12 | Task, Assignment | **References** tab is empty | no controls rendered |
| D13 | Task, Assignment | "Merge cells" with one cell does nothing and says nothing | no message |
| D14 | Assignment reader | Draft reports leave a 380 px empty column on the right; the page is not centred | grid `1060px 380px`, panel only rendered after submission |
| D15 | Readers | No contents list or section navigation, no print in the assignment reader; three readers with three different designs | inventory |
| D16 | Research reader | Wide tables are squeezed until words break ("Timeli / ne") | screenshot |
| D17 | Task | The editor's accessible name is " editor" when the report title is empty | `aria-label` |
| D18 | Task | Typing in the first (Title) section becomes the report title; the whole page reads as body text | `contribution_title` = typed text |
| D19 | Tasks screen | **Start Task** fails silently when the server refuses (403) | network log, no message |
| D20 | Tasks screen | The task card's buttons overflow the window (x = 1495 in a 1440 px window); the Felix launcher covers buttons in the bottom-right corner | geometry; Felix deferred by decision |
| D21 | All | Toolbar buttons do not show the current state (bold, list, heading) of the text under the cursor | no `aria-pressed` |

Environment note (not an app bug): the design database had not received migration
`20261126_research_milestone_task_links.sql`, so creating any task failed with a 500. Applied on 2 December.

## Upgrades available without new dependencies
Installed but unused Lexical packages: `@lexical/markdown` (type `## ` for a heading, `- ` for a list, `**bold**`),
`@lexical/mark` (anchored reviewer comments — feature 5 of the feature plan), clipboard helpers, check lists.
`mammoth` is installed on the server and can convert DOCX to clean HTML for import.

## Plan (in order)
1. **Correctness:** D1–D4, D7, D10 (DOCX via the server, PDF paragraphs, reject binary .doc clearly),
   D13, D17–D19.
2. **One editor experience:** the same toolbar groups, names and shortcuts in all three areas (D5, D6, D12),
   live toolbar state (D21), inline link editor (D11), find and replace bar, word count and save status,
   Markdown shortcuts.
3. **Readers:** centred page, contents sidebar with section links, print and download in every reader,
   scrollable wide tables, one shared reader style (D14–D16); clear "this section" vs "whole report" exports (D8, D9).

## Status after the first fix round (2 December 2026)
Fixed and verified live: D1 list toggle, D2 heading names (Heading / Subheading / Minor heading = levels 2/3/4),
D3 find and replace (counts, next/previous with wrap, replace, replace all, matches across formatting, Ctrl+F),
D4 find box label, D5 generic tooltips removed, D6 research editor gains named B/I/U/S, indent, minor heading and
find and replace, D7 point sizes, D8 "Section to Word" / "Print section" labels, D9 real full screen,
D10 DOCX import through the server (binary .doc refused with instructions; PDF import keeps paragraphs; import asks
before replacing text), D11 inline link box, D12 References tab explains where sources go, D13 table commands explain
what to select, D14 assignment reader centred with no empty column, D15 assignment reader Contents and Print,
D16 wide tables scroll instead of breaking words, D17 task editor label, D18 task report body no longer saved into
the title (whole-document saves use the document field), D19 Start Task failures shown on the Tasks screen,
D21 toolbar buttons show the formatting under the cursor. Task preview shows a readable reference and Nairobi time.

Still open: D20 (task card overflow; Felix launcher overlap is deferred by decision); one shared reader design for
the three readers; whole-report Word export; Markdown typing shortcuts (needs `@lexical/markdown` declared in
package.json); citation tools for the References tab (feature 8); anchored reviewer comments (feature 5).
