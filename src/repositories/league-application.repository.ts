import { DB, historyStatements } from "../db/db";
import { SignupHistoryEntry } from "../models/league-signup-history";
import { SignupHistoryWrite } from "./league-data.repository";
import { signupHistoryInsert, toSignupHistoryEntry } from "./signup-history";
import { GqlInput, gqlLiteral } from "../db/graphql-literal";
import {
  ApplicationPlayer,
  ApplicationQuestion,
  ApplicationQuestionInput,
  ApplicationReviewStatus,
  LeagueApplicationAnswers,
  LeagueApplicationComment,
  LeagueApplicationForm,
  LeagueApplicationReview,
  LeagueApplicationReviewView,
  LeagueApplicationSeason,
  LoadedApplicationVersion,
  LoggedReview,
  ReviewBoardRow,
  ReviewLogEntry,
} from "../models/league-application";
import {
  averagePreviousDivision,
  countReturningPlayers,
  VesaDivision,
} from "../models/league-models";
import { LeagueTeamRoster } from "../models/league-teams";
import { SignupEditRequest } from "./league-data.repository";
import {
  COMMENT_FIELDS,
  CommentRow,
  reviewBoardQuery,
  REVIEWER_FIELDS,
  ReviewerRow,
  toComment,
  toReviewBoardRows,
  toReviewer,
  toScore,
} from "./review-board";
import { toSignupEditRequest } from "./signup-edit-request";

/** An application plus what the edit rules need to know about its team and season. */
export interface StoredLeagueApplication extends LeagueApplicationReviewView {
  seasonId: string;
  /** league_teams.status: "pending", or "dropped" when the team left. */
  teamStatus: string;
  /** Discord IDs of the team's three players. */
  playerDiscordIds: string[];
  /** Signup answers that aren't form questions; empty when the team left them blank. */
  teamNoDays: string;
  teamCompKnowledge: string;
  additionalComments: string;
  players: ApplicationPlayer[];
  /** Counted as the signup sheet counts it. */
  returningPlayers: number;
  /** Not rounded; null without returning players. */
  averagePreviousDivision: number | null;
}

interface QuestionRow {
  id: string;
  position: number;
  key: string;
  section: ApplicationQuestion["section"];
  type: ApplicationQuestion["type"];
  label: string;
  help: string | null;
  required: boolean;
  max_length: number | null;
  options: ApplicationQuestion["options"];
  show_if: ApplicationQuestion["showIf"];
}

interface ApplicationRow {
  team_id: string;
  form_id: string;
  form_updated_at: string;
  answers: LeagueApplicationAnswers;
  submitted_by_player_id: string;
  submitted_at: string;
  updated_at: string;
  review_status: ApplicationReviewStatus;
  vesa_affinity_score: number | string | null;
  review_notes: string | null;
  revisit_after_placements: boolean;
  revisit_changed_by_player_id: string | null;
  reviewed_by_player_id: string | null;
  reviewed_at: string | null;
  league_team: {
    team_name: string;
    status: string;
    season_id: string;
    league_season: { signup_end_date: string; signup_prio_end_date: string };
    days_unable_to_play: string;
    comp_knowledge: string;
    additional_comments: string | null;
    league_team_players: {
      apex_rank: string;
      platform: string;
      prev_season_division: string;
      prev_season_team_name: string | null;
      elo: number | string | null;
      player: ReviewerRow & {
        overstat_id: string | null;
        elo: number | string | null;
      };
    }[];
  };
}

interface ReviewLogRow {
  id: string;
  team_id: string;
  action: ReviewLogEntry["action"];
  reviewer: ReviewerRow | null;
  created_at: string;
  status_before: ApplicationReviewStatus | null;
  status_after: ApplicationReviewStatus | null;
  score_before: number | string | null;
  score_after: number | string | null;
  notes_before: string | null;
  notes_after: string | null;
  revisit_before: boolean | null;
  revisit_after: boolean;
}

const QUESTION_FIELDS = `
  id position key section type label help required max_length options show_if
`;

const APPLICATION_FIELDS = `
  team_id form_id form_updated_at answers submitted_by_player_id submitted_at updated_at
  review_status vesa_affinity_score review_notes reviewed_by_player_id reviewed_at
  revisit_after_placements revisit_changed_by_player_id
  league_team {
    team_name
    status
    season_id
    league_season { signup_end_date signup_prio_end_date }
    days_unable_to_play
    comp_knowledge
    additional_comments
    league_team_players(order_by: { slot: asc }) {
      apex_rank platform prev_season_division prev_season_team_name elo
      player { ${REVIEWER_FIELDS} overstat_id elo }
    }
  }
`;

/**
 * Nhost access for league applications and their forms. Every value goes
 * through gqlLiteral: answers and questions are free text from the website,
 * and these queries run with the admin secret. Who may call what is decided
 * by LeagueApplicationService, not here.
 */
export class LeagueApplicationRepository {
  constructor(private db: DB) {}

  async getForm(formId: string): Promise<LeagueApplicationForm | null> {
    const result = (await this.db.customQuery(`
      query GetLeagueApplicationForm {
        league_application_forms_by_pk(id: ${gqlLiteral(formId)}) {
          id
          name
          locked_at
          updated_at
          questions(order_by: { position: asc }) { ${QUESTION_FIELDS} }
        }
      }
    `)) as unknown as {
      league_application_forms_by_pk: {
        id: string;
        name: string;
        locked_at: string | null;
        updated_at: string;
        questions: QuestionRow[];
      } | null;
    };
    const form = result.league_application_forms_by_pk;
    if (!form) {
      return null;
    }
    return {
      id: form.id,
      name: form.name,
      lockedAt: form.locked_at,
      updatedAt: form.updated_at,
      questions: form.questions.map(toQuestion),
    };
  }

  /** Creates a form with its questions in one transaction. Returns the form id. */
  async createForm(
    name: string,
    createdByPlayerId: string | null,
    questions: ApplicationQuestionInput[],
  ): Promise<string> {
    const result = (await this.db.customQuery(`
      mutation CreateLeagueApplicationForm {
        insert_league_application_forms_one(
          object: {
            name: ${gqlLiteral(name)}
            created_by_player_id: ${gqlLiteral(createdByPlayerId)}
            questions: { data: ${gqlLiteral(questions.map(toQuestionRow))} }
          }
        ) {
          id
        }
      }
    `)) as unknown as { insert_league_application_forms_one: { id: string } };
    return result.insert_league_application_forms_one.id;
  }

  /**
   * Replaces a form's name and questions in one transaction, if the form is
   * still unlocked and unchanged since `loadedUpdatedAt` (its updated_at as
   * read, passed back exactly). Returns the new updated_at, or null when it
   * wasn't changed.
   *
   * GraphQL can't stop a mutation halfway, so the steps guard each other:
   * 1. The form update runs first and only matches an unlocked, unchanged
   *    form. It sets updated_at to "now" (this transaction's start time) and
   *    holds the form row until commit. A signup saving at the same moment
   *    either locked the form first, so this matches nothing, or has to wait
   *    and then fails its form version key (form_updated_at).
   * 2. The delete only removes questions when step 1 matched, i.e. the form's
   *    updated_at is now this transaction's "now".
   * 3. The insert. If step 1 matched nothing, the old questions are still
   *    there, the insert collides with them on (form_id, position), and
   *    Postgres rolls the whole request back. Forms always have at least one
   *    question (checkForm), so that collision is certain.
   */
  async replaceFormQuestions(
    formId: string,
    name: string,
    questions: ApplicationQuestionInput[],
    loadedUpdatedAt: string,
  ): Promise<string | null> {
    const rows = questions.map((question, position) => ({
      ...toQuestionRow(question, position),
      form_id: formId,
    }));
    const id = `id: { _eq: ${gqlLiteral(formId)} }, locked_at: { _is_null: true }`;
    const result = (await this.db.customQuery(`
      mutation ReplaceLeagueApplicationQuestions {
        update_league_application_forms(
          where: { ${id}, updated_at: { _eq: ${gqlLiteral(loadedUpdatedAt)} } }
          _set: { name: ${gqlLiteral(name)}, updated_at: "now" }
        ) {
          returning {
            updated_at
          }
        }
        delete_league_application_questions(
          where: { form: { ${id}, updated_at: { _eq: "now" } } }
        ) {
          affected_rows
        }
        insert_league_application_questions(objects: ${gqlLiteral(rows)}) {
          affected_rows
        }
      }
    `)) as unknown as {
      update_league_application_forms: { returning: { updated_at: string }[] };
    };
    return (
      result.update_league_application_forms.returning[0]?.updated_at ?? null
    );
  }

  /** Returns the season as changed, or null when no season has that id. */
  async setSeasonForm(
    seasonId: string,
    formId: string | null,
  ): Promise<{ seasonId: string; applicationFormId: string | null } | null> {
    const result = (await this.db.customQuery(`
      mutation SetLeagueSeasonApplicationForm {
        update_league_seasons_by_pk(
          pk_columns: { id: ${gqlLiteral(seasonId)} }
          _set: { application_form_id: ${gqlLiteral(formId)} }
        ) {
          id
          application_form_id
        }
      }
    `)) as unknown as {
      update_league_seasons_by_pk: {
        id: string;
        application_form_id: string | null;
      } | null;
    };
    const row = result.update_league_seasons_by_pk;
    return row
      ? { seasonId: row.id, applicationFormId: row.application_form_id }
      : null;
  }

  async getApplication(
    teamId: string,
  ): Promise<StoredLeagueApplication | null> {
    const result = (await this.db.customQuery(`
      query GetLeagueApplication {
        league_team_applications_by_pk(team_id: ${gqlLiteral(teamId)}) {
          ${APPLICATION_FIELDS}
        }
      }
    `)) as unknown as { league_team_applications_by_pk: ApplicationRow | null };
    const row = result.league_team_applications_by_pk;
    return row ? toStoredApplication(row) : null;
  }

  /** Applications of a season's teams that haven't dropped, oldest first. */
  async listSeasonApplications(
    seasonId: string,
  ): Promise<StoredLeagueApplication[]> {
    const result = (await this.db.customQuery(`
      query ListLeagueApplications {
        league_team_applications(
          where: { league_team: { season_id: { _eq: ${gqlLiteral(seasonId)} }, status: { _neq: "dropped" } } }
          order_by: { submitted_at: asc }
        ) {
          ${APPLICATION_FIELDS}
        }
      }
    `)) as unknown as { league_team_applications: ApplicationRow[] };
    return result.league_team_applications.map(toStoredApplication);
  }

  /** Every application a player is on, newest first. */
  async listPlayerApplications(
    discordId: string,
  ): Promise<StoredLeagueApplication[]> {
    const result = (await this.db.customQuery(`
      query ListPlayerLeagueApplications {
        league_team_applications(
          where: {
            league_team: {
              league_team_players: {
                player: { discord_id: { _eq: ${gqlLiteral(discordId)} } }
              }
            }
          }
          order_by: { submitted_at: desc }
        ) {
          ${APPLICATION_FIELDS}
        }
      }
    `)) as unknown as { league_team_applications: ApplicationRow[] };
    return result.league_team_applications.map(toStoredApplication);
  }

  /** The review list's row for each of a season's applications. */
  async getReviewBoard(seasonId: string): Promise<ReviewBoardRow[]> {
    return toReviewBoardRows(
      await this.db.customQuery(reviewBoardQuery(seasonId)),
    );
  }

  /**
   * Seasons that take applications or have some, newest first, with how many
   * teams that haven't dropped applied.
   */
  async listApplicationSeasons(): Promise<LeagueApplicationSeason[]> {
    const applied = `application: { team_id: { _is_null: false } }`;
    const result = (await this.db.customQuery(`
      query ListLeagueApplicationSeasons {
        league_seasons(
          where: {
            _or: [
              { application_form_id: { _is_null: false } }
              { league_teams: { ${applied} } }
            ]
          }
          order_by: { signup_start_date: desc }
        ) {
          id
          name
          signup_end_date
          league_teams_aggregate(
            where: { ${applied}, status: { _neq: "dropped" } }
          ) {
            aggregate { count }
          }
        }
      }
    `)) as unknown as {
      league_seasons: {
        id: string;
        name: string;
        signup_end_date: string;
        league_teams_aggregate: { aggregate: { count: number } };
      }[];
    };
    return result.league_seasons.map((season) => ({
      id: season.id,
      name: season.name,
      signupEndDate: season.signup_end_date,
      applicationCount: season.league_teams_aggregate.aggregate.count,
    }));
  }

  /** Every team in a season that hasn't dropped, to find players on two of them. */
  async listTeamRosters(seasonId: string): Promise<LeagueTeamRoster[]> {
    return this.db.getLeagueTeamRosters(seasonId);
  }

  /** The team's open signup change request, if any. */
  async getOpenSignupRequest(
    teamId: string,
  ): Promise<SignupEditRequest | null> {
    const [row] = await this.db.getLeagueSignupEditRequests({
      teamId,
      status: "pending",
    });
    return row ? toSignupEditRequest(row) : null;
  }

  /**
   * These teams' signup change histories, oldest first; only changes after
   * `after` when given.
   */
  async listSignupHistory(
    teamIds: string[],
    after?: string,
  ): Promise<SignupHistoryEntry[]> {
    const rows = await this.db.getLeagueTeamSignupHistory(teamIds, after);
    return rows.map(toSignupHistoryEntry);
  }

  /**
   * Replaces the answers if the application is still pending and unchanged
   * since `loadedUpdatedAt` (its updated_at as read, passed back exactly).
   * Returns the new updated_at, or null when nothing was changed.
   */
  async updateAnswers(
    teamId: string,
    answers: LeagueApplicationAnswers,
    loadedUpdatedAt: string,
    history?: SignupHistoryWrite,
  ): Promise<string | null> {
    const historyRow = history
      ? await signupHistoryInsert(this.db, history)
      : undefined;
    // Any review status: an edit sends a reviewed application back to
    // pending, so reviewers see the new answers. The history row is written
    // in the same request, and only kept if the update took.
    const stamp = new Date().toISOString();
    const result = (await this.db.customQuery(`
      mutation UpdateLeagueApplicationAnswers {
        claim: update_league_team_applications(
          where: {
            team_id: { _eq: ${gqlLiteral(teamId)} }
            updated_at: { _eq: ${gqlLiteral(loadedUpdatedAt)} }
            league_team: { status: { _neq: "dropped" } }
          }
          _set: ${gqlLiteral({
            answers: answers as GqlInput,
            updated_at: stamp,
            review_status: "pending",
          })}
        ) {
          affected_rows
          returning {
            updated_at
          }
        }${historyRow ? historyStatements(teamId, stamp, historyRow) : ""}
      }
    `)) as unknown as {
      claim: { affected_rows: number; returning: { updated_at: string }[] };
    };
    // The stored value, as Hasura formats it ("...00.12+00:00"), so the
    // caller can pass it back and match what a fresh read returns.
    return result.claim.returning[0]?.updated_at ?? null;
  }

  /**
   * Records a review if the application is unchanged since the reviewer
   * loaded it: same updated_at (answers), reviewed_at (earlier review) and
   * placements flag, as read and passed back exactly, and the team hasn't
   * dropped. A database trigger writes the review log entry. Returns the new reviewed_at and updated_at,
   * or null when nothing was changed.
   *
   * The review moves updated_at on too, so a team that loaded the
   * application before the review can't save over it unawares (their save
   * would quietly undo it). A review doesn't change the signup, so the
   * team's pending edit request, made against the old updated_at, is moved
   * on with it in the same transaction and stays approvable.
   */
  async setReview(
    teamId: string,
    review: LeagueApplicationReview,
    reviewedByPlayerId: string,
    loaded: LoadedApplicationVersion,
  ): Promise<{ reviewedAt: string; updatedAt: string } | null> {
    const reviewedAt =
      loaded.reviewedAt === null
        ? "{ _is_null: true }"
        : `{ _eq: ${gqlLiteral(loaded.reviewedAt)} }`;
    const flagChanged =
      review.revisitAfterPlacements !== loaded.revisitAfterPlacements;
    const stamp = new Date().toISOString();
    const result = (await this.db.customQuery(`
      mutation SetLeagueApplicationReview {
        claim: update_league_team_applications(
          where: {
            team_id: { _eq: ${gqlLiteral(teamId)} }
            updated_at: { _eq: ${gqlLiteral(loaded.updatedAt)} }
            reviewed_at: ${reviewedAt}
            revisit_after_placements: { _eq: ${gqlLiteral(loaded.revisitAfterPlacements)} }
            league_team: { status: { _neq: "dropped" } }
          }
          _set: {
            review_status: ${gqlLiteral(review.reviewStatus)}
            vesa_affinity_score: ${gqlLiteral(review.vesaAffinityScore)}
            review_notes: ${gqlLiteral(review.reviewNotes)}
            revisit_after_placements: ${gqlLiteral(review.revisitAfterPlacements)}
            ${flagChanged ? `revisit_changed_by_player_id: ${gqlLiteral(reviewedByPlayerId)}` : ""}
            reviewed_by_player_id: ${gqlLiteral(reviewedByPlayerId)}
            reviewed_at: "now"
            updated_at: ${gqlLiteral(stamp)}
          }
        ) {
          returning {
            reviewed_at
            updated_at
          }
        }
        requests: update_league_signup_edit_requests(
          where: {
            team_id: { _eq: ${gqlLiteral(teamId)} }
            status: { _eq: "pending" }
            base_updated_at: { _eq: ${gqlLiteral(loaded.updatedAt)} }
            league_team: { application: { updated_at: { _eq: ${gqlLiteral(stamp)} } } }
          }
          _set: { base_updated_at: ${gqlLiteral(stamp)} }
        ) {
          affected_rows
        }
      }
    `)) as unknown as {
      claim: { returning: { reviewed_at: string; updated_at: string }[] };
    };
    const row = result.claim.returning[0];
    return row
      ? { reviewedAt: row.reviewed_at, updatedAt: row.updated_at }
      : null;
  }

  /**
   * Sets or clears the placements flag on a pending application, without
   * moving updated_at or reviewed_at: teams can't see the flag, so it mustn't
   * refuse their unsaved edit or make their open request stale. A database
   * trigger writes the log entry. Returns false, changing nothing, when the
   * application isn't pending, the team has dropped, or the flag already is
   * what's asked for.
   */
  async setRevisitFlag(
    teamId: string,
    revisit: boolean,
    reviewerPlayerId: string,
  ): Promise<boolean> {
    const result = (await this.db.customQuery(`
      mutation SetLeagueApplicationRevisitFlag {
        update_league_team_applications(
          where: {
            team_id: { _eq: ${gqlLiteral(teamId)} }
            review_status: { _eq: "pending" }
            revisit_after_placements: { _eq: ${gqlLiteral(!revisit)} }
            league_team: { status: { _neq: "dropped" } }
          }
          _set: {
            revisit_after_placements: ${gqlLiteral(revisit)}
            revisit_changed_by_player_id: ${gqlLiteral(reviewerPlayerId)}
          }
        ) {
          affected_rows
        }
      }
    `)) as unknown as {
      update_league_team_applications: { affected_rows: number };
    };
    return result.update_league_team_applications.affected_rows > 0;
  }

  /** An application's review log, oldest first. */
  async listReviewLog(teamId: string): Promise<ReviewLogEntry[]> {
    const result = (await this.db.customQuery(`
      query ListLeagueApplicationReviewLog {
        league_application_review_log(
          where: { team_id: { _eq: ${gqlLiteral(teamId)} } }
          order_by: [{ created_at: asc }, { id: asc }]
        ) {
          id team_id action created_at
          reviewer { ${REVIEWER_FIELDS} }
          status_before status_after score_before score_after
          notes_before notes_after revisit_before revisit_after
        }
      }
    `)) as unknown as { league_application_review_log: ReviewLogRow[] };
    return result.league_application_review_log.map(toReviewLogEntry);
  }

  /** An application's comments, deleted ones included, oldest first. */
  async listComments(teamId: string): Promise<LeagueApplicationComment[]> {
    const result = (await this.db.customQuery(`
      query ListLeagueApplicationComments {
        league_application_comments(
          where: { team_id: { _eq: ${gqlLiteral(teamId)} } }
          order_by: [{ created_at: asc }, { id: asc }]
        ) {
          ${COMMENT_FIELDS}
        }
      }
    `)) as unknown as { league_application_comments: CommentRow[] };
    return result.league_application_comments.map(toComment);
  }

  /** Without deleted comments, or teams that have dropped. */
  async listSeasonComments(
    seasonId: string,
  ): Promise<LeagueApplicationComment[]> {
    const result = (await this.db.customQuery(`
      query ListSeasonApplicationComments {
        league_application_comments(
          where: {
            deleted_at: { _is_null: true }
            application: { league_team: { season_id: { _eq: ${gqlLiteral(seasonId)} }, status: { _neq: "dropped" } } }
          }
          order_by: [{ created_at: asc }, { id: asc }]
        ) {
          ${COMMENT_FIELDS}
        }
      }
    `)) as unknown as { league_application_comments: CommentRow[] };
    return result.league_application_comments.map(toComment);
  }

  async addComment(
    teamId: string,
    authorPlayerId: string,
    body: string,
  ): Promise<LeagueApplicationComment> {
    const result = (await this.db.customQuery(`
      mutation AddLeagueApplicationComment {
        insert_league_application_comments_one(
          object: ${gqlLiteral({
            team_id: teamId,
            author_player_id: authorPlayerId,
            body,
          })}
        ) {
          ${COMMENT_FIELDS}
        }
      }
    `)) as unknown as { insert_league_application_comments_one: CommentRow };
    return toComment(result.insert_league_application_comments_one);
  }

  /**
   * Wipes a comment's text, if `authorPlayerId` wrote it and it isn't deleted
   * already. Returns what's left of it, or null when nothing was deleted.
   */
  async deleteComment(
    commentId: string,
    authorPlayerId: string,
  ): Promise<LeagueApplicationComment | null> {
    const result = (await this.db.customQuery(`
      mutation DeleteLeagueApplicationComment {
        update_league_application_comments(
          where: {
            id: { _eq: ${gqlLiteral(commentId)} }
            author_player_id: { _eq: ${gqlLiteral(authorPlayerId)} }
            deleted_at: { _is_null: true }
          }
          _set: { body: null, deleted_at: "now" }
        ) {
          returning {
            ${COMMENT_FIELDS}
          }
        }
      }
    `)) as unknown as {
      update_league_application_comments: { returning: CommentRow[] };
    };
    const [row] = result.update_league_application_comments.returning;
    return row ? toComment(row) : null;
  }
}

function toReviewLogEntry(row: ReviewLogRow): ReviewLogEntry {
  const entry = {
    id: row.id,
    teamId: row.team_id,
    reviewer: toReviewer(row.reviewer),
    createdAt: row.created_at,
  };
  if (row.action === "flag") {
    return {
      ...entry,
      action: "flag",
      revisitAfterPlacements: row.revisit_after,
    };
  }
  const before: LoggedReview | null = row.status_before && {
    reviewStatus: row.status_before,
    vesaAffinityScore: toScore(row.score_before),
    reviewNotes: row.notes_before,
    revisitAfterPlacements: row.revisit_before ?? false,
  };
  return {
    ...entry,
    action: "review",
    before,
    after: {
      reviewStatus: row.status_after!,
      vesaAffinityScore: toScore(row.score_after),
      reviewNotes: row.notes_after,
      revisitAfterPlacements: row.revisit_after,
    },
  };
}

function toQuestion(row: QuestionRow): ApplicationQuestion {
  return {
    id: row.id,
    position: row.position,
    key: row.key,
    section: row.section,
    type: row.type,
    label: row.label,
    help: row.help,
    required: row.required,
    maxLength: row.max_length,
    options: row.options,
    showIf: row.show_if,
  };
}

/** Questions arrive trimmed and checked (LeagueApplicationService's checkForm). */
function toQuestionRow(
  question: ApplicationQuestionInput,
  position: number,
): { [key: string]: GqlInput } {
  const isText = question.type === "text";
  return {
    position,
    key: question.key,
    section: question.section,
    type: question.type,
    label: question.label,
    help: question.help ?? null,
    required: question.required,
    max_length: isText ? (question.maxLength ?? null) : null,
    options: isText
      ? null
      : (question.options ?? []).map((o) => ({
          value: o.value,
          label: o.label,
        })),
    show_if: question.showIf
      ? {
          questionKey: question.showIf.questionKey,
          anyOf: question.showIf.anyOf,
        }
      : null,
  };
}

function toStoredApplication(row: ApplicationRow): StoredLeagueApplication {
  const previousDivisions = row.league_team.league_team_players.map(
    (p) => VesaDivision[p.prev_season_division as keyof typeof VesaDivision],
  );
  return {
    teamId: row.team_id,
    formId: row.form_id,
    formUpdatedAt: row.form_updated_at,
    answers: row.answers,
    submittedAt: row.submitted_at,
    updatedAt: row.updated_at,
    reviewStatus: row.review_status,
    submittedByPlayerId: row.submitted_by_player_id,
    vesaAffinityScore: toScore(row.vesa_affinity_score),
    revisitAfterPlacements: row.revisit_after_placements,
    revisitChangedByPlayerId: row.revisit_changed_by_player_id,
    reviewNotes: row.review_notes,
    reviewedByPlayerId: row.reviewed_by_player_id,
    reviewedAt: row.reviewed_at,
    seasonId: row.league_team.season_id,
    signupEndDate: row.league_team.league_season.signup_end_date,
    signupPrioEndDate: row.league_team.league_season.signup_prio_end_date,
    teamName: row.league_team.team_name,
    teamStatus: row.league_team.status,
    playerDiscordIds: row.league_team.league_team_players.map(
      (p) => p.player.discord_id,
    ),
    teamNoDays: row.league_team.days_unable_to_play,
    teamCompKnowledge: row.league_team.comp_knowledge,
    additionalComments: row.league_team.additional_comments ?? "",
    players: row.league_team.league_team_players.map((p) => ({
      ...toReviewer(p.player)!,
      rank: p.apex_rank,
      platform: p.platform,
      previousSeasonDivision: p.prev_season_division,
      previousSeasonTeamName: p.prev_season_team_name,
      overstatId: p.player.overstat_id,
      elo: toScore(p.player.elo),
      signupElo: toScore(p.elo),
    })),
    returningPlayers: countReturningPlayers(previousDivisions),
    averagePreviousDivision: averagePreviousDivision(previousDivisions),
  };
}
