DELETE FROM public.role_permissions
WHERE permission = 'league_admin' AND lower(role_name) = 'head of league';
