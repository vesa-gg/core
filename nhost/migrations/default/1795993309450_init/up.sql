SET check_function_bodies = false;
CREATE TABLE public.dummy_scrim_signups_with_players (
    scrim_id uuid,
    date_time timestamp without time zone,
    team_name text,
    player_one_id uuid,
    player_one_discord_id text,
    player_one_display_name text,
    player_one_overstat_id text,
    player_one_elo numeric,
    player_two_id uuid,
    player_two_discord_id text,
    player_two_display_name text,
    player_two_overstat_id text,
    player_two_elo numeric,
    player_three_id uuid,
    player_three_discord_id text,
    player_three_display_name text,
    player_three_overstat_id text,
    player_three_elo numeric,
    signup_player_id uuid,
    signup_player_discord_id text,
    signup_player_display_name text
);
CREATE FUNCTION public.get_scrim_signups_with_players(scrim_id_search uuid) RETURNS SETOF public.dummy_scrim_signups_with_players
    LANGUAGE plpgsql STABLE
    AS $$
BEGIN
    RETURN QUERY 
    SELECT 
      ss.scrim_id,
      ss.date_time,
      ss.team_name,
      p1.id AS player_one_id,
      p1.discord_id AS player_one_discord_id,
      p1.display_name AS player_one_display_name,
      p1.overstat_id AS player_one_overstat_id,
      p1.elo AS player_one_elo,
      p2.id AS player_two_id,
      p2.discord_id AS player_two_discord_id,
      p2.display_name AS player_two_display_name,
      p2.overstat_id AS player_two_overstat_id,
      p2.elo AS player_two_elo,
      p3.id AS player_three_id,
      p3.discord_id AS player_three_discord_id,
      p3.display_name AS player_three_display_name,
      p3.overstat_id AS player_three_overstat_id,
      p3.elo AS player_three_elo,
      p0.id AS signup_player_id,
      p0.discord_id AS signup_player_discord_id,
      p0.display_name AS signup_player_display_name
  FROM scrim_signups ss
  LEFT JOIN players p0 ON ss.signup_player_id = p0.id
  LEFT JOIN players p1 ON ss.player_one_id = p1.id
  LEFT JOIN players p2 ON ss.player_two_id = p2.id
  LEFT JOIN players p3 ON ss.player_three_id = p3.id
  WHERE ss.scrim_id = scrim_id_search;
END;
$$;
CREATE FUNCTION public.insert_player_if_not_exists(discord_id text, display_name text, overstat_link text) RETURNS uuid
    LANGUAGE plpgsql
    AS $_$
DECLARE
    player_id uuid;
BEGIN
    SELECT id INTO player_id
    FROM players
    WHERE discord_id = $1;
    IF NOT FOUND THEN
        INSERT INTO players (discord_id, display_name, overstat_link)
        VALUES ($1, $2, $3)
        RETURNING id INTO player_id;
    END IF;
    RETURN player_id;
END;
$_$;
CREATE FUNCTION public.upsert_players_with_overstat_link(players_input jsonb) RETURNS TABLE(id uuid, discord_id text, display_name text, overstat_link text)
    LANGUAGE plpgsql
    AS $$
BEGIN
  RETURN QUERY
  INSERT INTO players (discord_id, display_name, overstat_link)
  SELECT
    player->>'discord_id',
    player->>'display_name',
    CASE 
      WHEN player->>'overstat_link' IS NULL THEN p.overstat_link
      ELSE player->>'overstat_link'
    END
  FROM jsonb_array_elements(players_input) AS player
  ON CONFLICT (discord_id) 
  DO UPDATE SET 
    display_name = EXCLUDED.display_name,
    overstat_link = COALESCE(EXCLUDED.overstat_link, players.overstat_link)
  RETURNING id, discord_id, display_name, overstat_link;
END;
$$;
CREATE TABLE public.google_sheets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    sheet_id text NOT NULL,
    tab_name text NOT NULL,
    range_start text NOT NULL
);
CREATE TABLE public.league_lobbies (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    season_id uuid NOT NULL,
    week_number integer NOT NULL,
    week_type text DEFAULT 'regular'::text NOT NULL,
    division text NOT NULL,
    lobby_name text NOT NULL,
    lobby_date date,
    overstat_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT week_type_check CHECK ((week_type = ANY (ARRAY['placement'::text, 'regular'::text])))
);
CREATE TABLE public.league_roster_changes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    season_id uuid NOT NULL,
    team_id uuid,
    team_name text NOT NULL,
    division text NOT NULL,
    player_out_id uuid NOT NULL,
    player_in_id uuid NOT NULL,
    requested_by_id uuid NOT NULL,
    additional_comments text,
    status text DEFAULT 'pending'::text NOT NULL,
    submitted_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.league_seasons (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    signup_start_date timestamp with time zone NOT NULL,
    signup_prio_end_date timestamp with time zone NOT NULL,
    signup_end_date timestamp with time zone NOT NULL,
    start_date timestamp with time zone NOT NULL,
    signup_sheet_id uuid NOT NULL,
    sub_sheet_id uuid NOT NULL,
    roster_change_sheet_id uuid NOT NULL,
    roster_sheet_id uuid NOT NULL
);
CREATE TABLE public.league_sub_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    season_id uuid NOT NULL,
    team_id uuid,
    team_name text NOT NULL,
    division text NOT NULL,
    week_number text NOT NULL,
    player_out_id uuid NOT NULL,
    player_in_id uuid NOT NULL,
    player_in_division text NOT NULL,
    requested_by_id uuid NOT NULL,
    additional_comments text,
    status text DEFAULT 'pending'::text NOT NULL,
    submitted_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.league_team_lobbies (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    lobby_id uuid NOT NULL,
    team_id uuid NOT NULL
);
CREATE TABLE public.league_team_players (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_id uuid NOT NULL,
    player_id uuid NOT NULL,
    slot integer NOT NULL,
    apex_rank text NOT NULL,
    platform text NOT NULL,
    prev_season_division text NOT NULL,
    elo integer,
    CONSTRAINT league_team_players_slot_check CHECK ((slot = ANY (ARRAY[1, 2, 3])))
);
CREATE TABLE public.league_teams (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    season_id uuid NOT NULL,
    team_name text NOT NULL,
    days_unable_to_play text NOT NULL,
    comp_knowledge text NOT NULL,
    additional_comments text,
    status text DEFAULT 'pending'::text NOT NULL,
    submitted_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.lobby_event_times (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    minutes_before integer NOT NULL
);
CREATE TABLE public.players (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    display_name text NOT NULL,
    discord_id text NOT NULL,
    overstat_id text,
    elo numeric
);
CREATE TABLE public.prio (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    player_id uuid NOT NULL,
    start_date timestamp with time zone NOT NULL,
    end_date timestamp with time zone NOT NULL,
    amount numeric NOT NULL,
    reason text NOT NULL
);
CREATE TABLE public.scrim_admin_roles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    discord_role_id text NOT NULL,
    role_name text NOT NULL
);
CREATE TABLE public.scrim_bans (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    player_id uuid NOT NULL,
    start_date date DEFAULT now() NOT NULL,
    end_date date NOT NULL,
    reason text NOT NULL
);
CREATE TABLE public.scrim_signups (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    scrim_id uuid NOT NULL,
    date_time timestamp without time zone DEFAULT now() NOT NULL,
    team_name text NOT NULL,
    player_one_id uuid NOT NULL,
    player_two_id uuid NOT NULL,
    player_three_id uuid NOT NULL,
    combined_elo numeric,
    signup_player_id uuid NOT NULL
);
CREATE TABLE public.scrims (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    date_time_field timestamp with time zone NOT NULL,
    overstat_link character varying(500),
    discord_channel text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    overstat_json jsonb,
    overstat_id text,
    scrim_type text DEFAULT 'regular'::text NOT NULL
);
CREATE TABLE public.static_key_value (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    value text NOT NULL
);
ALTER TABLE ONLY public.scrim_signups
    ADD CONSTRAINT "ScrimSignups_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public.google_sheets
    ADD CONSTRAINT google_sheets_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.league_lobbies
    ADD CONSTRAINT league_lobbies_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.league_roster_changes
    ADD CONSTRAINT league_roster_changes_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.league_seasons
    ADD CONSTRAINT league_seasons_name_key UNIQUE (name);
ALTER TABLE ONLY public.league_seasons
    ADD CONSTRAINT league_seasons_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.league_sub_requests
    ADD CONSTRAINT league_sub_requests_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.league_team_lobbies
    ADD CONSTRAINT league_team_lobbies_lobby_id_team_id_key UNIQUE (lobby_id, team_id);
ALTER TABLE ONLY public.league_team_lobbies
    ADD CONSTRAINT league_team_lobbies_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.league_team_players
    ADD CONSTRAINT league_team_players_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.league_teams
    ADD CONSTRAINT league_teams_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.lobby_event_times
    ADD CONSTRAINT lobby_event_times_name_key UNIQUE (name);
ALTER TABLE ONLY public.lobby_event_times
    ADD CONSTRAINT lobby_event_times_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.prio
    ADD CONSTRAINT low_prio_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.players
    ADD CONSTRAINT players_discord_id_key UNIQUE (discord_id);
ALTER TABLE ONLY public.players
    ADD CONSTRAINT players_overstat_link_key UNIQUE (overstat_id);
ALTER TABLE ONLY public.players
    ADD CONSTRAINT players_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.scrim_admin_roles
    ADD CONSTRAINT scrim_admin_roles_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.scrim_bans
    ADD CONSTRAINT scrim_bans_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.scrims
    ADD CONSTRAINT scrims_overstat_id_unique UNIQUE (overstat_id);
ALTER TABLE ONLY public.scrims
    ADD CONSTRAINT scrims_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.static_key_value
    ADD CONSTRAINT static_key_value_key_key UNIQUE (name);
ALTER TABLE ONLY public.static_key_value
    ADD CONSTRAINT static_key_value_pkey PRIMARY KEY (id);
CREATE INDEX league_lobbies_season_id_division_idx ON public.league_lobbies USING btree (season_id, division);
CREATE INDEX league_lobbies_season_id_week_idx ON public.league_lobbies USING btree (season_id, week_number);
CREATE INDEX league_roster_changes_season_id_idx ON public.league_roster_changes USING btree (season_id);
CREATE INDEX league_sub_requests_season_id_idx ON public.league_sub_requests USING btree (season_id);
CREATE INDEX league_team_lobbies_team_id_idx ON public.league_team_lobbies USING btree (team_id);
CREATE INDEX league_team_players_team_id_idx ON public.league_team_players USING btree (team_id);
CREATE INDEX league_teams_season_id_team_name_idx ON public.league_teams USING btree (season_id, team_name);
ALTER TABLE ONLY public.scrim_signups
    ADD CONSTRAINT "ScrimSignups_player_one_id_fkey" FOREIGN KEY (player_one_id) REFERENCES public.players(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE ONLY public.scrim_signups
    ADD CONSTRAINT "ScrimSignups_player_three_id_fkey" FOREIGN KEY (player_three_id) REFERENCES public.players(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE ONLY public.scrim_signups
    ADD CONSTRAINT "ScrimSignups_player_two_id_fkey" FOREIGN KEY (player_two_id) REFERENCES public.players(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE ONLY public.scrim_signups
    ADD CONSTRAINT "ScrimSignups_scrim_id_fkey" FOREIGN KEY (scrim_id) REFERENCES public.scrims(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE ONLY public.league_lobbies
    ADD CONSTRAINT league_lobbies_season_id_fkey FOREIGN KEY (season_id) REFERENCES public.league_seasons(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE ONLY public.league_roster_changes
    ADD CONSTRAINT league_roster_changes_player_in_id_fkey FOREIGN KEY (player_in_id) REFERENCES public.players(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE ONLY public.league_roster_changes
    ADD CONSTRAINT league_roster_changes_player_out_id_fkey FOREIGN KEY (player_out_id) REFERENCES public.players(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE ONLY public.league_roster_changes
    ADD CONSTRAINT league_roster_changes_requested_by_id_fkey FOREIGN KEY (requested_by_id) REFERENCES public.players(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE ONLY public.league_roster_changes
    ADD CONSTRAINT league_roster_changes_season_id_fkey FOREIGN KEY (season_id) REFERENCES public.league_seasons(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE ONLY public.league_roster_changes
    ADD CONSTRAINT league_roster_changes_team_id_fkey FOREIGN KEY (team_id) REFERENCES public.league_teams(id) ON UPDATE RESTRICT ON DELETE SET NULL;
ALTER TABLE ONLY public.league_seasons
    ADD CONSTRAINT league_seasons_roster_change_sheet_id_fkey FOREIGN KEY (roster_change_sheet_id) REFERENCES public.google_sheets(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE ONLY public.league_seasons
    ADD CONSTRAINT league_seasons_roster_sheet_id_fkey FOREIGN KEY (roster_sheet_id) REFERENCES public.google_sheets(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE ONLY public.league_seasons
    ADD CONSTRAINT league_seasons_signup_sheet_id_fkey FOREIGN KEY (signup_sheet_id) REFERENCES public.google_sheets(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE ONLY public.league_seasons
    ADD CONSTRAINT league_seasons_sub_sheet_id_fkey FOREIGN KEY (sub_sheet_id) REFERENCES public.google_sheets(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE ONLY public.league_sub_requests
    ADD CONSTRAINT league_sub_requests_player_in_id_fkey FOREIGN KEY (player_in_id) REFERENCES public.players(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE ONLY public.league_sub_requests
    ADD CONSTRAINT league_sub_requests_player_out_id_fkey FOREIGN KEY (player_out_id) REFERENCES public.players(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE ONLY public.league_sub_requests
    ADD CONSTRAINT league_sub_requests_requested_by_id_fkey FOREIGN KEY (requested_by_id) REFERENCES public.players(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE ONLY public.league_sub_requests
    ADD CONSTRAINT league_sub_requests_season_id_fkey FOREIGN KEY (season_id) REFERENCES public.league_seasons(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE ONLY public.league_sub_requests
    ADD CONSTRAINT league_sub_requests_team_id_fkey FOREIGN KEY (team_id) REFERENCES public.league_teams(id) ON UPDATE RESTRICT ON DELETE SET NULL;
ALTER TABLE ONLY public.league_team_lobbies
    ADD CONSTRAINT league_team_lobbies_lobby_id_fkey FOREIGN KEY (lobby_id) REFERENCES public.league_lobbies(id) ON UPDATE RESTRICT ON DELETE CASCADE;
ALTER TABLE ONLY public.league_team_lobbies
    ADD CONSTRAINT league_team_lobbies_team_id_fkey FOREIGN KEY (team_id) REFERENCES public.league_teams(id) ON UPDATE RESTRICT ON DELETE CASCADE;
ALTER TABLE ONLY public.league_team_players
    ADD CONSTRAINT league_team_players_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.players(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE ONLY public.league_team_players
    ADD CONSTRAINT league_team_players_team_id_fkey FOREIGN KEY (team_id) REFERENCES public.league_teams(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE ONLY public.league_teams
    ADD CONSTRAINT league_teams_season_id_fkey FOREIGN KEY (season_id) REFERENCES public.league_seasons(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE ONLY public.prio
    ADD CONSTRAINT low_prio_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.players(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE ONLY public.scrim_bans
    ADD CONSTRAINT scrim_bans_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.players(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE ONLY public.scrim_signups
    ADD CONSTRAINT scrim_signups_signup_player_id_fkey FOREIGN KEY (signup_player_id) REFERENCES public.players(id) ON UPDATE RESTRICT ON DELETE RESTRICT;
