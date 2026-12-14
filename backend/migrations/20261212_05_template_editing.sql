-- Report templates can be edited by Directorate administrators. An edited template is marked
-- customised, so the built-in library no longer overwrites it, and carries its own style.
ALTER TABLE document_templates ADD COLUMN IF NOT EXISTS customised BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE document_templates ADD COLUMN IF NOT EXISTS style JSONB NOT NULL DEFAULT '{}'::jsonb;
