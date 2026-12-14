-- A snapshot remembers the document's template when it was taken, so restoring it (for
-- example undoing a template change) puts that template back with the content.
ALTER TABLE document_snapshots
  ADD COLUMN IF NOT EXISTS template_id UUID REFERENCES document_templates(id) ON DELETE SET NULL;
