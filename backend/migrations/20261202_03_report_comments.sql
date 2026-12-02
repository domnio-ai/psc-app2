BEGIN;

-- Feature 5: review comments anchored to a passage of a report, with replies and resolution.
-- One store for the three working areas. The passage is kept as quoted text, so the governed
-- report content itself is never altered by commenting.
CREATE TABLE IF NOT EXISTS report_comments(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  area VARCHAR(20) NOT NULL CHECK(area IN('assignment','research','task')),
  record_id UUID NOT NULL,
  section_title VARCHAR(240) NOT NULL DEFAULT '',
  quote TEXT NOT NULL DEFAULT '' CHECK(char_length(quote) <= 1000),
  body TEXT NOT NULL CHECK(char_length(btrim(body)) BETWEEN 1 AND 4000),
  author_id UUID NOT NULL REFERENCES users(id),
  parent_id UUID REFERENCES report_comments(id) ON DELETE CASCADE,
  resolved_at TIMESTAMPTZ,
  resolved_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS report_comments_record_idx ON report_comments(area,record_id,created_at);
CREATE INDEX IF NOT EXISTS report_comments_open_idx ON report_comments(area,record_id) WHERE parent_id IS NULL AND resolved_at IS NULL;

COMMIT;
