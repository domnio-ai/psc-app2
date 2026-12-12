# Memos on the live editor: plan

Design: [../specs/2026-12-09-memos-design.md](../specs/2026-12-09-memos-design.md)

1. **Migration `20261209_04_memos.sql`**: allow `documents.kind='memo'`; tables `memos`, `memo_approvers`,
   `memo_actions`, `memo_reference_sequences`; trigger on `memos.status` keeping the memo document's `locked`
   in step and sending `NOTIFY document_status`. Register its sha256 in `production-migration-plan.js`.
2. **document-service.js**: `MEMO` kind; `memoAccess` (author / authorised manager edit, approvers read);
   `isMemoOwnerOrManager`; `insertMemoDocument` (first state: four sections); both added to `documentAccess`
   and `isReportOwnerOrManager`; `findReportTemplate` refuses memos.
3. **memo-service.js / memo-routes.js** (`backend/src/live-documents/`):
   `GET /api/memos` (mine, awaiting me), `POST /api/memos` (create memo + document),
   `GET /api/memos/:id`, `PATCH /api/memos/:id` (header + chain while Draft/Returned),
   `POST /api/memos/:id/document` (open), `POST /api/memos/:id/submit|approve|return|withdraw`.
   Submit and approve flush the live document, then lock/snapshot in one transaction with
   `document_state FOR UPDATE`. Final approval builds the PDF (`exportReport('pdf')`), stores it and inserts
   the Repository record (+ NAMED_USERS policy for Confidential/Restricted). `exportHeading` gets a memo entry.
4. **Frontend** (`src/modules/memos/`): `memoApi.ts`, `MemosPanel.tsx` (list, New memo form),
   `LiveMemo.tsx` (`TaskSectionWorkspace` + `liveDocument`, memo header and approval bar). One line in
   `src/App.tsx` renders `MemosPanel` in the Document Repository (check line endings with `git diff --stat`).
5. **Tests**: `backend/test/live-memos.test.js` (access, chain, return/restart, lock, publish and policy);
   `e2e/memos.spec.ts` (create from the Repository, edit live, approver reads only, approve through to publish).
