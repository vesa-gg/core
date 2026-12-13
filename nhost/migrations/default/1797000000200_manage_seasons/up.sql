-- manage_seasons: create league seasons and change their dates
-- (LeagueSeasonService). Head of League holds it, plus the roles that hold
-- every permission (Chief Executive Officer, Head of Tech, Head of
-- Operations), on both servers. Grant other roles with
-- AuthService.grantPermission.
INSERT INTO public.permissions (name, description) VALUES
    ('manage_seasons', 'Create league seasons and change their dates')
ON CONFLICT (name) DO NOTHING;

INSERT INTO public.role_permissions (discord_role_id, role_name, permission) VALUES
    -- Scrim server
    ('1053705718257168495', 'Head of League',          'manage_seasons'),
    ('1203735631419670549', 'Chief Executive Officer', 'manage_seasons'),
    ('1308458516729827401', 'Head of Tech',            'manage_seasons'),
    ('1294816629170896896', 'Head of Operations',      'manage_seasons'),
    -- League server
    ('1292423291436535828', 'Head of League',          'manage_seasons'),
    ('1352276055494496356', 'Chief Executive Officer', 'manage_seasons'),
    ('1352277306722484304', 'Head of Tech',            'manage_seasons'),
    ('1352277513497350205', 'Head of Operations',      'manage_seasons')
ON CONFLICT (discord_role_id, permission) DO NOTHING;
