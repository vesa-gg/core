-- A start date the migration moved onto the first match day stays moved.
DROP TABLE IF EXISTS public.league_match_day_starts;
DROP TABLE IF EXISTS public.league_match_days;
ALTER TABLE public.league_seasons
    DROP CONSTRAINT IF EXISTS league_seasons_end_date_check,
    DROP COLUMN IF EXISTS review_cutoff,
    DROP COLUMN IF EXISTS roster_change_limit,
    DROP COLUMN IF EXISTS end_date;
