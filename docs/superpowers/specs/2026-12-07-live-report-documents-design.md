# Live report documents: design

**Date:** 7 December 2026
**Repository:** `domnio-ai/psc-app2`, branch `design/app2-psc-uwazi-style-2026-12-01`
**Background research:** [APP2_EDITOR_SAVING_ARCHITECTURE_RESEARCH_2026-12-07.md](../../APP2_EDITOR_SAVING_ARCHITECTURE_RESEARCH_2026-12-07.md)

## 1. Intent

APP2 is a collaboration system: research staff write task, assignment and research reports and meeting
minutes together, and supervisors review them. Report editing has failed for months. Work is lost, saves
fail, text lands under the wrong headings after a template change, and each fix has held in one area
only. The team wants to **stop patching and replace the approach**, using the proven pattern from successful
document apps (Google Docs, Notion, Confluence, and the open-source Docmost and Outline) with free,
open-source software only.

The chosen approach: **every report is one live shared document.** Everyone on the report sees the others'
changes as they type, every change reaches the server within moments, and there is no Save button.

### What the user reported (task reports, happens "all the time")
Changing template partway through a task does not take: the new template is not picked up, and the text
stays in the report but sits under the wrong sections. The code explains it:
- choosing a template only changes the outline panel, not the document;
- "Apply" only inserts missing headings, between the old template's headings;
- the report has no stored list of its sections; they are guessed from heading text each time;
- the template choice is saved only in that browser's local storage, keyed on the report title.

## 2. Goals
1. **No lost work.** Every keystroke is stored on the server within about two seconds while online. Offline
   or mid-disconnect work is held in the browser and merged automatically on reconnect.
2. **Live collaboration.** Everyone on the report team can edit any part of the report at the same time,
   seeing each other's cursors and names.
3. **Stored as written.** Content is stored in the editor's own format. HTML, Word, PDF and repository copies are
   generated from it and never fed back into the editor.
4. **Explicit structure.** A report stores its sections, each with a fixed id. The outline, section owners
   and statuses come from that, never from matching heading text.
5. **Safe template changes.** Switching template shows a preview of where each existing section goes.
   Nothing is dropped. Unmatched content goes to a clearly marked "Not placed" section.
6. **One implementation** for task reports, assignment reports, research reports and meeting minutes.
7. **Proven by tests.** Browser tests reproduce the failure cases (section 10). A phase is done only when they pass.

## 3. Non-goals
- Locking sections to their owners. The user chose whole-report editing: ownership is shown, not enforced.
- Track changes or suggestion mode (only available as paid add-ons; possible later).
- Tiptap Cloud or any hosted service. Everything runs on PSC's own servers.
- Public feedback and the repository restructure. These are separate projects, designed after this one.

## 4. Anti-goals (failure even if it "works")
- Any moment where typed text exists only in the page's memory.
- One person's change silently erasing another's.
- Content that changes between what was typed and what is reopened.
- A template change that drops, duplicates or silently moves text.
- A repository, export or notification problem causing an edit to fail.

## 5. Constraints
- Stack stays: React 19 + Vite frontend, Node (v26) + Express API, PostgreSQL, Docker Compose behind nginx
  on a Windows host (see `HOST_DEPLOYMENT.md`, `docker-compose.production.yml`, `nginx.conf`).
- Free, open-source (MIT or similar) libraries only. No paid Tiptap Pro extensions.
- Existing permissions, review workflows, audit trail, repository records and exports must keep working.
- Existing report content (about 600 sections, a handful with embedded base64 images; largest 566,000 chars)
  must migrate without loss.
- Kenya Data Protection Act 2019: data stays on PSC infrastructure.

## 6. Approaches considered

| | Approach | Trade-off | Decision |
|---|---|---|---|
| A | **One live document per report** (Tiptap + Yjs + Hocuspocus) | Biggest rebuild; adds a sync service; gives real collaboration and fully automatic saving | **Chosen by the user**, because APP2 is built around collaboration |
| B | Each section its own editor and database row | Simple and close to today, but does not feel like one document; no live co-editing | Rejected |
| C | One document with section blocks, saved over the existing API | Fixes the save problems without a new service; no live co-editing until later | Rejected in favour of A; A keeps C's section blocks |

Editors considered: **Tiptap 3** (MIT, ProseMirror-based, chosen), Lexical (current; pre-1.0, no official
collaboration server, no nested tables), CKEditor 5 (collaboration features are commercial), BlockNote
(Notion-style blocks, unsuited to formal reports).

## 7. Decided design

### 7.1 Components
- **Editor (`src/modules/live-document/`)**: Tiptap 3 with the free extensions: StarterKit, Table set,
  Link, Image, TextAlign, Underline, Placeholder, CharacterCount, Collaboration, CollaborationCaret.
  It also has a custom `reportSection` node (7.3) and a `commentAnchor` mark (7.7). It replaces
  `App2LexicalReportEditor` and keeps the same imperative handle (`executeCommand`, find/replace,
  insert image, focus), so the toolbars in `TaskSectionWorkspace` and `ResearchReportWorkspace` keep working.
- **Browser copy**: `y-indexeddb` keeps every document the user has open, so edits made while offline,
  or during a page close or crash, are synced on the next open.
- **Sync service (`backend/src/collab-server.js`)**: Hocuspocus server, run as its own process and
  container (`collab`, port 8010). It lives in the backend package so it reuses the database pool,
  JWT verification and permission functions (`canAccessAssignment`, `canAccessResearch`, etc.).
- **nginx**: a new `location /collab/` with WebSocket upgrade headers that forwards to `collab:8010`.
  The dev launcher (`Start_App2.bat`) and `.claude/launch.json` start the third process.
- **API**: REST stays for everything that is not typing: creating documents, workflow (submit, review,
  approve), section metadata, snapshots, template changes, assets, exports.

### 7.2 Data model (new tables)
```
documents             id, kind (task_report | assignment_report | research_report | meeting_minutes),
                      entity_type, entity_id (the task / generated document / research project / meeting),
                      title, template_id (nullable), status, locked (bool), schema_version,
                      owner_id (the report owner, see 7.4a), created_by, created_at, updated_at
document_state        document_id PK, ydoc bytea (Yjs state), content_json jsonb (latest
                      ProseMirror JSON), content_text text (for search), html text (rendered, sanitised),
                      updated_at, updated_by
document_sections     id (same id as the section node in the document), document_id, title,
                      position, owner_id, reviewer_id, status, approved_by, approved_at
document_snapshots    id, document_id, number, reason (submit | approve | template_change | restore |
                      manual | periodic | migration), ydoc bytea, content_json jsonb, html text,
                      created_by, created_at        -- append-only
document_assets       id, document_id, storage_key, mime_type, bytes, sha256, width, height, created_by
document_edit_log     document_id, user_id, first_edit_at, last_edit_at, edit_count  -- who changed what, per session
```
- **Writes:** Hocuspocus's Database extension `store` hook writes `document_state` at most every ~2 s
  per document (debounced; the maximum wait is 10 s under continuous typing) and on the last client
  disconnect. `content_json`, `content_text` and `html` are produced in the same write, using Tiptap's
  server-side JSON/HTML utilities and the existing sanitiser.
- **Repository copies, Felix indexing and notifications** read `document_state` and `document_snapshots`
  from a background job. They never run inside the store hook.
- The old content columns and tables stay read-only after migration until each area is signed off, then
  are dropped in a later migration.

### 7.3 Sections
- A `reportSection` node wraps each section's content. It carries `sectionId` (uuid) and `title`. The
  heading is part of the node, so the outline comes from the document itself.
- Owner, reviewer, status and approval live in `document_sections` and change through the REST API, so
  approval rights stay enforced on the server. The `store` hook keeps `document_sections`
  in step with the nodes: it adds rows for new sections, updates title and position, and marks removed sections.
- Task reports no longer use the seven fixed columns (`contribution_summary`, findings, etc.). Their
  sections are ordinary section nodes from the chosen template.
- "Blank document" means a document with no template: one untitled section, or free text.

### 7.4 Permissions (whole-report editing, chosen by the user)
- On connect, `onAuthenticate` checks the user's JWT and decides access with the existing rules: **edit**
  (author, owner, team members, lead, authorised manager), **read-only** (assigned reviewer, other
  permitted readers), or **refused**.
- **Who may edit, per area** (decided with the user, 7 December 2026):
  - *Task report:* the task owner, any co-workers assigned to that task, and a manager authorised for the
    owner (today's rule). Other assignment members and the reviewer: read-only.
  - *Assignment report:* everyone who may edit any of its sections today (author, section owners,
    Assignment Lead, managers). *(My call: the union of today's per-section rules.)*
  - *Research report:* the research lead, collaborators and managers who may manage the project; assigned
    reviewers are read-only. *(My call, from today's rules.)*
  - *Meeting minutes:* whoever may manage the meeting (`requireManage`). *(My call.)*
- When a document is `locked` (submitted, under review, approved, final), every connection is read-only.
  When the API locks or unlocks a document, it sends `NOTIFY document_status` in Postgres. The collab
  server listens, and reconnects that document's clients with the new rights.
- Edits are attributed: each connection carries the user's id and name, which appear on cursors and in
  `document_edit_log`.

### 7.4a Report owner
Every report has one **report owner** (`documents.owner_id`), the person accountable for it, separate from
section owners. Editing is shared; the owner holds the report-level actions.
- **Who it is** (from today's rules): task report → the task owner; assignment report → its author, with the
  Assignment Lead able to take over; research report → the research lead; meeting minutes → the meeting's
  organiser (whoever may manage the meeting).
- **What only the owner can do** (or a manager authorised for the owner): change the template, assign section
  owners, submit for review, restore an older version, and hand ownership to another team member.
- Ownership changes are recorded in the audit trail. When the underlying owner changes (task reassigned,
  research lead replaced), the report owner follows.
- *(Decided with the user, 7 December 2026, that there is a report owner; the rights listed are Claude's call
  from today's workflow.)*

### 7.5 Templates and changing template
- `documents.template_id` stores the template on the report itself, not in the browser.
- **New report from template:** the server builds the starting document, one `reportSection` per
  template section, before the first client connects.
- **Change template:** the user picks the new template and a preview dialog appears. It lists every current
  section with its proposed new home. The proposal matches on template section key first, then on a
  normalised title, and the user can change any row. Unmatched sections go to a final **"Not placed"**
  section, never dropped. On confirm, the server takes a `template_change` snapshot, the client applies
  the whole rearrangement as **one** collaborative transaction (everyone sees it at once), and
  `template_id` is updated. One click on Undo or Restore snapshot reverses it.
- The template cannot be changed while the report is locked for review. *(My call.)*

### 7.6 Versions and workflow
- **Snapshots** are taken on submit, approve, template change, restore, and on request ("Save a version"),
  plus a periodic snapshot after 30 minutes of editing activity.
- **Submit** locks the document and takes the `submit` snapshot. That snapshot is what the reviewer reads, what
  version compare (`ReportVersionCompare`) compares, and what the repository records.
- **Restore** copies a snapshot's content into the live document as a new change. It never rewrites history.
- Review decisions, comments, reminders and notifications keep their current REST endpoints, now pointed
  at `documents`.

### 7.7 Comments, images, import and export
- **Comments:** `report_comments` gains `document_id`. A comment is anchored by a `commentAnchor` mark
  carrying the comment id, so the anchor moves with the text during live editing. Existing comments are
  re-anchored during migration by matching their quoted passage; unmatched ones stay as report-level
  comments.
- **Images:** pasting or inserting uploads the file to `document_assets` (`POST /api/documents/:id/assets`).
  The document stores only the asset URL, never base64.
- **Import (Word, PDF):** the server converts to HTML (mammoth, as now). The client converts that to Tiptap
  content and inserts it as one transaction.
- **Export (Word, PDF, print, repository):** generated on the server from `content_json` or a snapshot,
  reusing the existing DOCX/PDF code.

### 7.8 Migration
A one-off script per area converts existing content:
1. Create the `documents` row and one `reportSection` per existing section (task reports: one per non-empty
   fixed column, in the current order).
2. Convert stored HTML to Tiptap JSON on the server with the new schema. Move base64 images to
   `document_assets`. Build the Yjs state.
3. Record a `migration` snapshot holding the original HTML, so the original is always recoverable.
4. Check each converted document: the plain text of old and new must match, and any difference is reported
   and the document flagged for a person to look at.
It must be possible to re-run each area's migration safely (idempotent), with a dry-run mode that only reports.

### 7.9 Rollout
APP2 has **not launched yet** (confirmed by the user; the runbook still shows staging gates open). There are no
live users to protect, so there is **one switch-over**, with no period where the old and new editors run side by side:
1. Foundation: tables, collab service, editor, nginx, and the acceptance tests (section 10) against a test document.
2. Build the four areas on the new editor in this order: **task reports** (worst affected), assignment
   reports, research reports, meeting minutes. Each area is finished when its tests pass on migrated copies.
3. Migrate all existing content in one run (dry run first, then real), on a copy of the design database,
   then on the design database itself.
4. Remove Lexical, the old save routes, the old autosave code and, after sign-off, the old content columns.
   The production database is created fresh on the new schema at launch.

## 8. Connection status the user always sees
`Saved` (green) · `Saving…` · `Offline: your changes are kept on this computer and will sync` (amber) ·
`Read-only: submitted for review` · plus the avatars of the people currently in the document.

## 9. Left to the builder
- Exact Hocuspocus, Tiptap and Yjs versions, and whether `@tiptap/extension-unique-id` is free in the chosen
  version (if not, a small own plugin gives sections their ids).
- Debounce values within the limits in 7.2, and the WebSocket keep-alive and reconnect settings.
- How the server builds HTML/JSON (Tiptap's server-side helpers with a DOM shim, or the Hocuspocus transformer).
- Layout of the template-change preview dialog, which follows the existing dialog style.
- How migration differences are reported (file or admin screen).

## 9a. Calls made by Claude (for the user to check)
These were not discussed; each is a default that can be changed:
1. The sync service runs as its own process and container (`collab`) rather than inside the API, so a crash
   or restart of one does not take down the other (the Docmost pattern).
2. Section owner, reviewer, status and approval are kept in the database, not inside the live document, so
   approvals stay enforced by the server.
3. Meeting minutes are included in the new editor along with the three report types.
4. Edit rights for assignment reports, research reports and minutes follow today's rules (7.4).
5. Template changes are blocked while a report is locked for review.
6. A periodic version snapshot is taken after every 30 minutes of editing, in addition to submit/approve.
7. Images become uploaded files; pasted base64 images are converted on paste and during migration.

## 10. Acceptance tests (browser, Playwright, against a real database)
Each must pass before a phase is called done:
1. Type, wait 3 s, kill the browser: the text is on the server.
2. Go offline, type, close the tab, reopen online: the text is restored and synced.
3. Two users type in the same section at once: both texts survive.
4. Stop and restart the collab service mid-typing: no text lost; the status shows offline, then saved.
5. Change template with content in every section: the preview is correct, nothing is lost, and "Not placed"
   holds the unmatched sections. Undo restores the original.
6. Paste a large image: it is stored as an asset, the document stays small, and the save succeeds.
7. Submit: every open editor becomes read-only within 2 s, and the reviewer sees exactly the submitted snapshot.
8. A reviewer cannot change content, even by sending crafted changes over the WebSocket.
9. Migration of a copy of the design database: every document's plain text matches the original.
10. Export a migrated and an edited report to Word and PDF: content and structure match.
11. An assignment member who is not the task's owner, co-worker or authorised manager opens someone's task report: it is read-only, and crafted changes are refused.
