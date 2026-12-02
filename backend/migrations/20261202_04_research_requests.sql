BEGIN;

-- Feature 6: research requests received from ministries and other bodies (by letter, email,
-- phone or meeting) are logged by PSC staff on the requester's behalf, triaged by a Deputy
-- Director or Director, and accepted requests become draft research proposals.
CREATE TABLE IF NOT EXISTS research_requests(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference VARCHAR(20) NOT NULL UNIQUE,
  requesting_institution VARCHAR(200) NOT NULL,
  requester_name VARCHAR(160) NOT NULL DEFAULT '',
  requester_contact VARCHAR(200) NOT NULL DEFAULT '',
  received_via VARCHAR(20) NOT NULL DEFAULT 'Letter' CHECK(received_via IN('Letter','Email','Phone','Meeting','Other')),
  received_on DATE NOT NULL,
  topic VARCHAR(240) NOT NULL,
  research_question TEXT NOT NULL DEFAULT '',
  background TEXT NOT NULL DEFAULT '',
  urgency VARCHAR(20) NOT NULL DEFAULT 'Routine' CHECK(urgency IN('Routine','Priority','Urgent')),
  needed_by DATE,
  status VARCHAR(20) NOT NULL DEFAULT 'Logged' CHECK(status IN('Logged','Accepted','Declined')),
  triage_note TEXT NOT NULL DEFAULT '',
  assigned_to UUID REFERENCES users(id),
  logged_by UUID NOT NULL REFERENCES users(id),
  decided_by UUID REFERENCES users(id),
  decided_at TIMESTAMPTZ,
  proposal_id UUID REFERENCES research_proposals(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS research_requests_status_idx ON research_requests(status,received_on DESC);

ALTER TABLE research_proposals ADD COLUMN IF NOT EXISTS request_id UUID REFERENCES research_requests(id) ON DELETE SET NULL;

COMMIT;
