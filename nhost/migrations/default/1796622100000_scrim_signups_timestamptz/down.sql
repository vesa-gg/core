ALTER TABLE public.dummy_scrim_signups_with_players
  ALTER COLUMN date_time TYPE timestamp without time zone
    USING (date_time AT TIME ZONE 'UTC');

ALTER TABLE public.scrim_signups
  ALTER COLUMN date_time TYPE timestamp without time zone
    USING (date_time AT TIME ZONE 'UTC');
