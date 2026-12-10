BEGIN;
-- Notices read the Uwazi way: one live notice per record and event, and plain quotation marks.

-- Older notices were stored with their curly quotes encoded twice. Repair them so they read
-- properly and so the "already sent" checks, which now use real quotes, still match them.
UPDATE notifications
SET title = replace(replace(title, U&'\00C3\00A2\00E2\201A\00AC\00C5\201C', U&'\201C'), U&'\00C3\00A2\00E2\201A\00AC\00C2\009D', U&'\201D'),
    body = replace(replace(body, U&'\00C3\00A2\00E2\201A\00AC\00C5\201C', U&'\201C'), U&'\00C3\00A2\00E2\201A\00AC\00C2\009D', U&'\201D')
WHERE title LIKE U&'%\00C3\00A2\00E2\201A\00AC%' OR body LIKE U&'%\00C3\00A2\00E2\201A\00AC%';

-- Finding the newer notice for the same record and event, to close the older ones.
CREATE INDEX IF NOT EXISTS notifications_record_event_idx
  ON notifications(user_id, entity_type, entity_id, title, created_at DESC)
  WHERE closed_at IS NULL;
COMMIT;
