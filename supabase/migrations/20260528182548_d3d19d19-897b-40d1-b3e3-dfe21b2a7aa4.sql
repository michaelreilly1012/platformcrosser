CREATE TABLE public.leaderboard_name_owners (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  name_lower TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  client_token TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE INDEX idx_leaderboard_name_owners_token ON public.leaderboard_name_owners(client_token);

GRANT ALL ON public.leaderboard_name_owners TO service_role;

ALTER TABLE public.leaderboard_name_owners ENABLE ROW LEVEL SECURITY;