DROP POLICY IF EXISTS "Leaderboard scores are publicly readable" ON public.leaderboard_scores;

CREATE POLICY "Public can read non-hidden leaderboard scores"
ON public.leaderboard_scores
FOR SELECT
USING (hidden = false);