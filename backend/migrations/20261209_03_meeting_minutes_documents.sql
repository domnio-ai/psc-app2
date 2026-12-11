BEGIN;

-- Keeps a meeting's live minutes document locked while its latest minutes version is submitted
-- or approved, and its owner in step with the meeting's organiser; tells the collab server.
CREATE OR REPLACE FUNCTION meeting_minutes_document_sync(meeting UUID) RETURNS void AS $$
DECLARE
  doc RECORD;
  is_locked BOOLEAN;
  organiser UUID;
BEGIN
  SELECT COALESCE((SELECT mm.status IN('Submitted','Approved') FROM meeting_minutes mm
                    WHERE mm.meeting_id = meeting ORDER BY mm.version_no DESC LIMIT 1), FALSE)
    INTO is_locked;
  SELECT m.created_by INTO organiser FROM meetings m WHERE m.id = meeting;
  FOR doc IN
    UPDATE documents
       SET locked = is_locked,
           owner_id = COALESCE(organiser, documents.owner_id),
           updated_at = NOW()
     WHERE kind = 'meeting_minutes' AND entity_type = 'meeting' AND entity_id = meeting
       AND (documents.locked IS DISTINCT FROM is_locked
            OR documents.owner_id IS DISTINCT FROM COALESCE(organiser, documents.owner_id))
     RETURNING id
  LOOP
    PERFORM pg_notify('document_status', doc.id::text);
  END LOOP;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION meeting_minutes_document_lock_fn() RETURNS trigger AS $$
BEGIN
  PERFORM meeting_minutes_document_sync(NEW.meeting_id);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION meetings_document_owner_fn() RETURNS trigger AS $$
BEGIN
  PERFORM meeting_minutes_document_sync(NEW.id);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS meeting_minutes_document_lock ON meeting_minutes;
CREATE TRIGGER meeting_minutes_document_lock
  AFTER INSERT OR UPDATE OF status ON meeting_minutes
  FOR EACH ROW EXECUTE FUNCTION meeting_minutes_document_lock_fn();

DROP TRIGGER IF EXISTS meetings_document_owner ON meetings;
CREATE TRIGGER meetings_document_owner
  AFTER UPDATE OF created_by ON meetings
  FOR EACH ROW EXECUTE FUNCTION meetings_document_owner_fn();

COMMIT;
