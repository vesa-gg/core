-- Local dev only (seeds never deploy). Migrations run before seeds, so the
-- migration's copy from scrim_admin_roles finds nothing locally; map the seeded
-- "Scrim admin" role here instead.
INSERT INTO public.role_permissions (discord_role_id, role_name, permission)
VALUES ('1324920593258250271', 'Scrim admin', 'scrim_admin')
ON CONFLICT (discord_role_id, permission) DO NOTHING;

-- Lets the dev "Scrim admin" use the league admin page, including season setup.
INSERT INTO public.role_permissions (discord_role_id, role_name, permission) VALUES
    ('1324920593258250271', 'Scrim admin', 'league_admin'),
    ('1324920593258250271', 'Scrim admin', 'season_admin')
ON CONFLICT (discord_role_id, permission) DO NOTHING;
