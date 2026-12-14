BEGIN;

-- Research proposals: a concept note that the proposer's Deputy Director approves, returns or
-- rejects. Only an approved proposal becomes a research project (created in Planning).
CREATE TABLE IF NOT EXISTS research_proposals(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title VARCHAR(240) NOT NULL,
  concept_note TEXT NOT NULL DEFAULT '',
  research_question TEXT NOT NULL DEFAULT '',
  justification TEXT NOT NULL DEFAULT '',
  objectives TEXT NOT NULL DEFAULT '',
  methodology TEXT NOT NULL DEFAULT '',
  resources TEXT NOT NULL DEFAULT '',
  expected_start DATE,
  expected_end DATE,
  status VARCHAR(20) NOT NULL DEFAULT 'Draft' CHECK(status IN('Draft','Submitted','Returned','Approved','Rejected')),
  proposer_id UUID NOT NULL REFERENCES users(id),
  approver_id UUID REFERENCES users(id),
  approver_from_line BOOLEAN NOT NULL DEFAULT FALSE,
  decision_note TEXT NOT NULL DEFAULT '',
  decided_by UUID REFERENCES users(id),
  decided_at TIMESTAMPTZ,
  submitted_at TIMESTAMPTZ,
  project_id UUID REFERENCES research_projects(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK(expected_end IS NULL OR expected_start IS NULL OR expected_end>=expected_start)
);
CREATE INDEX IF NOT EXISTS research_proposals_proposer_idx ON research_proposals(proposer_id,status);
CREATE INDEX IF NOT EXISTS research_proposals_approver_idx ON research_proposals(approver_id,status);

CREATE TABLE IF NOT EXISTS research_proposal_events(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  proposal_id UUID NOT NULL REFERENCES research_proposals(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id),
  action VARCHAR(30) NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS research_proposal_events_idx ON research_proposal_events(proposal_id,created_at DESC);

COMMIT;
