CREATE TABLE public.leaderboard_scores (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 20),
  score INTEGER NOT NULL CHECK (score >= 0 AND score <= 100000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_leaderboard_scores_score_desc ON public.leaderboard_scores (score DESC, created_at ASC);

GRANT SELECT ON public.leaderboard_scores TO anon, authenticated;
GRANT ALL ON public.leaderboard_scores TO service_role;

ALTER TABLE public.leaderboard_scores ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Leaderboard scores are publicly readable"
ON public.leaderboard_scores
FOR SELECT
USING (true);