-- Re-sync role_permissions' scrim_admin rows with scrim_admin_roles.
--
-- 1796005262385_add_role_permissions copied scrim_admin_roles once. Until this
-- release, the bot's /add-admin-role and /remove-admin-role still wrote only
-- to scrim_admin_roles, so any change made with them since then never reached
-- role_permissions. From this core release on, AuthService reads and writes
-- role_permissions only, so make the two match one last time.
--
-- Only scrim_admin rows are touched: that is the only permission
-- scrim_admin_roles ever granted, and nothing else writes role_permissions yet.

-- Roles added to scrim_admin_roles since the first copy.
INSERT INTO public.role_permissions (discord_role_id, role_name, permission)
SELECT DISTINCT ON (discord_role_id) discord_role_id, role_name, 'scrim_admin'
FROM public.scrim_admin_roles
ORDER BY discord_role_id
ON CONFLICT (discord_role_id, permission) DO NOTHING;

-- Roles removed from scrim_admin_roles since the first copy.
DELETE FROM public.role_permissions rp
WHERE rp.permission = 'scrim_admin'
  AND NOT EXISTS (
    SELECT 1 FROM public.scrim_admin_roles sar
    WHERE sar.discord_role_id = rp.discord_role_id
  );
