-- League applications: the questions a team answers when it signs up for a
-- season, why it's a good fit for VESA League. Admins edit the questions on
-- the website, so they live here rather than in code.

-- Reviewers can edit application forms, read every application and record a
-- review. Map it to the head of league's and head of tech's Discord roles.
INSERT INTO public.permissions (name, description) VALUES
    ('league_application_reviewer', 'Edit league application forms and review applications');

-- A set of questions. A season picks one (league_seasons.application_form_id);
-- one form per season is the usual case, but a form can be reused.
-- locked_at is set when the first team submits against the form. A locked form
-- is never edited again, so every application keeps the questions it answered;
-- to change questions, admins copy the form and edit the copy.
CREATE TABLE public.league_application_forms (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    name text NOT NULL,
    created_by_player_id uuid REFERENCES public.players (id)
        ON UPDATE CASCADE ON DELETE SET NULL,
    created_at timestamptz DEFAULT now() NOT NULL,
    -- Bumped by every edit, so an editor working from an older copy is refused.
    updated_at timestamptz DEFAULT now() NOT NULL,
    locked_at timestamptz,
    -- Target of league_team_applications' form version key below.
    UNIQUE (id, updated_at)
);

CREATE TABLE public.league_application_questions (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    form_id uuid NOT NULL REFERENCES public.league_application_forms (id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    position integer NOT NULL,
    -- Stable name for the answer in league_team_applications.answers.
    key text NOT NULL CHECK (key ~ '^[a-z][A-Za-z0-9_]*$'),
    section text NOT NULL CHECK (section IN ('team', 'rules')),
    type text NOT NULL CHECK (type IN ('text', 'choice', 'multi')),
    label text NOT NULL,
    help text,
    required boolean DEFAULT true NOT NULL,
    -- Text questions only.
    max_length integer CHECK (max_length IS NULL OR max_length BETWEEN 1 AND 5000),
    -- Choice and multi questions: [{"value": "...", "label": "..."}].
    options jsonb,
    -- Show only when an earlier question's answer includes one of these values:
    -- {"questionKey": "...", "anyOf": ["..."]}.
    show_if jsonb,
    UNIQUE (form_id, key),
    UNIQUE (form_id, position)
);

ALTER TABLE public.league_seasons
    ADD COLUMN application_form_id uuid REFERENCES public.league_application_forms (id)
        ON UPDATE CASCADE ON DELETE SET NULL;

-- One application per team per season (league_teams rows are per season).
-- Any of the team's three players can edit it until the season's
-- signup_end_date, while review_status is pending. review_status is separate
-- from league_teams.status, which tracks the signup itself (pending, dropped).
CREATE TABLE public.league_team_applications (
    team_id uuid PRIMARY KEY REFERENCES public.league_teams (id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    form_id uuid NOT NULL REFERENCES public.league_application_forms (id)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    -- The form's updated_at when the answers were checked against it. If the
    -- form was edited in between, this key fails and the signup rolls back,
    -- so answers are never stored against questions they weren't checked on.
    form_updated_at timestamptz NOT NULL,
    -- Answers keyed by league_application_questions.key: text and single
    -- choice are strings, multi choice is an array of option values.
    answers jsonb NOT NULL,
    submitted_by_player_id uuid NOT NULL REFERENCES public.players (id)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    submitted_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    review_status text DEFAULT 'pending' NOT NULL
        CHECK (review_status IN ('pending', 'accepted', 'waitlisted', 'rejected')),
    -- Reviewers' overall score for the application. Admin-only, like the notes.
    vesa_affinity_score numeric,
    review_notes text,
    reviewed_by_player_id uuid REFERENCES public.players (id)
        ON UPDATE CASCADE ON DELETE SET NULL,
    reviewed_at timestamptz,
    CONSTRAINT league_team_applications_form_version_fkey
        FOREIGN KEY (form_id, form_updated_at)
        REFERENCES public.league_application_forms (id, updated_at)
        ON UPDATE NO ACTION ON DELETE RESTRICT
);

CREATE INDEX league_team_applications_form_id_idx
    ON public.league_team_applications (form_id);

-- New per-player signup field: the team the player was on last VESA season.
ALTER TABLE public.league_team_players ADD COLUMN prev_season_team_name text;

-- ELO at signup is copied from players.elo, which is numeric (ELO can have
-- decimals); as integer, a decimal ELO failed the whole signup.
ALTER TABLE public.league_team_players ALTER COLUMN elo TYPE numeric;

-- Reviewers: every Discord role that runs the league. Gives
-- league_application_reviewer to each role holding league_admin (League
-- Admin, Head of League, and CEO, Head of Tech and Head of Operations), in
-- both servers. Keep this migration after 1797000000000_permission_groups,
-- which replaces every role_permissions row.
INSERT INTO public.role_permissions (discord_role_id, role_name, permission)
SELECT discord_role_id, role_name, 'league_application_reviewer'
FROM public.role_permissions
WHERE permission = 'league_admin'
ON CONFLICT (discord_role_id, permission) DO NOTHING;
