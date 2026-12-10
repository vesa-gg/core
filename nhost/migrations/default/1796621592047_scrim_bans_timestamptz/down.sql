ALTER TABLE public.scrim_bans
  ALTER COLUMN start_date TYPE date
    USING ((start_date AT TIME ZONE 'America/New_York')::date),
  ALTER COLUMN end_date TYPE date
    USING ((end_date AT TIME ZONE 'America/New_York')::date + 1);
