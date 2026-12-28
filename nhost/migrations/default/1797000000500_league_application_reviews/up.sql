-- Reviewing league applications together: the "revisit after placements" flag,
-- reviewers' comments, and a log of every review.
-- See docs/specs/application-review.md. The website's Worker reads and writes
-- these with the admin secret, so none of them has Hasura role permissions.

-- For a pending team held to see how it plays. Only a pending application can
-- have it: the trigger below clears it when the status becomes anything else.
ALTER TABLE public.league_team_applications
    ADD COLUMN revisit_after_placements boolean DEFAULT false NOT NULL,
    -- Who last set or cleared the flag, for the log entry.
    ADD COLUMN revisit_changed_by_player_id uuid REFERENCES public.players (id)
        ON UPDATE CASCADE ON DELETE SET NULL;

-- Reviewers' discussion of one application. Teams never see it. Deleting a
-- comment wipes its text and keeps the row, so the thread can say one was here.
CREATE TABLE public.league_application_comments (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    team_id uuid NOT NULL REFERENCES public.league_team_applications (team_id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    author_player_id uuid NOT NULL REFERENCES public.players (id)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    body text CHECK (char_length(btrim(body)) BETWEEN 1 AND 2000),
    created_at timestamptz DEFAULT now() NOT NULL,
    deleted_at timestamptz,
    CONSTRAINT league_application_comments_deleted_check
        CHECK ((body IS NULL) = (deleted_at IS NOT NULL))
);

CREATE INDEX league_application_comments_team_id_idx
    ON public.league_application_comments (team_id, created_at);

-- Every saved review, and every time the placements flag was set or cleared
-- on its own. Rows are only ever added. The team's own changes aren't here:
-- they're in league_team_signup_history.
CREATE TABLE public.league_application_review_log (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    team_id uuid NOT NULL REFERENCES public.league_team_applications (team_id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    action text NOT NULL CHECK (action IN ('review', 'flag')),
    -- Null only for a review whose reviewer wasn't recorded.
    reviewer_player_id uuid REFERENCES public.players (id)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    created_at timestamptz DEFAULT now() NOT NULL,
    -- Reviews only. The "before" columns are also null on the entries
    -- backfilled below: earlier reviews weren't kept.
    status_before text,
    status_after text,
    score_before numeric,
    score_after numeric,
    notes_before text,
    notes_after text,
    revisit_before boolean,
    revisit_after boolean NOT NULL,
    CONSTRAINT league_application_review_log_fields_check CHECK (
        CASE action
            WHEN 'review' THEN status_after IS NOT NULL
            ELSE status_after IS NULL AND reviewer_player_id IS NOT NULL
                AND revisit_before IS DISTINCT FROM revisit_after
        END
    )
);

CREATE INDEX league_application_review_log_team_id_idx
    ON public.league_application_review_log (team_id, created_at);

CREATE FUNCTION public.clear_league_application_revisit_flag() RETURNS trigger
    LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.review_status <> 'pending' THEN
        NEW.revisit_after_placements := false;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER league_team_applications_clear_revisit_flag
    BEFORE INSERT OR UPDATE ON public.league_team_applications
    FOR EACH ROW EXECUTE FUNCTION public.clear_league_application_revisit_flag();

-- A review is a save that moves reviewed_at. A team's own edit can change
-- review_status (back to pending) without being a review, so status alone
-- isn't logged. SQL run by hand must set reviewed_at and
-- reviewed_by_player_id to be logged.
CREATE FUNCTION public.log_league_application_review() RETURNS trigger
    LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO public.league_application_review_log (
        team_id, action, reviewer_player_id,
        status_before, status_after, score_before, score_after,
        notes_before, notes_after, revisit_before, revisit_after
    ) VALUES (
        NEW.team_id, 'review', NEW.reviewed_by_player_id,
        OLD.review_status, NEW.review_status,
        OLD.vesa_affinity_score, NEW.vesa_affinity_score,
        OLD.review_notes, NEW.review_notes,
        OLD.revisit_after_placements, NEW.revisit_after_placements
    );
    RETURN NEW;
END;
$$;

CREATE TRIGGER league_team_applications_log_review
    AFTER UPDATE ON public.league_team_applications
    FOR EACH ROW
    WHEN (NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at)
    EXECUTE FUNCTION public.log_league_application_review();

-- The flag set or cleared on its own. A review that changes it is logged
-- above, as one entry. SQL run by hand must set revisit_changed_by_player_id too.
CREATE FUNCTION public.log_league_application_revisit_flag() RETURNS trigger
    LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO public.league_application_review_log (
        team_id, action, reviewer_player_id, revisit_before, revisit_after
    ) VALUES (
        NEW.team_id, 'flag', NEW.revisit_changed_by_player_id,
        OLD.revisit_after_placements, NEW.revisit_after_placements
    );
    RETURN NEW;
END;
$$;

CREATE TRIGGER league_team_applications_log_revisit_flag
    AFTER UPDATE ON public.league_team_applications
    FOR EACH ROW
    WHEN (
        NEW.revisit_after_placements IS DISTINCT FROM OLD.revisit_after_placements
        AND NEW.reviewed_at IS NOT DISTINCT FROM OLD.reviewed_at
        AND NEW.review_status = 'pending'
    )
    EXECUTE FUNCTION public.log_league_application_revisit_flag();

-- The latest review of applications that already have one. If the team has
-- changed its signup since, the status the review set is the one its first
-- later change started from.
INSERT INTO public.league_application_review_log (
    team_id, action, reviewer_player_id, created_at,
    status_after, score_after, notes_after, revisit_after
)
SELECT
    a.team_id,
    'review',
    a.reviewed_by_player_id,
    a.reviewed_at,
    coalesce(
        (
            SELECT h.review_status_before
            FROM public.league_team_signup_history h
            WHERE h.team_id = a.team_id AND h.changed_at > a.reviewed_at
            ORDER BY h.changed_at, h.id
            LIMIT 1
        ),
        a.review_status
    ),
    a.vesa_affinity_score,
    a.review_notes,
    false
FROM public.league_team_applications a
WHERE a.reviewed_at IS NOT NULL;
