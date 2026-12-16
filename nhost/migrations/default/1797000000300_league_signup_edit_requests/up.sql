-- Changes a team asks for after the season's priority window. Until
-- signup_prio_end_date a team's players edit their signup themselves; after
-- it placements start, so an edit is stored here instead and a League admin
-- (manage_signups) approves or denies it. Approving applies `proposed` to the
-- team, its players and its application.
CREATE TABLE public.league_signup_edit_requests (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    team_id uuid NOT NULL REFERENCES public.league_teams (id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    requested_by_player_id uuid NOT NULL REFERENCES public.players (id)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    requested_at timestamptz DEFAULT now() NOT NULL,
    -- The signup as the team wants it: team fields, the three players and
    -- the application answers, already checked when the request was made.
    proposed jsonb NOT NULL,
    -- The team's application updated_at when the request was made. Approving
    -- applies only if it's unchanged, so a request never overwrites a later
    -- change it wasn't made against.
    base_updated_at timestamptz NOT NULL,
    status text DEFAULT 'pending' NOT NULL
        CHECK (status IN ('pending', 'approved', 'denied', 'withdrawn')),
    decided_by_player_id uuid REFERENCES public.players (id)
        ON UPDATE CASCADE ON DELETE SET NULL,
    decided_at timestamptz,
    decision_note text
);

-- One open request per team: a new one replaces (withdraws) the old.
CREATE UNIQUE INDEX league_signup_edit_requests_one_pending_idx
    ON public.league_signup_edit_requests (team_id)
    WHERE status = 'pending';

CREATE INDEX league_signup_edit_requests_team_id_idx
    ON public.league_signup_edit_requests (team_id);
