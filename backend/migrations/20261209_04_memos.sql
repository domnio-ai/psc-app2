BEGIN;

-- Memos: written in the live editor (documents.kind='memo', entity_type='memo', entity_id=memos.id),
-- approved by an ordered chain of approvers, published to the Repository as a PDF when approved.
ALTER TABLE documents DROP CONSTRAINT IF EXISTS documents_kind_check;
ALTER TABLE documents ADD CONSTRAINT documents_kind_check
  CHECK(kind IN('task_report','assignment_report','research_report','meeting_minutes','memo'));

-- Approved memos are published to the Repository under this category.
INSERT INTO document_categories(name) VALUES('Memos') ON CONFLICT(name) DO NOTHING;

CREATE TABLE IF NOT EXISTS memo_reference_sequences(
  year INTEGER PRIMARY KEY,
  last_number INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS memos(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference VARCHAR(40) NOT NULL UNIQUE,
  subject VARCHAR(300) NOT NULL,
  to_line VARCHAR(500) NOT NULL DEFAULT '',
  cc_line VARCHAR(500) NOT NULL DEFAULT '',
  classification VARCHAR(20) NOT NULL DEFAULT 'INTERNAL'
    CHECK(classification IN('PUBLIC','INTERNAL','CONFIDENTIAL','RESTRICTED')),
  status VARCHAR(20) NOT NULL DEFAULT 'Draft' CHECK(status IN('Draft','In Review','Returned','Approved')),
  current_step INTEGER,
  author_id UUID NOT NULL REFERENCES users(id),
  submitted_at TIMESTAMPTZ,
  approved_at TIMESTAMPTZ,
  repository_document_id UUID REFERENCES knowledge_items(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS memos_author_idx ON memos(author_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS memo_approvers(
  memo_id UUID NOT NULL REFERENCES memos(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK(position BETWEEN 1 AND 5),
  approver_id UUID NOT NULL REFERENCES users(id),
  PRIMARY KEY(memo_id, position),
  UNIQUE(memo_id, approver_id)
);
CREATE INDEX IF NOT EXISTS memo_approvers_approver_idx ON memo_approvers(approver_id);

CREATE TABLE IF NOT EXISTS memo_actions(
  id BIGSERIAL PRIMARY KEY,
  memo_id UUID NOT NULL REFERENCES memos(id) ON DELETE CASCADE,
  actor_id UUID NOT NULL REFERENCES users(id),
  action VARCHAR(20) NOT NULL CHECK(action IN('created','submitted','approved','returned','withdrawn','published')),
  step INTEGER,
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS memo_actions_memo_idx ON memo_actions(memo_id, id);

-- Keeps a memo's live document locked while the memo is in review or approved; tells the collab server.
CREATE OR REPLACE FUNCTION memo_document_lock_fn() RETURNS trigger AS $$
DECLARE
  doc RECORD;
  is_locked BOOLEAN := NEW.status IN('In Review','Approved');
BEGIN
  UPDATE documents
     SET status = NEW.status, title = LEFT(NEW.subject, 300), updated_at = NOW()
   WHERE kind = 'memo' AND entity_type = 'memo' AND entity_id = NEW.id
     AND (documents.status IS DISTINCT FROM NEW.status OR documents.title IS DISTINCT FROM LEFT(NEW.subject, 300));
  -- Only a change of lock reconnects the editors.
  FOR doc IN
    UPDATE documents SET locked = is_locked, updated_at = NOW()
     WHERE kind = 'memo' AND entity_type = 'memo' AND entity_id = NEW.id AND documents.locked IS DISTINCT FROM is_locked
     RETURNING id
  LOOP
    PERFORM pg_notify('document_status', doc.id::text);
  END LOOP;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS memo_document_lock ON memos;
CREATE TRIGGER memo_document_lock
  AFTER UPDATE OF status, subject ON memos
  FOR EACH ROW EXECUTE FUNCTION memo_document_lock_fn();

COMMIT;
