ALTER TABLE public.leaderboard_scores
  ADD COLUMN hidden BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN report_count INTEGER NOT NULL DEFAULT 0;

CREATE TABLE public.leaderboard_reports (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  score_id UUID NOT NULL REFERENCES public.leaderboard_scores(id) ON DELETE CASCADE,
  reporter_token TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (score_id, reporter_token)
);

GRANT ALL ON public.leaderboard_reports TO service_role;

ALTER TABLE public.leaderboard_reports ENABLE ROW LEVEL SECURITY;

-- No public policies: reports are inserted/read only via the server function (service role).
