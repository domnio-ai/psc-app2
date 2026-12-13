-- Feedback from the public is handled in its own inbox: a manager assigns it to an officer, the
-- officer replies (by email when it is set up, otherwise recorded for a manual reply) and closes it.
-- Every step and internal note is kept in public_submission_events.
ALTER TABLE public_research_submissions DROP CONSTRAINT IF EXISTS public_research_submissions_status_check;
ALTER TABLE public_research_submissions ADD CONSTRAINT public_research_submissions_status_check
  CHECK(status IN('New','Logged','Declined','Acknowledged','Assigned','Responded','Closed'));
ALTER TABLE public_research_submissions ADD COLUMN IF NOT EXISTS assigned_to UUID REFERENCES users(id);
ALTER TABLE public_research_submissions ADD COLUMN IF NOT EXISTS assigned_at TIMESTAMPTZ;
ALTER TABLE public_research_submissions ADD COLUMN IF NOT EXISTS response_text TEXT NOT NULL DEFAULT '';
ALTER TABLE public_research_submissions ADD COLUMN IF NOT EXISTS responded_by UUID REFERENCES users(id);
ALTER TABLE public_research_submissions ADD COLUMN IF NOT EXISTS responded_at TIMESTAMPTZ;
ALTER TABLE public_research_submissions ADD COLUMN IF NOT EXISTS reply_delivery VARCHAR(20)
  CHECK(reply_delivery IS NULL OR reply_delivery IN('Emailed','Manual'));
ALTER TABLE public_research_submissions ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS public_research_submissions_assigned_idx ON public_research_submissions(assigned_to) WHERE assigned_to IS NOT NULL;

CREATE TABLE IF NOT EXISTS public_submission_events(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id UUID NOT NULL REFERENCES public_research_submissions(id) ON DELETE CASCADE,
  user_id UUID REFERENCES users(id),
  action VARCHAR(30) NOT NULL CHECK(action IN('Assigned','Note','Responded','Closed','Reopened')),
  body TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS public_submission_events_submission_idx ON public_submission_events(submission_id, created_at);
