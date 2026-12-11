-- scrim_signups.date_time was `timestamp without time zone`. Core writes UTC
-- ISO strings, so Postgres kept the UTC clock time and dropped the zone, and
-- readers had to assume UTC: new Date() in Node reads it as the host's local
-- time. Store it with its zone. The function's return type (the dummy table)
-- changes with it.
ALTER TABLE public.scrim_signups
  ALTER COLUMN date_time TYPE timestamptz USING (date_time AT TIME ZONE 'UTC');

ALTER TABLE public.dummy_scrim_signups_with_players
  ALTER COLUMN date_time TYPE timestamptz USING (date_time AT TIME ZONE 'UTC');
