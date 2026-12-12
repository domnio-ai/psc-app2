# Memos on the live editor: design

**Date:** 9 December 2026
**Builds on:** [2026-12-07-live-report-documents-design.md](2026-12-07-live-report-documents-design.md)

## 1. Intent
PSC staff write formal internal memos. APP2 has no way to author one today: "memo" is only an uploaded-file
category and an unused report template. Memos become a document kind of their own, written in the same live
shared editor as reports (uniformity matters to the user), approved by several people in order, and kept in
the Document Repository, where they are also started.

## 2. Decided by the user
- Memos are written in the same live editor as reports: one live document per memo, no Save button.
- Approval is multi-step: several approvers in order.
- Memos live in the Document Repository and are created from there.
- The remaining questions were left to Claude's recommendation (section 8 lists every call so they can be changed).

## 3. Goals, non-goals, anti-goals
- **Goals:** create a memo from the Repository; edit it live; send it through an ordered approval chain; when the
  last approver approves, publish it to the Repository as a PDF record with a record number.
- **Non-goals:** memo templates and a template picker; routing a memo to recipients' inboxes; signatures; parallel
  (any-order) approval; editing a memo after it is approved (a correction is a new memo).
- **Anti-goals:** an approver approving text other than what they read (the document is locked and snapshotted
  while in review); a confidential memo readable by all staff once published.

## 4. Approaches
| | Approach | Trade-off | Decision |
|---|---|---|---|
| A | **A `memos` table as the memo's own record, its body a live document (`documents.kind='memo'`, `entity_type='memo'`)**, chain in `memo_approvers` | Same shape as the other kinds (entity + live document + lock trigger); header fields stay structured | **Chosen** |
| B | Memo as a `knowledge_items` draft with a live body | Reuses Repository rows, but drafts would mix with records and the Repository's one-step approval would need reworking | Rejected |
| C | Memo header written inside the document body | No new fields, but To/Through/Classification could not drive access or the PDF heading | Rejected |

## 5. Design
### 5.1 Memo record (`memos`)
`id, reference (MEMO/<year>/<nnn>, assigned on creation), subject, to_line, cc_line, classification
(PUBLIC | INTERNAL | CONFIDENTIAL | RESTRICTED, default INTERNAL), status (Draft | In Review | Returned |
Approved), current_step, author_id, approved_at, repository_document_id, created_at, updated_at`.
- **From** is the author. **Through** is the approval chain, in order. **Date** is the approval date once
  approved (the creation date before). These appear in the editor frame and the PDF heading.
- Header fields and the chain change only while the memo is Draft or Returned, by the author or a manager
  authorised over the author.

### 5.2 Body
- One live document. A new memo starts with four sections: Purpose, Background, Details, Action required (from
  the existing "Memo" template's keys, without Subject, which is a header field). No template picker: changing
  template is refused, as for meeting minutes.

### 5.3 Approval chain
- The author chooses 1–5 approvers in order (active users; not the author; no repeats). Stored in
  `memo_approvers(memo_id, position, approver_id)`.
- **Submit** (author or authorised manager; needs subject, To and at least one approver): status In Review,
  step 1, document locked, `submit` snapshot.
- **Approve** (only the approver at the current step, optional note): records the decision and an `approve`
  snapshot. Not the last step: the next approver's turn. Last step: status Approved, PDF published (5.4).
- **Return for changes** (current approver, note required): status Returned, document unlocked, back to the
  author. Resubmitting **restarts at the first approver**, so everyone approves the final text.
- **Withdraw** (author or authorised manager, while In Review): back to Draft, unlocked.
- Every action is recorded in `memo_actions(memo_id, actor_id, action, step, note, created_at)` and audited;
  the next approver, or the author on return and approval, gets a notification.
- The lock follows `memos.status` through a trigger (locked while In Review or Approved) that notifies the collab
  server, as for the other kinds.

### 5.4 Final: published to the Repository
- On the last approval, in the same transaction: a PDF is built from the approved snapshot (the same PDF builder
  as reports and minutes) and stored as a `knowledge_items` record: `document_type='Memo'`, category `Memos`,
  status Published, the memo's classification, subject, author, record number, `source_url=app2://memos/<id>`,
  Felix indexing off.
- **Who reads it:** PUBLIC and INTERNAL memos follow the Repository's normal rule (published records are readable
  by staff). CONFIDENTIAL and RESTRICTED memos get a `NAMED_USERS` access policy granting the author and every
  approver view and download.

### 5.5 Who can open the live memo
- **Edit:** the author and a manager authorised over the author (`canManageUser`). Read-only once locked.
- **Read:** the approvers in the chain.
- **Nobody else** opens the live memo; once approved, everyone else reads the published PDF.

### 5.6 Screens
- Document Repository: a **Memos** panel under the header, with **+ New memo**, "My memos" and "Awaiting my
  approval". New memo asks for subject, To, Cc, classification and approvers, then opens the editor.
- The memo opens in `TaskSectionWorkspace` with `liveDocument` (as research reports and minutes do), with a side
  panel above it for the header fields, the chain with each step's state, and the actions the user may take.

## 6. Constraints
Same stack and rules as the live documents design; a migration registered in `production-migration-plan.js`;
the meetings code is not touched.

## 7. Left to the builder
Layout of the Memos panel and the approval bar; reference number format details; notification wording.

## 8. Calls made by Claude (for the user to check)
1. Fields: Reference (automatic), Subject, To, Cc, From (author), Through (the approvers), Date, Classification.
2. No templates: a fixed four-section starting body.
3. The author picks the approvers per memo, in order (1–5); not fixed by role.
4. Approvers can approve (optional note) or return for changes (note required); comments are the note.
5. A return goes back to the author, and resubmitting restarts the chain from the first approver.
6. The author can withdraw a memo under review.
7. Final = published to the Repository as a PDF record, Felix off; Confidential/Restricted memos readable only
   by the author and the approvers.
8. Before approval only the author, their authorised manager and the approvers can open the memo.
