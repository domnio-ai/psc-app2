-- The public form on the sign-in page also takes feedback on the Commission's research, publications
-- and service. Staff mark feedback as read (Acknowledged) rather than logging it as a request.
ALTER TABLE public_research_submissions DROP CONSTRAINT IF EXISTS public_research_submissions_kind_check;
ALTER TABLE public_research_submissions ADD CONSTRAINT public_research_submissions_kind_check
  CHECK(kind IN('Proposal','Request','Feedback'));
ALTER TABLE public_research_submissions DROP CONSTRAINT IF EXISTS public_research_submissions_status_check;
ALTER TABLE public_research_submissions ADD CONSTRAINT public_research_submissions_status_check
  CHECK(status IN('New','Logged','Declined','Acknowledged'));
