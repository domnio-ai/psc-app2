BEGIN;

-- Feature 8: a department-wide reference library, and which references each report cites.
CREATE TABLE IF NOT EXISTS reference_library(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_type VARCHAR(20) NOT NULL DEFAULT 'Report' CHECK(source_type IN('Report','Article','Book','Legislation','Policy','Website','Dataset','Other')),
  title VARCHAR(400) NOT NULL,
  author VARCHAR(300) NOT NULL DEFAULT '',
  publication_year INTEGER CHECK(publication_year IS NULL OR publication_year BETWEEN 1800 AND 2100),
  publisher VARCHAR(300) NOT NULL DEFAULT '',
  url VARCHAR(600) NOT NULL DEFAULT '',
  identifier VARCHAR(200) NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS reference_library_search_idx ON reference_library(lower(title), lower(author));

CREATE TABLE IF NOT EXISTS report_citations(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  area VARCHAR(20) NOT NULL CHECK(area IN('assignment','research','task')),
  record_id UUID NOT NULL,
  reference_id UUID NOT NULL REFERENCES reference_library(id) ON DELETE CASCADE,
  cited_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(area, record_id, reference_id)
);
CREATE INDEX IF NOT EXISTS report_citations_record_idx ON report_citations(area, record_id);

COMMIT;
