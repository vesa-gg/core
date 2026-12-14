ALTER TABLE public.league_team_players ALTER COLUMN elo TYPE integer USING round(elo)::integer;
ALTER TABLE public.league_team_players DROP COLUMN IF EXISTS prev_season_team_name;
DROP TABLE IF EXISTS public.league_team_applications;
ALTER TABLE public.league_seasons DROP COLUMN IF EXISTS application_form_id;
DROP TABLE IF EXISTS public.league_application_questions;
DROP TABLE IF EXISTS public.league_application_forms;
DELETE FROM public.role_permissions WHERE permission = 'league_application_reviewer';
DELETE FROM public.permissions WHERE name = 'league_application_reviewer';
