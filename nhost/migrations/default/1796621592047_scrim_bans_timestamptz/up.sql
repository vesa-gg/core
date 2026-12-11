-- Ban start and end were `date` columns. Core writes full timestamps, so
-- Postgres kept only the UTC calendar day: /scrim-ban's "through Dec 11"
-- (11:59:59 PM ET) became 2026-12-12, and checks compared each scrim's UTC
-- day, which put the real cutoff at 7 PM ET (8 PM in summer) the next day.
-- Store the exact moments instead.
--
-- Existing rows: a start of D meant midnight ET on D. An end of D was written
-- as 11:59:59 PM ET on D - 1 (the UTC day had already rolled over).
ALTER TABLE public.scrim_bans
  ALTER COLUMN start_date TYPE timestamptz
    USING (start_date::timestamp AT TIME ZONE 'America/New_York'),
  ALTER COLUMN end_date TYPE timestamptz
    USING (((end_date - 1) + time '23:59:59') AT TIME ZONE 'America/New_York');
