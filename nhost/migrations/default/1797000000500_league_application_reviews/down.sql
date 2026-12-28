DROP TRIGGER IF EXISTS league_team_applications_log_revisit_flag ON public.league_team_applications;
DROP FUNCTION IF EXISTS public.log_league_application_revisit_flag();
DROP TRIGGER IF EXISTS league_team_applications_log_review ON public.league_team_applications;
DROP FUNCTION IF EXISTS public.log_league_application_review();
DROP TRIGGER IF EXISTS league_team_applications_clear_revisit_flag ON public.league_team_applications;
DROP FUNCTION IF EXISTS public.clear_league_application_revisit_flag();
DROP TABLE IF EXISTS public.league_application_review_log;
DROP TABLE IF EXISTS public.league_application_comments;
ALTER TABLE public.league_team_applications
    DROP COLUMN IF EXISTS revisit_changed_by_player_id,
    DROP COLUMN IF EXISTS revisit_after_placements;
