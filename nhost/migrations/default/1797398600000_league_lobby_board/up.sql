-- League lobby sorting board: admins sort a season's teams into lobbies by
-- skill, lobby 1 the strongest. Several admins sort together on the website;
-- every change goes through the Worker and core (LobbyBoardService), and the
-- board streams to their browsers as a Hasura subscription (read-only, see
-- league_lobby_board_viewers).

-- One board per round of a season: placement days 1, 2, ..., then the final
-- divisions. Each round starts as a copy of the one before. Sorted as a draft,
-- then published, which freezes it until Head of League reopens it.
-- lobby_count is set by Head of League, not computed: they keep a healthy
-- waitlist by choosing fewer lobbies than the teams could fill.
CREATE TABLE public.league_lobby_boards (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    season_id uuid NOT NULL REFERENCES public.league_seasons (id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    round integer NOT NULL CHECK (round >= 1),
    kind text DEFAULT 'placement' NOT NULL CHECK (kind IN ('placement', 'divisions')),
    -- "Placement day 2", "Final divisions".
    label text NOT NULL,
    lobby_count integer DEFAULT 1 NOT NULL CHECK (lobby_count BETWEEN 1 AND 50),
    status text DEFAULT 'draft' NOT NULL CHECK (status IN ('draft', 'published')),
    published_at timestamptz,
    published_by_discord_id text,
    published_by_name text,
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    UNIQUE (season_id, round)
);

-- Where a team sits on a board. A team with no row is unsorted (or, if its
-- application is waitlisted, on the waitlist). rank orders teams inside a
-- lobby (lowest first) and is fractional: a team dropped between ranks 1 and
-- 2 gets 1.5, so a move rewrites only the team that moved.
CREATE TABLE public.league_lobby_placements (
    board_id uuid NOT NULL REFERENCES public.league_lobby_boards (id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    team_id uuid NOT NULL REFERENCES public.league_teams (id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    lobby integer NOT NULL CHECK (lobby >= 1),
    rank double precision NOT NULL,
    placed_by_discord_id text NOT NULL,
    placed_by_name text NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    PRIMARY KEY (board_id, team_id)
);
CREATE INDEX league_lobby_placements_board_lobby
    ON public.league_lobby_placements (board_id, lobby, rank);

-- Who is holding a team while dragging it. Short-lived (expires_at): a claim
-- left behind by a closed tab lapses on its own. A move by anyone else is
-- refused while the claim is live.
CREATE TABLE public.league_lobby_claims (
    board_id uuid NOT NULL REFERENCES public.league_lobby_boards (id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    team_id uuid NOT NULL REFERENCES public.league_teams (id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    claimed_by_discord_id text NOT NULL,
    claimed_by_name text NOT NULL,
    expires_at timestamptz NOT NULL,
    PRIMARY KEY (board_id, team_id)
);

-- Every change to a board, for history and undo. from_/to_ are null for
-- "unsorted"; board-wide actions (seed, publish) have no team. waitlist and
-- accept record a team's application moving between accepted and waitlisted.
CREATE TABLE public.league_lobby_board_log (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    board_id uuid NOT NULL REFERENCES public.league_lobby_boards (id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    action text NOT NULL CHECK (action IN (
        'round', 'move', 'undo', 'seed', 'lobbies', 'publish', 'reopen', 'waitlist', 'accept'
    )),
    team_id uuid REFERENCES public.league_teams (id)
        ON UPDATE CASCADE ON DELETE SET NULL,
    team_name text,
    from_lobby integer,
    from_rank double precision,
    to_lobby integer,
    to_rank double precision,
    -- Extra facts for board-wide actions, e.g. {"placed": 160, "left": 25}.
    details jsonb,
    -- The log entry an undo reverses.
    undoes_id uuid REFERENCES public.league_lobby_board_log (id)
        ON UPDATE CASCADE ON DELETE SET NULL,
    actor_discord_id text NOT NULL,
    actor_name text NOT NULL,
    created_at timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX league_lobby_board_log_board_created
    ON public.league_lobby_board_log (board_id, created_at DESC);

-- Nhost users the Worker has let read boards, until expires_at. Hasura's
-- `user` role can select the board tables only while the caller has a live
-- row here: the Worker checks league_admin (from Discord roles, which Hasura
-- can't see) and grants a few hours of read access when the board loads.
CREATE TABLE public.league_lobby_board_viewers (
    user_id uuid PRIMARY KEY REFERENCES auth.users (id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);

-- A published board is frozen. Core checks this too; the trigger makes it
-- hold for any writer, including a move racing a publish.
CREATE FUNCTION public.league_lobby_placements_frozen() RETURNS trigger
    LANGUAGE plpgsql AS $$
DECLARE
    board uuid := COALESCE(NEW.board_id, OLD.board_id);
BEGIN
    -- A team, board or season being deleted takes its placements with it.
    IF TG_OP = 'DELETE' AND (
        NOT EXISTS (SELECT 1 FROM public.league_teams WHERE id = OLD.team_id)
        OR NOT EXISTS (SELECT 1 FROM public.league_lobby_boards WHERE id = OLD.board_id)
    ) THEN
        RETURN OLD;
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.board_id <> NEW.board_id THEN
        RAISE EXCEPTION 'A placement cannot move to another board';
    END IF;
    IF EXISTS (
        SELECT 1 FROM public.league_lobby_boards
        WHERE id = board AND status = 'published'
    ) THEN
        RAISE EXCEPTION 'Lobbies are published: reopen the board to change them';
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER league_lobby_placements_frozen
    BEFORE INSERT OR UPDATE OR DELETE ON public.league_lobby_placements
    FOR EACH ROW EXECUTE FUNCTION public.league_lobby_placements_frozen();
