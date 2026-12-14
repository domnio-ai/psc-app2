-- Research proposals and requests sent by the public from the sign-in page. Staff who triage
-- research requests log a good one as a research request, or decline it.
CREATE TABLE IF NOT EXISTS public_research_submissions(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference VARCHAR(20) NOT NULL UNIQUE,
  kind VARCHAR(20) NOT NULL CHECK(kind IN('Proposal','Request')),
  title VARCHAR(240) NOT NULL,
  description TEXT NOT NULL,
  organisation VARCHAR(200) NOT NULL,
  submitter_name VARCHAR(160) NOT NULL,
  email VARCHAR(200) NOT NULL,
  phone VARCHAR(40) NOT NULL DEFAULT '',
  consent BOOLEAN NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'New' CHECK(status IN('New','Logged','Declined')),
  decision_note TEXT NOT NULL DEFAULT '',
  decided_by UUID REFERENCES users(id),
  decided_at TIMESTAMPTZ,
  request_id UUID REFERENCES research_requests(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS public_research_submissions_status_idx ON public_research_submissions(status, created_at DESC);

-- A request logged from the online form says so.
ALTER TABLE research_requests DROP CONSTRAINT IF EXISTS research_requests_received_via_check;
ALTER TABLE research_requests ADD CONSTRAINT research_requests_received_via_check
  CHECK(received_via IN('Letter','Email','Phone','Meeting','Other','Online form'));
