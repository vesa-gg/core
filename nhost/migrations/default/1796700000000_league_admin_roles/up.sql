-- No role granted league_admin yet, so nobody could open the website's league
-- admin page. Grant it to League Admin and Head of League Operations (scrim
-- server role IDs; Discord role IDs never change). Grant other roles with
-- AuthService.grantPermission.
INSERT INTO public.role_permissions (discord_role_id, role_name, permission) VALUES
    ('1347379209441509387', 'League Admin',              'league_admin'),
    ('1053705718257168495', 'Head of League Operations', 'league_admin')
ON CONFLICT (discord_role_id, permission) DO NOTHING;
