-- Signup change requests and signup change history.
-- See docs/features/signup-change-requests.md and docs/adr/0001-0003.

-- Changes a team asks for after the season's priority window. Until
-- signup_prio_end_date a team's players edit their signup themselves; after
-- it placements start, so an edit is stored here instead and a League admin
-- (manage_signups_league) approves or denies it. Approving applies `proposed` to the
-- team, its players and its application.
CREATE TABLE public.league_signup_edit_requests (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    team_id uuid NOT NULL REFERENCES public.league_teams (id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    requested_by_player_id uuid NOT NULL REFERENCES public.players (id)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    requested_at timestamptz DEFAULT now() NOT NULL,
    -- The signup as it was when the request was made (team fields, the three
    -- players and the application answers): the "before" admins compare to.
    previous jsonb NOT NULL,
    -- The signup as the team wants it, already checked when the request was
    -- made.
    proposed jsonb NOT NULL,
    -- The team's application updated_at when the request was made. Approving
    -- applies only if it's unchanged, so a request never overwrites a later
    -- change it wasn't made against.
    base_updated_at timestamptz NOT NULL,
    -- replaced: the team edited the request, so a newer one took its place.
    status text DEFAULT 'pending' NOT NULL
        CHECK (status IN ('pending', 'approved', 'denied', 'withdrawn', 'replaced')),
    decided_by_player_id uuid REFERENCES public.players (id)
        ON UPDATE CASCADE ON DELETE SET NULL,
    decided_at timestamptz,
    decision_note text
);

-- One open request per team: a new one replaces the old.
CREATE UNIQUE INDEX league_signup_edit_requests_one_pending_idx
    ON public.league_signup_edit_requests (team_id)
    WHERE status = 'pending';

CREATE INDEX league_signup_edit_requests_team_id_idx
    ON public.league_signup_edit_requests (team_id);

-- Every change to a team's signup after it was submitted: a team's own edit
-- (before the priority deadline, or answers only) or an admin-approved
-- request. Rows are only ever added. Reviewers use it to see what changed
-- since they last reviewed an application, and what its status was.
CREATE TABLE public.league_team_signup_history (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    team_id uuid NOT NULL REFERENCES public.league_teams (id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    changed_at timestamptz DEFAULT now() NOT NULL,
    -- The team's player who made the change, or who asked for it.
    changed_by_player_id uuid NOT NULL REFERENCES public.players (id)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    source text NOT NULL CHECK (source IN ('team_edit', 'approved_request')),
    -- NO ACTION, not RESTRICT: deleting a team cascades to both tables, and
    -- the check waits for the end of the statement.
    request_id uuid REFERENCES public.league_signup_edit_requests (id)
        ON UPDATE CASCADE ON DELETE NO ACTION,
    approved_by_player_id uuid REFERENCES public.players (id)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    -- The signup before and after, keyed like the requests' snapshots. An
    -- answers-only edit stores just the answers.
    before jsonb NOT NULL,
    after jsonb NOT NULL,
    -- Which fields changed: teamName, player2, answers.goals, ...
    changed_fields jsonb NOT NULL,
    -- The application's review status just before, and just after, the change.
    review_status_before text NOT NULL,
    review_status_after text NOT NULL,
    -- The application's updated_at the change produced.
    application_updated_at timestamptz NOT NULL,
    -- An approved request names its request and the admin who approved it.
    CHECK ((source = 'approved_request') = (request_id IS NOT NULL AND approved_by_player_id IS NOT NULL))
);

CREATE INDEX league_team_signup_history_team_id_idx
    ON public.league_team_signup_history (team_id, changed_at);
