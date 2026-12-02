BEGIN;

-- Feature 9: data collection instruments (questionnaires, interview guides ...) attached to a
-- research project, with versioned files and fieldwork progress.
CREATE TABLE IF NOT EXISTS research_instruments(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES research_projects(id) ON DELETE CASCADE,
  title VARCHAR(240) NOT NULL,
  instrument_type VARCHAR(40) NOT NULL DEFAULT 'Questionnaire' CHECK(instrument_type IN('Questionnaire','Interview guide','Focus group guide','Observation checklist','Data template','Other')),
  status VARCHAR(20) NOT NULL DEFAULT 'Draft' CHECK(status IN('Draft','Approved for use','In the field','Closed')),
  target_responses INTEGER CHECK(target_responses IS NULL OR target_responses BETWEEN 1 AND 1000000),
  collected_responses INTEGER NOT NULL DEFAULT 0 CHECK(collected_responses BETWEEN 0 AND 1000000),
  notes TEXT NOT NULL DEFAULT '',
  approved_by UUID REFERENCES users(id),
  approved_at TIMESTAMPTZ,
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS research_instruments_project_idx ON research_instruments(project_id);

CREATE TABLE IF NOT EXISTS research_instrument_versions(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  instrument_id UUID NOT NULL REFERENCES research_instruments(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL,
  original_name VARCHAR(255) NOT NULL,
  storage_path VARCHAR(255) NOT NULL,
  mime_type VARCHAR(120) NOT NULL,
  size_bytes BIGINT NOT NULL,
  sha256 CHAR(64) NOT NULL,
  change_note TEXT NOT NULL DEFAULT '',
  uploaded_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(instrument_id, version_number)
);

COMMIT;
