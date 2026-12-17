import { DB, historyStatements } from "../db/db";
import { SignupHistoryEntry } from "../models/league-signup-history";
import { SignupHistoryWrite } from "./league-data.repository";
import { signupHistoryInsert, toSignupHistoryEntry } from "./signup-history";
import { GqlInput, gqlLiteral } from "../db/graphql-literal";
import {
  ApplicationQuestion,
  ApplicationQuestionInput,
  ApplicationReviewStatus,
  LeagueApplicationAnswers,
  LeagueApplicationForm,
  LeagueApplicationReview,
  LeagueApplicationReviewView,
} from "../models/league-application";

/** An application plus what the edit rules need to know about its team and season. */
export interface StoredLeagueApplication extends LeagueApplicationReviewView {
  seasonId: string;
  /** league_teams.status: "pending", or "dropped" when the team left. */
  teamStatus: string;
  /** Discord IDs of the team's three players. */
  playerDiscordIds: string[];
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
  answers: LeagueApplicationAnswers;
  submitted_by_player_id: string;
  submitted_at: string;
  updated_at: string;
  review_status: ApplicationReviewStatus;
  vesa_affinity_score: number | string | null;
  review_notes: string | null;
  reviewed_by_player_id: string | null;
  reviewed_at: string | null;
  league_team: {
    team_name: string;
    status: string;
    season_id: string;
    league_season: { signup_end_date: string; signup_prio_end_date: string };
    league_team_players: { player: { discord_id: string } }[];
  };
}

const QUESTION_FIELDS = `
  id position key section type label help required max_length options show_if
`;

const APPLICATION_FIELDS = `
  team_id form_id answers submitted_by_player_id submitted_at updated_at
  review_status vesa_affinity_score review_notes reviewed_by_player_id reviewed_at
  league_team {
    team_name
    status
    season_id
    league_season { signup_end_date signup_prio_end_date }
    league_team_players { player { discord_id } }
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

  /** Applications for every team that signed up for a season, oldest first. */
  async listSeasonApplications(
    seasonId: string,
  ): Promise<StoredLeagueApplication[]> {
    const result = (await this.db.customQuery(`
      query ListLeagueApplications {
        league_team_applications(
          where: { league_team: { season_id: { _eq: ${gqlLiteral(seasonId)} } } }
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

  /**
   * These teams' signup change histories, oldest first; only changes after
   * `after` when given.
   */
  /**
   * Throws, naming them, when any of these players (by Discord ID) is on
   * another team this season that hasn't dropped or been rejected in review.
   */
  async refusePlayersOnOtherTeams(
    seasonId: string,
    discordIds: string[],
    exceptTeamId: string,
  ): Promise<void> {
    await this.db.refuseDiscordIdsOnOtherTeams(
      seasonId,
      discordIds,
      exceptTeamId,
    );
  }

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
   * loaded it: same updated_at (answers) and reviewed_at (earlier review), as
   * read and passed back exactly. Returns the new reviewed_at and updated_at,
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
    loaded: { updatedAt: string; reviewedAt: string | null },
  ): Promise<{ reviewedAt: string; updatedAt: string } | null> {
    const reviewedAt =
      loaded.reviewedAt === null
        ? "{ _is_null: true }"
        : `{ _eq: ${gqlLiteral(loaded.reviewedAt)} }`;
    const stamp = new Date().toISOString();
    const result = (await this.db.customQuery(`
      mutation SetLeagueApplicationReview {
        claim: update_league_team_applications(
          where: {
            team_id: { _eq: ${gqlLiteral(teamId)} }
            updated_at: { _eq: ${gqlLiteral(loaded.updatedAt)} }
            reviewed_at: ${reviewedAt}
          }
          _set: {
            review_status: ${gqlLiteral(review.reviewStatus)}
            vesa_affinity_score: ${gqlLiteral(review.vesaAffinityScore)}
            review_notes: ${gqlLiteral(review.reviewNotes)}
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
  return {
    teamId: row.team_id,
    formId: row.form_id,
    answers: row.answers,
    submittedAt: row.submitted_at,
    updatedAt: row.updated_at,
    reviewStatus: row.review_status,
    submittedByPlayerId: row.submitted_by_player_id,
    vesaAffinityScore:
      row.vesa_affinity_score === null ? null : Number(row.vesa_affinity_score),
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
  };
}
