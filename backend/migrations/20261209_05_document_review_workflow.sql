BEGIN;
-- Document review: a reviewer can send a document back for changes (the owner fixes it and
-- resubmits) or reject it outright (final). Each review gets a due date for reminders.
DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT con.conname FROM pg_constraint con JOIN pg_class rel ON rel.oid=con.conrelid
     WHERE con.contype='c' AND rel.relname='knowledge_items'
       AND pg_get_constraintdef(con.oid) ILIKE '%Pending Approval%'
  LOOP
    EXECUTE format('ALTER TABLE knowledge_items DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE knowledge_items ADD CONSTRAINT knowledge_items_status_check
  CHECK(status IN('Draft','Pending Approval','Changes Requested','Published','Rejected','Archived'));

DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT con.conname FROM pg_constraint con JOIN pg_class rel ON rel.oid=con.conrelid
     WHERE con.contype='c' AND rel.relname='document_reviews'
       AND pg_get_constraintdef(con.oid) ILIKE '%RESUBMITTED%'
  LOOP
    EXECUTE format('ALTER TABLE document_reviews DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE document_reviews ADD CONSTRAINT document_reviews_action_check
  CHECK(action IN('SUBMITTED','ASSIGNED','APPROVED','REJECTED','RESUBMITTED','CHANGES_REQUESTED'));

ALTER TABLE knowledge_items ADD COLUMN IF NOT EXISTS review_due_date DATE;
ALTER TABLE knowledge_items ADD COLUMN IF NOT EXISTS review_submitted_at TIMESTAMPTZ;

-- Until now every rejection told the owner it was "returned for correction" and let them
-- resubmit, so existing rejected documents are really documents sent back for changes.
-- Imported research is the exception: its reader rejects for good, so it stays Rejected.
UPDATE knowledge_items k SET status='Changes Requested'
 WHERE k.status='Rejected'
   AND NOT EXISTS(SELECT 1 FROM external_research_imports e WHERE e.knowledge_id=k.id);

-- Documents already waiting for review get a due date seven days after their last change.
UPDATE knowledge_items
   SET review_due_date=COALESCE(review_due_date,(updated_at AT TIME ZONE 'Africa/Nairobi')::date+7),
       review_submitted_at=COALESCE(review_submitted_at,updated_at)
 WHERE status='Pending Approval';

CREATE INDEX IF NOT EXISTS knowledge_items_review_due_idx
  ON knowledge_items(reviewer_id,review_due_date) WHERE status='Pending Approval';
COMMIT;
