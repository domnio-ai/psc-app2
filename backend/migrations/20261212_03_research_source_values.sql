-- The Evidence screen and the API offer provenance Internal, External, Primary Evidence and
-- Secondary Evidence, and quality Unrated (its default). The table accepted only an older set,
-- so adding a source with those values failed. Accept both sets; existing rows keep their values.
ALTER TABLE research_sources DROP CONSTRAINT IF EXISTS research_sources_provenance_check;
ALTER TABLE research_sources ADD CONSTRAINT research_sources_provenance_check
  CHECK (provenance IN ('Internal','External','Primary Evidence','Secondary Evidence','Approved App2','Primary Field Evidence'));
ALTER TABLE research_sources DROP CONSTRAINT IF EXISTS research_sources_quality_check;
ALTER TABLE research_sources ADD CONSTRAINT research_sources_quality_check
  CHECK (quality IN ('Unrated','Low','Moderate','High'));
