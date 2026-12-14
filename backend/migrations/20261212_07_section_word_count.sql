-- How many words each live report section holds, kept on every save, so task and report
-- progress (sections written, progress bars) counts what was written in the live editor.
ALTER TABLE document_sections ADD COLUMN IF NOT EXISTS word_count INTEGER NOT NULL DEFAULT 0;
