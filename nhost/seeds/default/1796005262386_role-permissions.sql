-- Local dev only (seeds never deploy). Migrations run before seeds, so the
-- migrations' rows for the real servers' roles are the only mappings; give the
-- seeded "Scrim admin" role every permission so local dev can run any command.
INSERT INTO public.role_permissions (discord_role_id, role_name, permission)
SELECT '1324920593258250271', 'Scrim admin', name
FROM public.permissions
ON CONFLICT (discord_role_id, permission) DO NOTHING;

-- Lets the dev "Scrim admin" use the league admin page.
INSERT INTO public.role_permissions (discord_role_id, role_name, permission)
VALUES ('1324920593258250271', 'Scrim admin', 'league_admin')
ON CONFLICT (discord_role_id, permission) DO NOTHING;
