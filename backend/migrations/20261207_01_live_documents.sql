BEGIN;

-- Live collaborative report documents (Tiptap + Yjs + Hocuspocus).
-- entity_id is polymorphic (no foreign key): for task reports it is assignment_tasks.id.
CREATE TABLE IF NOT EXISTS documents(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind VARCHAR(30) NOT NULL CHECK(kind IN('task_report','assignment_report','research_report','meeting_minutes')),
  entity_type VARCHAR(40) NOT NULL,
  entity_id UUID NOT NULL,
  title VARCHAR(300) NOT NULL DEFAULT '',
  template_id UUID REFERENCES document_templates(id) ON DELETE SET NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'Draft',
  locked BOOLEAN NOT NULL DEFAULT FALSE,
  schema_version INTEGER NOT NULL DEFAULT 1,
  owner_id UUID NOT NULL REFERENCES users(id),
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(kind, entity_type, entity_id)
);
CREATE INDEX IF NOT EXISTS documents_owner_idx ON documents(owner_id);

CREATE TABLE IF NOT EXISTS document_state(
  document_id UUID PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
  ydoc BYTEA NOT NULL,
  content_json JSONB,
  content_text TEXT NOT NULL DEFAULT '',
  html TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS document_sections(
  id UUID PRIMARY KEY,
  document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  title VARCHAR(300) NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,
  owner_id UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewer_id UUID REFERENCES users(id) ON DELETE SET NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'Draft',
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  removed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS document_sections_document_idx ON document_sections(document_id, position);

-- Append-only.
CREATE TABLE IF NOT EXISTS document_snapshots(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  reason VARCHAR(30) NOT NULL CHECK(reason IN('submit','approve','template_change','restore','manual','periodic','migration')),
  ydoc BYTEA NOT NULL,
  content_json JSONB,
  html TEXT NOT NULL DEFAULT '',
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(document_id, number)
);

CREATE TABLE IF NOT EXISTS document_assets(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  storage_key TEXT NOT NULL,
  mime_type VARCHAR(120) NOT NULL,
  bytes BIGINT NOT NULL CHECK(bytes >= 0),
  sha256 CHAR(64) NOT NULL,
  width INTEGER,
  height INTEGER,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS document_assets_document_idx ON document_assets(document_id);

CREATE TABLE IF NOT EXISTS document_edit_log(
  document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id),
  session_started_at TIMESTAMPTZ NOT NULL,
  first_edit_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_edit_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  edit_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(document_id, user_id, session_started_at)
);

-- Keeps a task report's lock and owner in step with its task, and tells the collab server.
CREATE OR REPLACE FUNCTION assignment_tasks_document_lock_fn() RETURNS trigger AS $$
DECLARE
  doc RECORD;
BEGIN
  FOR doc IN
    UPDATE documents
       SET locked = (NEW.contribution_status <> 'Draft' OR NEW.status IN('Completed','Blocked')),
           owner_id = COALESCE(NEW.owner_id, documents.owner_id),
           updated_at = NOW()
     WHERE kind = 'task_report' AND entity_id = NEW.id
     RETURNING id
  LOOP
    PERFORM pg_notify('document_status', doc.id::text);
  END LOOP;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS assignment_tasks_document_lock ON assignment_tasks;
CREATE TRIGGER assignment_tasks_document_lock
  AFTER UPDATE OF contribution_status, status, owner_id ON assignment_tasks
  FOR EACH ROW EXECUTE FUNCTION assignment_tasks_document_lock_fn();

COMMIT;
