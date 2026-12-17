-- manage_signups_league: approve or deny teams' league signup change requests
-- (LeagueService, docs/features/signup-change-requests.md). The league side's
-- counterpart to manage_signups, which is scrim work (scrim signups, scrim
-- rosters, MMR) and held by scrim staff and mods.
--
-- Given to every role holding league_admin (League Admin, Head of League, and
-- CEO, Head of Tech and Head of Operations), on both servers. Grant other
-- roles with AuthService.grantPermission.
INSERT INTO public.permissions (name, description) VALUES
    ('manage_signups_league', 'Approve or deny teams'' league signup change requests')
ON CONFLICT (name) DO NOTHING;

INSERT INTO public.role_permissions (discord_role_id, role_name, permission)
SELECT discord_role_id, role_name, 'manage_signups_league'
FROM public.role_permissions
WHERE permission = 'league_admin'
ON CONFLICT (discord_role_id, permission) DO NOTHING;
