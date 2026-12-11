DELETE FROM public.role_permissions
WHERE permission = 'season_admin'
   OR (permission = 'league_admin'
       AND discord_role_id IN ('1347379209441509387', '1053705718257168495'));
DELETE FROM public.permissions WHERE name = 'season_admin';
