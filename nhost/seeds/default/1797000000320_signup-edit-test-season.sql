-- Local dev only (seeds never deploy). A season whose signups are open when
-- the seed runs, with one team that applied, for trying signup changes
-- (docs/features/signup-change-requests.md) on the website.
--
-- Dates are relative to when the seed runs: signups opened a week ago, the
-- priority deadline is in a week (changes save straight away), signups close
-- in 10 days and the season starts in 14. To try the other modes, move the
-- dates in the Hasura console, e.g. a priority deadline in the past makes
-- changes requests, and a start date in the past closes them.
--
-- Player 1 is TheHeuman (Discord 315310843317321732). Players 2 and 3 are
-- placeholders who aren't in the League Discord: the Worker looks every
-- player up there on save, so swap them for real members on the first edit.
INSERT INTO public.league_seasons (id, name, signup_start_date, signup_prio_end_date, signup_end_date, start_date, end_date, signup_sheet_id, sub_sheet_id, roster_change_sheet_id, roster_sheet_id, application_form_id) VALUES
  ('5e1c0a7d-3b2f-4c8e-9a6d-1f4b7c2e9d01', 'S15 (local test)',
   now() - interval '7 days', now() + interval '7 days', now() + interval '10 days',
   -- Midnight Eastern 14 days from now; the end is 12 hours after the last games.
   ((now() AT TIME ZONE 'America/New_York')::date + 14)::timestamp AT TIME ZONE 'America/New_York',
   ((now() AT TIME ZONE 'America/New_York')::date + 14 + 60 + time '08:00') AT TIME ZONE 'America/New_York',
   'f148d921-b95c-42bc-bb2d-c705f10b7570', '21af6e03-671b-4dc1-9101-2531799e7da2', '4a18fd46-b155-4ea8-b203-a9a83ba23e6e', '9c3e5b7a-2f41-4d8e-a6b0-7e1d2c4f8a93',
   '6a1f3c2e-8d4b-4f7a-9c1e-2b5d7e9f0a13')
ON CONFLICT (id) DO NOTHING;

-- The usual schedule (4 placement days, 6 weeks, Match Point), counted from
-- the season's start, at 8 PM Eastern. To try a season that's being played,
-- move these dates back along with the season's own.
WITH days AS (
  INSERT INTO public.league_match_days (season_id, type, number)
  SELECT '5e1c0a7d-3b2f-4c8e-9a6d-1f4b7c2e9d01', v.type, v.number
  FROM (VALUES
    ('placement', 1), ('placement', 2), ('placement', 3), ('placement', 4),
    ('regular', 1), ('regular', 2), ('regular', 3), ('regular', 4), ('regular', 5), ('regular', 6),
    ('match_point', 1)
  ) AS v (type, number)
  WHERE NOT EXISTS (
    SELECT 1 FROM public.league_match_days WHERE season_id = '5e1c0a7d-3b2f-4c8e-9a6d-1f4b7c2e9d01'
  )
  RETURNING id, type, number
)
INSERT INTO public.league_match_day_starts (match_day_id, division, starts_at)
SELECT days.id, d.division,
  ((s.start_date AT TIME ZONE 'America/New_York')::date
    + CASE days.type
        WHEN 'placement' THEN (ARRAY[0, 2, 7, 9])[days.number]
        WHEN 'regular' THEN 7 + 7 * days.number + d.days
        ELSE 56 + d.days
      END
    + time '20:00') AT TIME ZONE 'America/New_York'
FROM days
JOIN public.league_seasons s ON s.id = '5e1c0a7d-3b2f-4c8e-9a6d-1f4b7c2e9d01'
CROSS JOIN (VALUES
  ('Division1', 3), ('Division2', 2), ('Division3', 0), ('Division4', 2),
  ('Division5', 0), ('Division6', 3), ('Division7', 2), ('Division8', 0)
) AS d (division, days);

INSERT INTO public.players (display_name, discord_id, overstat_id) VALUES
  ('TheHeuman',          '315310843317321732', '357606'),
  ('Placeholder Two',    '100000000000000002', NULL),
  ('Placeholder Three',  '100000000000000003', NULL)
ON CONFLICT (discord_id) DO NOTHING;

INSERT INTO public.league_teams (id, season_id, team_name, days_unable_to_play, comp_knowledge, additional_comments) VALUES
  ('7c2d9e41-6a0b-4f3e-8d5c-2b9a1e7f4c02', '5e1c0a7d-3b2f-4c8e-9a6d-1f4b7c2e9d01', 'Local Test Squad',
   'Open schedule', 'Scrim 3 nights a week for a year, NAE', 'Seeded for testing signup changes')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.league_team_players (team_id, player_id, slot, apex_rank, platform, prev_season_division, prev_season_team_name)
SELECT '7c2d9e41-6a0b-4f3e-8d5c-2b9a1e7f4c02', p.id, v.slot, v.apex_rank, v.platform, v.division, v.prev_team
FROM (VALUES
  ('315310843317321732', 1, 'Masters',     'pc',          'Division2', 'Night Owls'),
  ('100000000000000002', 2, 'HighDiamond', 'pc',          'Division2', 'Night Owls'),
  ('100000000000000003', 3, 'LowDiamond',  'playstation', 'None',      NULL)
) AS v (discord_id, slot, apex_rank, platform, division, prev_team)
JOIN public.players p ON p.discord_id = v.discord_id
WHERE NOT EXISTS (
  SELECT 1 FROM public.league_team_players WHERE team_id = '7c2d9e41-6a0b-4f3e-8d5c-2b9a1e7f4c02'
);

INSERT INTO public.league_team_applications (team_id, form_id, form_updated_at, answers, submitted_by_player_id)
SELECT '7c2d9e41-6a0b-4f3e-8d5c-2b9a1e7f4c02', f.id, f.updated_at,
  '{
    "expectedDivision": "Division2",
    "timeTogether": "About a year",
    "howFormed": "Met in VESA scrims and kept queuing together",
    "goals": ["vesa_league", "practice"],
    "vesaScrimFrequency": "multiple_weekly",
    "subDenied": "request_similar",
    "teamSplit": "captain_rebuilds",
    "knowsRules": "yes",
    "whyLeague": "Structured competition every week",
    "totalWeeks": "10",
    "placementsStart": "The Monday after signups close",
    "regularSeasonStart": "Two weeks after placements",
    "gameStartTime": "9 PM",
    "subDenialReasons": ["all"],
    "draftPlacements": "30 minutes before games",
    "draftRegularSeason": "30 minutes before games",
    "engagementTimer": "placements_only"
  }'::jsonb,
  p.id
FROM public.league_application_forms f
JOIN public.players p ON p.discord_id = '315310843317321732'
WHERE f.id = '6a1f3c2e-8d4b-4f7a-9c1e-2b5d7e9f0a13'
ON CONFLICT (team_id) DO NOTHING;
