-- League lobby board: admins sort a season's teams into lobbies by skill,
-- together and live. Every read and write goes through the website's Worker
-- and core's LobbyBoardService, so these tables have no Hasura role
-- permissions. See docs/specs/lobby-board.md and docs/adr/0012.

-- One board per round of a season: a round for each placement day, then the
-- final divisions. Sorted as a draft, then published, which freezes it until
-- Head of League reopens it.
CREATE TABLE public.league_lobby_boards (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    season_id uuid NOT NULL REFERENCES public.league_seasons (id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    -- Counts the rounds as they were started. Their order is their placement
    -- day's, with the final divisions last.
    round integer NOT NULL CHECK (round >= 1),
    kind text NOT NULL CHECK (kind IN ('placement', 'divisions')),
    -- The placement day a placement round is for; the round takes its name.
    -- NO ACTION: a match day with a round can't be removed from the schedule
    -- (core refuses it first), but deleting a whole season still works.
    match_day_id uuid UNIQUE REFERENCES public.league_match_days (id)
        ON UPDATE CASCADE ON DELETE NO ACTION,
    status text DEFAULT 'draft' NOT NULL CHECK (status IN ('draft', 'published')),
    published_at timestamptz,
    published_by_discord_id text,
    published_by_name text,
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    UNIQUE (season_id, round),
    CHECK ((kind = 'placement') = (match_day_id IS NOT NULL))
);
CREATE UNIQUE INDEX league_lobby_boards_one_divisions_round
    ON public.league_lobby_boards (season_id) WHERE kind = 'divisions';

-- A round's lobbies, strongest first by rank. rank is fractional, so adding
-- or moving a lobby writes one row, and placements name the lobby by id, so
-- they don't change when lobbies are reordered.
CREATE TABLE public.league_lobby_board_lobbies (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    board_id uuid NOT NULL REFERENCES public.league_lobby_boards (id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    rank double precision NOT NULL,
    -- Free text, for players to read: "Lobby 2", "Lobby 1.5a", "Division 3".
    name text NOT NULL CHECK (btrim(name) <> ''),
    -- The division the lobby counts as. As in league_teams and the requests:
    -- Division1, Division2, ...
    division text NOT NULL CHECK (division ~ '^Division[1-9][0-9]*$'),
    -- For the placements' foreign key: a team's lobby is on the same board.
    UNIQUE (board_id, id)
);

-- Where a team sits on a board. A team with no row isn't in a lobby. rank
-- orders teams inside a lobby (lowest first) and is fractional: a team dropped
-- between ranks 1 and 2 gets 1.5, so a move writes only the team that moved.
CREATE TABLE public.league_lobby_placements (
    board_id uuid NOT NULL REFERENCES public.league_lobby_boards (id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    team_id uuid NOT NULL REFERENCES public.league_teams (id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    lobby_id uuid NOT NULL,
    rank double precision NOT NULL,
    placed_by_discord_id text NOT NULL,
    placed_by_name text NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    PRIMARY KEY (board_id, team_id),
    -- NO ACTION: a lobby with teams in it can't be removed.
    CONSTRAINT league_lobby_placements_lobby_fkey
        FOREIGN KEY (board_id, lobby_id)
        REFERENCES public.league_lobby_board_lobbies (board_id, id)
        ON UPDATE CASCADE ON DELETE NO ACTION
);
CREATE INDEX league_lobby_placements_board_lobby
    ON public.league_lobby_placements (board_id, lobby_id);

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

-- Every change to a board, for history and undo. Lobbies are kept by id and
-- by the name they had, without a foreign key, so an entry still reads right
-- after a lobby is renamed or removed. A null lobby means "not in a lobby".
CREATE TABLE public.league_lobby_board_log (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    board_id uuid NOT NULL REFERENCES public.league_lobby_boards (id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    action text NOT NULL CHECK (action IN (
        'round', 'move', 'undo', 'seed', 'lobbies', 'publish', 'reopen'
    )),
    team_id uuid REFERENCES public.league_teams (id)
        ON UPDATE CASCADE ON DELETE SET NULL,
    team_name text,
    from_lobby_id uuid,
    from_lobby_name text,
    from_rank double precision,
    to_lobby_id uuid,
    to_lobby_name text,
    to_rank double precision,
    -- Extra facts for board-wide actions, e.g. {"placed": 160, "left": 25}.
    details jsonb,
    -- The log entry an undo reverses. Unique: an entry is undone once.
    undoes_id uuid UNIQUE REFERENCES public.league_lobby_board_log (id)
        ON UPDATE CASCADE ON DELETE SET NULL,
    actor_discord_id text NOT NULL,
    actor_name text NOT NULL,
    created_at timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX league_lobby_board_log_board_created
    ON public.league_lobby_board_log (board_id, created_at DESC);

-- One record per publish: every placed team, its lobby, and the lobby's name
-- and division at that moment. Kept when the round is reopened, and never
-- edited; publishing again adds another. A team's division and whether a
-- pending team has been placed are read from here, not from the board.
CREATE TABLE public.league_lobby_publications (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    board_id uuid NOT NULL REFERENCES public.league_lobby_boards (id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    published_at timestamptz NOT NULL,
    published_by_discord_id text,
    published_by_name text
);
CREATE INDEX league_lobby_publications_board
    ON public.league_lobby_publications (board_id, published_at DESC);

CREATE TABLE public.league_lobby_publication_teams (
    publication_id uuid NOT NULL REFERENCES public.league_lobby_publications (id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    team_id uuid NOT NULL REFERENCES public.league_teams (id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    -- No foreign key: a reopened round can remove the lobby.
    lobby_id uuid NOT NULL,
    lobby_name text NOT NULL,
    division text NOT NULL,
    PRIMARY KEY (publication_id, team_id)
);
CREATE INDEX league_lobby_publication_teams_team
    ON public.league_lobby_publication_teams (team_id);

-- A published round is frozen: its placements and its lobbies. Core checks
-- this too; the trigger makes it hold for any writer, including a move racing
-- a publish. Locking the board's row makes the two take turns, so a record
-- never misses a move that was saved.
CREATE FUNCTION public.league_lobby_board_frozen() RETURNS trigger
    LANGUAGE plpgsql AS $$
DECLARE
    board_status text;
BEGIN
    IF TG_OP = 'UPDATE' AND OLD.board_id <> NEW.board_id THEN
        RAISE EXCEPTION 'A lobby or placement cannot move to another board';
    END IF;
    SELECT status INTO board_status FROM public.league_lobby_boards
        WHERE id = COALESCE(NEW.board_id, OLD.board_id)
        FOR NO KEY UPDATE;
    -- Deleting a board, or a team, takes its placements with it.
    IF TG_OP = 'DELETE' AND board_status IS NULL THEN
        RETURN OLD;
    END IF;
    IF TG_OP = 'DELETE' AND TG_TABLE_NAME = 'league_lobby_placements' THEN
        IF NOT EXISTS (SELECT 1 FROM public.league_teams WHERE id = OLD.team_id) THEN
            RETURN OLD;
        END IF;
    END IF;
    IF board_status = 'published' THEN
        -- Hasura only passes a trigger's message on for an integrity error;
        -- core reads it to say what happened.
        RAISE EXCEPTION 'Lobbies are published: reopen the board to change them'
            USING ERRCODE = 'check_violation';
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER league_lobby_placements_frozen
    BEFORE INSERT OR UPDATE OR DELETE ON public.league_lobby_placements
    FOR EACH ROW EXECUTE FUNCTION public.league_lobby_board_frozen();

CREATE TRIGGER league_lobby_board_lobbies_frozen
    BEFORE INSERT OR UPDATE OR DELETE ON public.league_lobby_board_lobbies
    FOR EACH ROW EXECUTE FUNCTION public.league_lobby_board_frozen();

-- Core saves a change only if the board's updated_at is still the one it
-- read. The database sets it, once the row is locked, so that no two changes
-- share one, whatever the writers' clocks say.
CREATE FUNCTION public.league_lobby_board_touched() RETURNS trigger
    LANGUAGE plpgsql AS $$
BEGIN
    NEW.updated_at = clock_timestamp();
    RETURN NEW;
END;
$$;

CREATE TRIGGER league_lobby_boards_touched
    BEFORE UPDATE ON public.league_lobby_boards
    FOR EACH ROW EXECUTE FUNCTION public.league_lobby_board_touched();

-- Publishing writes the round's record, in the same transaction.
CREATE FUNCTION public.league_lobby_board_record() RETURNS trigger
    LANGUAGE plpgsql AS $$
DECLARE
    publication uuid;
BEGIN
    INSERT INTO public.league_lobby_publications
        (board_id, published_at, published_by_discord_id, published_by_name)
    VALUES (NEW.id, COALESCE(NEW.published_at, now()),
            NEW.published_by_discord_id, NEW.published_by_name)
    RETURNING id INTO publication;
    INSERT INTO public.league_lobby_publication_teams
        (publication_id, team_id, lobby_id, lobby_name, division)
    SELECT publication, p.team_id, l.id, l.name, l.division
    FROM public.league_lobby_placements p
    JOIN public.league_lobby_board_lobbies l ON l.id = p.lobby_id
    WHERE p.board_id = NEW.id;
    RETURN NULL;
END;
$$;

CREATE TRIGGER league_lobby_boards_record
    AFTER UPDATE OF status ON public.league_lobby_boards
    FOR EACH ROW WHEN (NEW.status = 'published' AND OLD.status <> 'published')
    EXECUTE FUNCTION public.league_lobby_board_record();
