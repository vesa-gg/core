-- Permission model (see "VESA Auth & Authorization Proposal").
-- Discord roles decide server-wide staff permissions; this maps role -> permission.
-- We never store who holds which Discord role: the bot reads roles from each
-- interaction and the Worker asks Discord for them at request time.

-- The fixed list of permissions. Tracked by Hasura as an enum table, so adding
-- a permission is a migration, and role_permissions.permission is a GraphQL enum.
CREATE TABLE public.permissions (
    name text PRIMARY KEY,
    description text NOT NULL
);

INSERT INTO public.permissions (name, description) VALUES
    ('scrim_admin',  'Run scrims: manage signups, lobbies and other players'),
    ('lobby_host',   'Host scrim lobbies'),
    ('league_admin', 'Run league seasons, teams and rosters'),
    ('moderator',    'Moderate players: bans and prio');

-- Maps a Discord role, from either the scrim or the league server, to the
-- permissions it grants. Several roles can grant one permission; one role can
-- grant several. Replaces scrim_admin_roles.
CREATE TABLE public.role_permissions (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    discord_role_id text NOT NULL,
    -- Which server the role belongs to. Informational only: Discord role IDs
    -- are unique across servers. Null for rows carried over from
    -- scrim_admin_roles, which never recorded the server.
    guild_id text,
    -- Human-readable label, like scrim_admin_roles.role_name.
    role_name text NOT NULL,
    permission text NOT NULL REFERENCES public.permissions (name)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    created_at timestamptz DEFAULT now() NOT NULL,
    UNIQUE (discord_role_id, permission)
);

-- Carry over today's admins: every role in scrim_admin_roles passes
-- AuthService.memberIsAdmin, so each one grants scrim_admin. scrim_admin_roles
-- stays until nothing reads it (rollout step 7).
INSERT INTO public.role_permissions (discord_role_id, role_name, permission)
SELECT discord_role_id, role_name, 'scrim_admin'
FROM public.scrim_admin_roles
ON CONFLICT (discord_role_id, permission) DO NOTHING;
