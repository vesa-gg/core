DELETE FROM public.role_permissions
WHERE permission = 'league_admin'
  AND discord_role_id IN ('1347379209441509387', '1053705718257168495');
