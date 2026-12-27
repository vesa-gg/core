-- Season schedule and settings: an end date, a schedule of match days, and
-- the limits that change between seasons.
-- See docs/specs/season-schedule-and-settings.md and docs/adr/0007.

ALTER TABLE public.league_seasons
    -- Required, but only after the backfill below.
    ADD COLUMN end_date timestamptz,
    -- Roster changes a team gets in a season.
    ADD COLUMN roster_change_limit integer DEFAULT 2 NOT NULL
        CHECK (roster_change_limit >= 0),
    -- Time of day, Eastern: requests sent after it on match day are late.
    ADD COLUMN review_cutoff time DEFAULT '19:00' NOT NULL;

-- One row per match day. Each type is numbered from 1. Placement days come
-- first, then regular weeks, then Match Point days (core checks the order).
CREATE TABLE public.league_match_days (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    season_id uuid NOT NULL REFERENCES public.league_seasons (id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    type text NOT NULL CHECK (type IN ('placement', 'regular', 'match_point')),
    number integer NOT NULL CHECK (number >= 1),
    -- Checked at commit, so removing a day can renumber the ones after it.
    CONSTRAINT league_match_days_season_type_number_key
        UNIQUE (season_id, type, number) DEFERRABLE INITIALLY DEFERRED
);

-- When each division's games start on a match day.
CREATE TABLE public.league_match_day_starts (
    match_day_id uuid NOT NULL REFERENCES public.league_match_days (id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    -- As in league_teams and the requests: Division1, Division2, ...
    division text NOT NULL CHECK (division ~ '^Division[1-9][0-9]*$'),
    starts_at timestamptz NOT NULL,
    PRIMARY KEY (match_day_id, division)
);

-- Backfill. Nothing in Nhost says when games start, so the match days of the
-- existing seasons are written here: Season 14's from its match data, Seasons
-- 15 and 16 from their published schedules. All games start at 8 PM Eastern.
-- `day` is the Monday of a regular week or of Match Point.
CREATE TEMPORARY TABLE backfill_days ON COMMIT DROP AS
SELECT s.id AS season_id, d.type, d.number, d.day
FROM (VALUES
    ('Season 14', 'placement',   1, date '2026-04-27'),
    ('Season 14', 'placement',   2, date '2026-04-29'),
    ('Season 14', 'placement',   3, date '2026-05-04'),
    ('Season 14', 'placement',   4, date '2026-05-06'),
    ('Season 14', 'regular',     1, date '2026-05-11'),
    ('Season 14', 'regular',     2, date '2026-05-18'),
    ('Season 14', 'regular',     3, date '2026-06-01'),
    ('Season 14', 'regular',     4, date '2026-06-08'),
    ('Season 14', 'regular',     5, date '2026-06-15'),
    ('Season 14', 'regular',     6, date '2026-06-22'),
    ('Season 14', 'match_point', 1, date '2026-06-29'),
    ('Season 15', 'placement',   1, date '2026-08-10'),
    ('Season 15', 'placement',   2, date '2026-08-12'),
    ('Season 15', 'placement',   3, date '2026-08-17'),
    ('Season 15', 'placement',   4, date '2026-08-19'),
    ('Season 15', 'regular',     1, date '2026-08-24'),
    ('Season 15', 'regular',     2, date '2026-08-31'),
    ('Season 15', 'regular',     3, date '2026-09-14'),
    ('Season 15', 'regular',     4, date '2026-09-21'),
    ('Season 15', 'regular',     5, date '2026-09-28'),
    ('Season 15', 'regular',     6, date '2026-10-05'),
    ('Season 15', 'match_point', 1, date '2026-10-12'),
    ('Season 16', 'placement',   1, date '2027-01-04'),
    ('Season 16', 'placement',   2, date '2027-01-06'),
    ('Season 16', 'placement',   3, date '2027-01-11'),
    ('Season 16', 'placement',   4, date '2027-01-13'),
    ('Season 16', 'regular',     1, date '2027-01-18'),
    ('Season 16', 'regular',     2, date '2027-01-25'),
    ('Season 16', 'regular',     3, date '2027-02-01'),
    ('Season 16', 'regular',     4, date '2027-02-15'),
    ('Season 16', 'regular',     5, date '2027-02-22'),
    ('Season 16', 'regular',     6, date '2027-03-01'),
    ('Season 16', 'match_point', 1, date '2027-03-08')
) AS d (season_name, type, number, day)
JOIN public.league_seasons s ON s.name = d.season_name
UNION ALL
-- The two seasons from the local seeds, for databases seeded before this
-- migration: the usual schedule, counted from the season's start. Production
-- has neither.
SELECT s.id, d.type, d.number,
    (s.start_date AT TIME ZONE 'America/New_York')::date + d.days
FROM (VALUES
    ('placement', 1, 0), ('placement', 2, 2), ('placement', 3, 7), ('placement', 4, 9),
    ('regular', 1, 14), ('regular', 2, 21), ('regular', 3, 28),
    ('regular', 4, 35), ('regular', 5, 42), ('regular', 6, 49),
    ('match_point', 1, 56)
) AS d (type, number, days)
JOIN public.league_seasons s ON s.id IN (
    '28662209-500c-4211-8f38-cf9d3d5af0de',
    '5e1c0a7d-3b2f-4c8e-9a6d-1f4b7c2e9d01'
);

-- A season missing above would be left without a schedule, and couldn't be
-- edited afterwards. Stop instead: nothing is applied.
DO $$
DECLARE
    missing text;
BEGIN
    SELECT string_agg(name, ', ') INTO missing
    FROM public.league_seasons
    WHERE id NOT IN (SELECT season_id FROM backfill_days);
    IF missing IS NOT NULL THEN
        RAISE EXCEPTION 'No match days to backfill for season(s): %. Add them to this migration.', missing;
    END IF;
END $$;

INSERT INTO public.league_match_days (season_id, type, number)
SELECT season_id, type, number FROM backfill_days;

-- On placement days every division plays; otherwise Divisions 3, 5 and 8 play
-- on Monday, 2, 4 and 7 on Wednesday, and 1 and 6 on Thursday.
INSERT INTO public.league_match_day_starts (match_day_id, division, starts_at)
SELECT m.id, v.division,
    (b.day + CASE WHEN b.type = 'placement' THEN 0 ELSE v.days END + time '20:00')
        AT TIME ZONE 'America/New_York'
FROM backfill_days b
JOIN public.league_match_days m USING (season_id, type, number)
CROSS JOIN (VALUES
    ('Division1', 3), ('Division2', 2), ('Division3', 0), ('Division4', 2),
    ('Division5', 0), ('Division6', 3), ('Division7', 2), ('Division8', 0)
) AS v (division, days);

-- Season setup refuses a start that isn't on the first match day (in Eastern
-- time), or is later than that day's first games.
UPDATE public.league_seasons s
SET start_date = date_trunc('day', f.first_games AT TIME ZONE 'America/New_York')
    AT TIME ZONE 'America/New_York'
FROM (
    SELECT m.season_id, min(st.starts_at) AS first_games
    FROM public.league_match_days m
    JOIN public.league_match_day_starts st ON st.match_day_id = m.id
    GROUP BY m.season_id
) f
WHERE f.season_id = s.id
  AND (
    s.start_date > f.first_games
    OR (s.start_date AT TIME ZONE 'America/New_York')::date
        <> (f.first_games AT TIME ZONE 'America/New_York')::date
  );

UPDATE public.league_seasons s
SET end_date = greatest(l.last_games + interval '12 hours', s.signup_end_date)
FROM (
    SELECT m.season_id, max(st.starts_at) AS last_games
    FROM public.league_match_days m
    JOIN public.league_match_day_starts st ON st.match_day_id = m.id
    GROUP BY m.season_id
) l
WHERE l.season_id = s.id;

-- The checks above are deferred to commit; run them now, since a table with
-- pending ones can't be altered.
SET CONSTRAINTS ALL IMMEDIATE;

ALTER TABLE public.league_seasons
    ALTER COLUMN end_date SET NOT NULL,
    ADD CONSTRAINT league_seasons_end_date_check CHECK (end_date >= signup_end_date);
