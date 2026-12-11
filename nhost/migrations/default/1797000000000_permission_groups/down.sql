-- Removes the new permissions and every mapping to them. Rows granting
-- scrim_admin or league_admin stay; the mappings deleted by up.sql are not
-- restored.
DELETE FROM public.role_permissions
WHERE permission IN ('scrim_staff', 'manage_signups', 'manage_player_links', 'manage_permissions');

DELETE FROM public.permissions
WHERE name IN ('scrim_staff', 'manage_signups', 'manage_player_links', 'manage_permissions');

UPDATE public.permissions
SET description = 'Run scrims: manage signups, lobbies and other players'
WHERE name = 'scrim_admin';
