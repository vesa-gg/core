-- Season setup (LeagueSeasonService.createSeason / updateSeasonDates) copies
-- Drive files and changes which season the bot and website use, so it gets
-- its own permission, narrower than league_admin.
INSERT INTO public.permissions (name, description) VALUES
    ('season_admin', 'Create league seasons and change their dates')
ON CONFLICT (name) DO NOTHING;

-- No role granted league_admin yet. Grant it to the League Admin role and
-- season_admin (plus league_admin) to Head of League Operations. Role IDs are
-- from the scrim server; Discord role IDs never change. Grant other roles
-- with AuthService.grantPermission.
INSERT INTO public.role_permissions (discord_role_id, role_name, permission) VALUES
    ('1347379209441509387', 'League Admin',              'league_admin'),
    ('1053705718257168495', 'Head of League Operations', 'league_admin'),
    ('1053705718257168495', 'Head of League Operations', 'season_admin')
ON CONFLICT (discord_role_id, permission) DO NOTHING;
