-- Permission groups (see auth-design.md, "Permission groups").
-- Adds the permissions each staff command now checks, and sets role_permissions
-- to the confirmed "Discord roles by group" table for both servers.

INSERT INTO public.permissions (name, description) VALUES
    ('scrim_staff',         'Compute and close scrims; sign up teams with missing Overstat links'),
    ('manage_signups',      'See signups and MMR, and change other teams'' signups'),
    ('manage_player_links', 'Look up and set Overstat links for other players'),
    ('manage_permissions',  'Grant and revoke permissions on Discord roles')
ON CONFLICT (name) DO NOTHING;

UPDATE public.permissions
SET description = 'Create scrims, and ban or prio players'
WHERE name = 'scrim_admin';

-- Start from the table: drop every existing mapping (The Void Admin and the
-- scrim_admin_roles carry-over go away) and insert the confirmed rows.
DELETE FROM public.role_permissions;

WITH roles (role_name, discord_role_id, groups) AS (
    VALUES
    -- Scrim server
    ('Chief Executive Officer', '1203735631419670549', ARRAY['scrim_admin','scrim_staff','mods','league_admin','dept_heads','all_staff']),
    ('Head of League',          '1053705718257168495', ARRAY['league_admin','dept_heads','all_staff']),
    ('Head Of Scrims',          '1224925787560476742', ARRAY['scrim_admin','scrim_staff','dept_heads','all_staff']),
    ('Head of Moderation',      '1294819237885640794', ARRAY['mods','dept_heads','all_staff']),
    ('Head of Tech',            '1308458516729827401', ARRAY['scrim_admin','scrim_staff','mods','league_admin','dept_heads','all_staff']),
    ('League Admin',            '1347379209441509387', ARRAY['league_admin','all_staff']),
    ('Lobby Host',              '1206340259822960740', ARRAY['scrim_staff','all_staff']),
    ('Scrim Admin',             '1060737998423072778', ARRAY['scrim_admin','scrim_staff','all_staff']),
    ('Deputy Moderator',        '1393339580647997481', ARRAY['mods','dept_heads','all_staff']),
    ('Moderator',               '1248707187652431872', ARRAY['mods','all_staff']),
    ('Head of Operations',      '1294816629170896896', ARRAY['scrim_admin','scrim_staff','mods','league_admin','dept_heads','all_staff']),
    -- League server
    ('Chief Executive Officer', '1352276055494496356', ARRAY['scrim_admin','scrim_staff','mods','league_admin','dept_heads','all_staff']),
    ('Head of League',          '1292423291436535828', ARRAY['league_admin','dept_heads','all_staff']),
    ('Head Of Scrims',          '1292423334100865035', ARRAY['scrim_admin','scrim_staff','dept_heads','all_staff']),
    ('Head of Moderation',      '1352469615179202621', ARRAY['mods','dept_heads','all_staff']),
    ('Head of Tech',            '1352277306722484304', ARRAY['scrim_admin','scrim_staff','mods','league_admin','dept_heads','all_staff']),
    ('League Admin',            '1292423438484377660', ARRAY['league_admin','all_staff']),
    ('Lobby Host',              '1292423525310664785', ARRAY['scrim_staff','all_staff']),
    ('Deputy Moderator',        '1393341242707939388', ARRAY['mods','dept_heads','all_staff']),
    ('Moderator',               '1292423493400530955', ARRAY['mods','all_staff']),
    ('Head of Operations',      '1352277513497350205', ARRAY['scrim_admin','scrim_staff','mods','league_admin','dept_heads','all_staff'])
),
group_permissions ("group", permission) AS (
    VALUES
    ('scrim_admin',  'scrim_admin'),
    ('scrim_staff',  'scrim_staff'),
    ('scrim_staff',  'manage_signups'),
    ('mods',         'manage_signups'),
    ('all_staff',    'manage_player_links'),
    ('league_admin', 'league_admin'),
    ('dept_heads',   'manage_permissions')
)
INSERT INTO public.role_permissions (discord_role_id, role_name, permission)
SELECT DISTINCT r.discord_role_id, r.role_name, gp.permission
FROM roles r
JOIN group_permissions gp ON gp."group" = ANY (r.groups)
ON CONFLICT (discord_role_id, permission) DO NOTHING;
