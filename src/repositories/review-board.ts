import { gqlLiteral } from "../db/graphql-literal";
import {
  ApplicationReviewStatus,
  LeagueApplicationComment,
  ReviewBoardRow,
  ReviewerRef,
  signupTiming,
} from "../models/league-application";
import {
  findPlayersOnOtherTeams,
  LeagueTeamRoster,
} from "../models/league-teams";
import { SignupChangeSource } from "../models/league-signup-history";

// The review list (docs/specs/application-review.md): one read of a season's
// teams, as a query for the page's first load and as a subscription to keep
// it live, both mapped by toReviewBoardRows.

export const REVIEWER_FIELDS = `id discord_id display_name`;

export interface ReviewerRow {
  id: string;
  discord_id: string;
  display_name: string | null;
}

export function toReviewer(row: ReviewerRow | null): ReviewerRef | null {
  return row
    ? { playerId: row.id, discordId: row.discord_id, name: row.display_name }
    : null;
}

export const COMMENT_FIELDS = `
  id team_id body created_at deleted_at author { ${REVIEWER_FIELDS} }
`;

export interface CommentRow {
  id: string;
  team_id: string;
  body: string | null;
  created_at: string;
  deleted_at: string | null;
  author: ReviewerRow;
}

export function toComment(row: CommentRow): LeagueApplicationComment {
  return {
    id: row.id,
    teamId: row.team_id,
    author: toReviewer(row.author)!,
    body: row.body,
    createdAt: row.created_at,
    deletedAt: row.deleted_at,
  };
}

/** Postgres numeric, which Hasura can send as a string. */
export function toScore(value: number | string | null): number | null {
  return value === null ? null : Number(value);
}

/**
 * What toReviewRows needs of a league_teams row, besides its name, status and
 * players. The lobby board reads it too, so both pages show the same facts. No
 * notes, comments or answers: these lists send every team again on each change.
 */
export const REVIEW_ROW_FIELDS = `
      league_season { signup_prio_end_date start_date }
      league_signup_edit_requests(where: { status: { _eq: "pending" } }) { id }
      league_team_signup_history(
        order_by: [{ changed_at: desc }, { id: desc }]
        limit: 1
      ) { changed_at source }
      application {
        submitted_at updated_at review_status vesa_affinity_score
        revisit_after_placements reviewed_at
        reviewed_by { ${REVIEWER_FIELDS} }
        posted: comments_aggregate(where: { deleted_at: { _is_null: true } }) {
          aggregate { count }
        }
        comments_aggregate { aggregate { max { created_at deleted_at } } }
      }`;

// Every team, not only those with an application: a player can be on two
// teams when only one of them has one.
const BOARD = `
    league_teams(
      where: { season_id: { _eq: $seasonId }, status: { _neq: "dropped" } }
      order_by: [{ submitted_at: asc }, { id: asc }]
    ) {
      id
      team_name
      status
      league_team_players(order_by: { slot: asc }) {
        player { discord_id display_name }
      }${REVIEW_ROW_FIELDS}
    }`;

export function reviewBoardQuery(seasonId: string): string {
  return `
  query LeagueApplicationReviewBoard {${BOARD.replace("$seasonId", () => gqlLiteral(seasonId))}
  }
`;
}

/**
 * The live review list for one season, with a `$seasonId: uuid!` variable.
 * Run it with the admin secret (the website's Worker does, after checking
 * league_application_reviewer) and map each result with toReviewBoardRows.
 * Hasura sends a new result whenever any of it changes.
 */
export const REVIEW_BOARD_SUBSCRIPTION = `
  subscription LeagueApplicationReviewBoard($seasonId: uuid!) {${BOARD}
  }
`;

export interface ReviewTeamRow {
  id: string;
  team_name: string;
  status: string;
  league_season: { signup_prio_end_date: string; start_date: string };
  league_team_players: {
    player: { discord_id: string; display_name: string | null };
  }[];
  league_signup_edit_requests: { id: string }[];
  league_team_signup_history: {
    changed_at: string;
    source: SignupChangeSource;
  }[];
  application: {
    submitted_at: string;
    updated_at: string;
    review_status: ApplicationReviewStatus;
    vesa_affinity_score: number | string | null;
    revisit_after_placements: boolean;
    reviewed_at: string | null;
    reviewed_by: ReviewerRow | null;
    posted: { aggregate: { count: number } };
    comments_aggregate: {
      aggregate: {
        max: { created_at: string | null; deleted_at: string | null };
      };
    };
  } | null;
}

/** Maps one result (its `data`) of reviewBoardQuery or REVIEW_BOARD_SUBSCRIPTION. */
export function toReviewBoardRows(data: unknown): ReviewBoardRow[] {
  const teams = (data as { league_teams?: ReviewTeamRow[] } | null)
    ?.league_teams;
  if (!Array.isArray(teams)) {
    throw new Error("Unexpected review board result");
  }
  return toReviewRows(teams);
}

/**
 * The review row of each team with an application. `teams` are all of the
 * season's: a player is on two teams only if neither has dropped.
 */
export function toReviewRows(teams: ReviewTeamRow[]): ReviewBoardRow[] {
  const rosters = teams
    .filter((team) => team.status !== "dropped")
    .map((team): LeagueTeamRoster => ({
      teamId: team.id,
      teamName: team.team_name,
      reviewStatus: team.application?.review_status ?? null,
      players: team.league_team_players.map(({ player }) => ({
        discordId: player.discord_id,
        name: player.display_name,
      })),
    }));
  return teams.flatMap((team): ReviewBoardRow[] => {
    const { application } = team;
    if (!application) {
      return [];
    }
    const [lastChange] = team.league_team_signup_history;
    const { created_at, deleted_at } =
      application.comments_aggregate.aggregate.max;
    return [
      {
        teamId: team.id,
        teamName: team.team_name,
        submittedAt: application.submitted_at,
        updatedAt: application.updated_at,
        timing: signupTiming(new Date(application.submitted_at), {
          signupPrioEndDate: team.league_season.signup_prio_end_date,
          startDate: team.league_season.start_date,
        }),
        reviewStatus: application.review_status,
        vesaAffinityScore: toScore(application.vesa_affinity_score),
        revisitAfterPlacements: application.revisit_after_placements,
        reviewedAt: application.reviewed_at,
        reviewedBy: toReviewer(application.reviewed_by),
        changedSinceReview:
          !!application.reviewed_at &&
          !!lastChange &&
          new Date(lastChange.changed_at) > new Date(application.reviewed_at),
        lastChange: lastChange
          ? { at: lastChange.changed_at, source: lastChange.source }
          : null,
        commentCount: application.posted.aggregate.count,
        commentsChangedAt: latest(created_at, deleted_at),
        openRequestId: team.league_signup_edit_requests[0]?.id ?? null,
        playersOnOtherTeams:
          team.status === "dropped"
            ? []
            : findPlayersOnOtherTeams(
                rosters,
                team.league_team_players.map(({ player }) => player.discord_id),
                team.id,
              ),
      },
    ];
  });
}

function latest(a: string | null, b: string | null): string | null {
  if (!a || !b) {
    return a ?? b;
  }
  return new Date(a) > new Date(b) ? a : b;
}
