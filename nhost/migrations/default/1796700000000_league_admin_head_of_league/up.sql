-- Head of League runs league seasons: grant league_admin to the role(s) that
-- carry that name, alongside the scrim_admin they already hold (carried over
-- from scrim_admin_roles). Matched by the stored role name because role IDs
-- differ between environments; a database without the role is unchanged.
-- Grant more roles later with AuthService.grantPermission.
INSERT INTO public.role_permissions (discord_role_id, guild_id, role_name, permission)
SELECT discord_role_id, guild_id, role_name, 'league_admin'
FROM public.role_permissions
WHERE permission = 'scrim_admin' AND lower(role_name) = 'head of league'
ON CONFLICT (discord_role_id, permission) DO NOTHING;
