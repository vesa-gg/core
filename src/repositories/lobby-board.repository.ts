import {
  averagePreviousDivision,
  countReturningPlayers,
  VesaDivision,
} from "../models/league-models";
import { DB } from "../db/db";
import { GqlInput, gqlLiteral } from "../db/graphql-literal";
import {
  ApplicationReviewStatus,
  ReviewBoardRow,
} from "../models/league-application";
import { LeagueDivisionName } from "../models/league-schedule";
import {
  BoardLobby,
  combinedElo,
  LobbyBoardAction,
  LobbyBoardLive,
  LobbyBoardLogEntry,
  LobbyBoardSeasonTeams,
  LobbyBoardState,
  LobbyBoardStatus,
  LobbyBoardTeam,
  LobbyClaim,
  LobbyPlacement,
  LobbyRound,
  LobbyRoundKind,
  NewLobby,
  nextLobbyRound,
  PublishedLobby,
  roundLabel,
  sortLobbies,
  TeamLobbyDivision,
} from "../models/lobby-board";
import { REVIEW_ROW_FIELDS, ReviewTeamRow, toReviewRows } from "./review-board";

/** A placement to write: the team's lobby and rank. */
export interface PlacementWrite {
  teamId: string;
  lobbyId: string;
  rank: number;
}

export interface LogWrite {
  action: LobbyBoardAction;
  teamId?: string | null;
  teamName?: string | null;
  fromLobbyId?: string | null;
  fromLobbyName?: string | null;
  fromRank?: number | null;
  toLobbyId?: string | null;
  toLobbyName?: string | null;
  toRank?: number | null;
  details?: { [key: string]: GqlInput } | null;
  undoesId?: string | null;
}

export interface BoardActor {
  discordId: string;
  name: string;
}

/** Changes to a round's lobbies. An edit names only the fields that change. */
export interface LobbyChanges {
  add: NewLobby[];
  edit: (Pick<BoardLobby, "lobbyId"> & Partial<BoardLobby>)[];
  removeIds: string[];
}

/** A round to make, with its lobbies and the teams in them. */
export interface NewRound {
  seasonId: string;
  round: number;
  kind: LobbyRoundKind;
  matchDayId: string | null;
  lobbies: (NewLobby & { teams: { teamId: string; rank: number }[] })[];
}

/** What a board's row can't do without. */
type BoardRef = Pick<
  LobbyBoardState,
  "boardId" | "seasonId" | "round" | "kind" | "matchDayId"
>;

/** A board as it was read, for a write that must not miss a change since. */
type BoardRead = BoardRef & Pick<LobbyBoardState, "updatedAt">;

export type PlacementDay = { id: string; number: number };

/** A team as a move needs it: which season it's in, and whether it can be placed. */
export type BoardTeamRef = Pick<
  LobbyBoardTeam,
  "teamId" | "teamName" | "teamStatus" | "reviewStatus"
> & { seasonId: string };

interface PlacementRow {
  team_id: string;
  lobby_id: string;
  rank: number;
  placed_by_name: string;
  updated_at: string;
}

interface LobbyRow {
  id: string;
  rank: number;
  name: string;
  division: LeagueDivisionName;
}

interface ClaimRow {
  team_id: string;
  claimed_by_discord_id: string;
  claimed_by_name: string;
  expires_at: string;
}

interface RoundRow {
  id: string;
  round: number;
  kind: LobbyRoundKind;
  match_day_id: string | null;
  match_day: { number: number } | null;
  status: LobbyBoardStatus;
}

interface PublishedRoundRow extends RoundRow {
  publications: {
    teams: {
      team_id: string;
      lobby_id: string;
      lobby_name: string;
      division: LeagueDivisionName;
    }[];
  }[];
}

interface BoardRow extends RoundRow {
  season_id: string;
  published_at: string | null;
  published_by_name: string | null;
  updated_at: string;
  lobbies: LobbyRow[];
  placements: PlacementRow[];
  claims: ClaimRow[];
}

interface LiveBoardRow extends BoardRow {
  league_season: { lobby_boards: RoundRow[]; match_days: PlacementDay[] };
  log: LogRow[];
}

interface LogRow {
  id: string;
  action: LobbyBoardAction;
  team_id: string | null;
  team_name: string | null;
  from_lobby_id: string | null;
  from_lobby_name: string | null;
  from_rank: number | null;
  to_lobby_id: string | null;
  to_lobby_name: string | null;
  to_rank: number | null;
  details: Record<string, unknown> | null;
  undoes_id: string | null;
  actor_discord_id: string;
  actor_name: string;
  created_at: string;
}

interface TeamRow extends ReviewTeamRow {
  submitted_at: string;
  days_unable_to_play: string;
  comp_knowledge: string;
  additional_comments: string | null;
  league_team_players: {
    slot: number;
    apex_rank: string | null;
    platform: string | null;
    prev_season_division: string | null;
    prev_season_team_name: string | null;
    player: {
      id: string;
      display_name: string;
      discord_id: string;
      overstat_id: string | null;
      elo: number | string | null;
    };
  }[];
}

const LOG_LIMIT = 50;

const ROUND_FIELDS = `id round kind match_day_id match_day { number } status`;

/**
 * A season's rounds, in order, and the placement days they can be for. The
 * final divisions have no placement day, so they sort last.
 */
const ROUNDS = `
  lobby_boards(order_by: { match_day: { number: asc_nulls_last } }) { ${ROUND_FIELDS} }
  match_days(where: { type: { _eq: "placement" } }, order_by: { number: asc }) { id number }
`;

// Ordered, so the live query only sends a result when something changed.
const BOARD_FIELDS = `
  ${ROUND_FIELDS} season_id published_at published_by_name updated_at
  lobbies(order_by: [{ rank: asc }, { id: asc }]) { id rank name division }
  placements(order_by: { team_id: asc }) { team_id lobby_id rank placed_by_name updated_at }
  claims(order_by: { team_id: asc }) { team_id claimed_by_discord_id claimed_by_name expires_at }
`;

const LOG_FIELDS = `
  id action team_id team_name from_lobby_id from_lobby_name from_rank
  to_lobby_id to_lobby_name to_rank details undoes_id actor_discord_id
  actor_name created_at
`;

const LIVE_BOARD = `
    league_lobby_boards_by_pk(id: $boardId) {
      ${BOARD_FIELDS}
      league_season { ${ROUNDS} }
      log(order_by: [{ created_at: desc }, { id: desc }], limit: ${LOG_LIMIT}) { ${LOG_FIELDS} }
    }`;

const SEASON_TEAMS = `
    league_seasons_by_pk(id: $seasonId) {
      name application_form_id
      lobby_boards(order_by: { match_day: { number: asc_nulls_last } }) {
        ${ROUND_FIELDS}
        publications(order_by: { published_at: desc }, limit: 1) {
          teams(order_by: { team_id: asc }) { team_id lobby_id lobby_name division }
        }
      }
      league_teams(order_by: [{ submitted_at: asc }, { id: asc }]) {
        id team_name status submitted_at
        days_unable_to_play comp_knowledge additional_comments
        league_team_players(order_by: { slot: asc }) {
          slot apex_rank platform prev_season_division prev_season_team_name
          player { id display_name discord_id overstat_id elo }
        }${REVIEW_ROW_FIELDS}
      }
    }`;

/**
 * One round's board, live, with a `$boardId: uuid!` variable. Run it with the
 * admin secret (the website's Worker does, after checking league_admin) and
 * map each result with toLobbyBoardLive. Hasura sends a new result whenever
 * any of it changes.
 */
export const LOBBY_BOARD_SUBSCRIPTION = `
  subscription LobbyBoard($boardId: uuid!) {${LIVE_BOARD}
  }
`;

/**
 * A season's teams for the board, live, with a `$seasonId: uuid!` variable:
 * reviews, signups, drops, roster changes and published rounds. Used like
 * LOBBY_BOARD_SUBSCRIPTION, mapped with toLobbyBoardSeasonTeams. Apart from
 * the board, because it's far bigger and changes far less often.
 */
export const LOBBY_BOARD_TEAMS_SUBSCRIPTION = `
  subscription LobbyBoardTeams($seasonId: uuid!) {${SEASON_TEAMS}
  }
`;

/** Maps one result (its `data`) of LOBBY_BOARD_SUBSCRIPTION. */
export function toLobbyBoardLive(data: unknown): LobbyBoardLive {
  const row = (data as { league_lobby_boards_by_pk?: LiveBoardRow | null })
    ?.league_lobby_boards_by_pk;
  if (!row) {
    throw new Error("No such lobby board");
  }
  const rounds = row.league_season.lobby_boards.map(toRound);
  return {
    ...toBoard(row),
    rounds,
    nextRound: nextLobbyRound(rounds, row.league_season.match_days),
    log: row.log.map(toLogEntry),
  };
}

/** Maps one result (its `data`) of LOBBY_BOARD_TEAMS_SUBSCRIPTION. */
export function toLobbyBoardSeasonTeams(data: unknown): LobbyBoardSeasonTeams {
  const row = (
    data as {
      league_seasons_by_pk?: {
        name: string;
        application_form_id: string | null;
        lobby_boards: PublishedRoundRow[];
        league_teams: TeamRow[];
      } | null;
    }
  )?.league_seasons_by_pk;
  if (!row) {
    throw new Error("No such season");
  }
  const takesApplications = row.application_form_id !== null;
  const reviews = new Map(
    takesApplications
      ? toReviewRows(row.league_teams).map((review) => [review.teamId, review])
      : [],
  );
  const published = publishedLobbies(row.lobby_boards);
  return {
    seasonName: row.name,
    takesApplications,
    teams: row.league_teams.map((team) =>
      toTeam(team, reviews.get(team.id) ?? null, published.get(team.id) ?? []),
    ),
  };
}

/**
 * Nhost access for the lobby board. Every value goes through gqlLiteral,
 * since these queries run with the admin secret. Each write is one GraphQL
 * mutation, which Hasura runs as one transaction, so a move and its log entry
 * are saved together or not at all. A write touches the board's row first, so
 * writes to one board take turns. Who may call what is decided by
 * LobbyBoardService, not here.
 */
export class LobbyBoardRepository {
  constructor(private db: DB) {}

  /** Every team that signed up for the season, dropped ones included. Null when there's no such season. */
  async getSeasonTeams(
    seasonId: string,
  ): Promise<LobbyBoardSeasonTeams | null> {
    const result = (await this.db.customQuery(`
      query GetLobbyBoardTeams {${SEASON_TEAMS.replace("$seasonId", () => gqlLiteral(seasonId))}
      }
    `)) as unknown as { league_seasons_by_pk: object | null };
    return result.league_seasons_by_pk ? toLobbyBoardSeasonTeams(result) : null;
  }

  async getTeam(teamId: string): Promise<BoardTeamRef | null> {
    const result = (await this.db.customQuery(`
      query GetLobbyBoardTeam {
        league_teams_by_pk(id: ${gqlLiteral(teamId)}) {
          id season_id team_name status
          application { review_status }
          league_season { application_form_id }
        }
      }
    `)) as unknown as {
      league_teams_by_pk: {
        id: string;
        season_id: string;
        team_name: string;
        status: string;
        application: { review_status: ApplicationReviewStatus } | null;
        league_season: { application_form_id: string | null };
      } | null;
    };
    const team = result.league_teams_by_pk;
    return team
      ? {
          teamId: team.id,
          seasonId: team.season_id,
          teamName: team.team_name,
          teamStatus: team.status,
          reviewStatus:
            team.league_season.application_form_id === null
              ? null
              : (team.application?.review_status ?? null),
        }
      : null;
  }

  /** The season's rounds, in order, and the placement days in its schedule. */
  async getRounds(
    seasonId: string,
  ): Promise<{ rounds: LobbyRound[]; placementDays: PlacementDay[] }> {
    const result = (await this.db.customQuery(`
      query GetLobbyRounds {
        league_seasons_by_pk(id: ${gqlLiteral(seasonId)}) { ${ROUNDS} }
      }
    `)) as unknown as {
      league_seasons_by_pk: {
        lobby_boards: RoundRow[];
        match_days: PlacementDay[];
      } | null;
    };
    const season = result.league_seasons_by_pk;
    return {
      rounds: season?.lobby_boards.map(toRound) ?? [],
      placementDays: season?.match_days ?? [],
    };
  }

  /** Which of these match days have a round on the lobby board. */
  async matchDaysWithRounds(matchDayIds: string[]): Promise<string[]> {
    const result = (await this.db.customQuery(`
      query GetMatchDayRounds {
        league_lobby_boards(
          where: { match_day_id: { _in: ${gqlLiteral(matchDayIds)} } }
        ) { match_day_id }
      }
    `)) as unknown as { league_lobby_boards: { match_day_id: string }[] };
    return result.league_lobby_boards.map((row) => row.match_day_id);
  }

  /**
   * Makes a round with its lobbies, their teams and the log entry, in one
   * nested insert, so the database makes every id. Returns the board's id;
   * null when the season already has that round (someone else started it
   * first).
   */
  async createRound(
    round: NewRound,
    actor: BoardActor,
    now: Date,
    log: LogWrite,
  ): Promise<string | null> {
    const stamp = now.toISOString();
    const board = {
      season_id: round.seasonId,
      round: round.round,
      kind: round.kind,
      match_day_id: round.matchDayId,
      lobbies: {
        data: round.lobbies.map(({ teams, ...lobby }) => ({
          ...lobbyFields(lobby),
          placements: {
            data: teams.map(({ teamId, rank }) => ({
              team_id: teamId,
              rank,
              ...placedBy(actor, stamp),
            })),
          },
        })),
      },
      log: { data: [logFields(actor, log)] },
    };
    try {
      const result = (await this.db.customQuery(`
        mutation CreateLobbyRound {
          board: insert_league_lobby_boards_one(object: ${gqlLiteral(board)}) { id }
        }
      `)) as unknown as { board: { id: string } };
      return result.board.id;
    } catch (err) {
      if (
        violates(err, "league_lobby_boards_season_id_round_key") ||
        violates(err, "league_lobby_boards_match_day_id_key") ||
        violates(err, "league_lobby_boards_one_divisions_round")
      ) {
        return null;
      }
      throw err;
    }
  }

  async getBoard(boardId: string): Promise<LobbyBoardState | null> {
    const result = (await this.db.customQuery(`
      query GetLobbyBoard {
        league_lobby_boards_by_pk(id: ${gqlLiteral(boardId)}) { ${BOARD_FIELDS} }
      }
    `)) as unknown as { league_lobby_boards_by_pk: BoardRow | null };
    const board = result.league_lobby_boards_by_pk;
    return board ? toBoard(board) : null;
  }

  /** The board with its season's rounds and its latest log entries. */
  async getLiveBoard(boardId: string): Promise<LobbyBoardLive> {
    return toLobbyBoardLive(
      await this.db.customQuery(`
        query GetLiveLobbyBoard {${LIVE_BOARD.replace("$boardId", () => gqlLiteral(boardId))}
        }
      `),
    );
  }

  /** One log entry, and whether it has already been undone. */
  async getLogEntry(
    id: string,
  ): Promise<
    (LobbyBoardLogEntry & { boardId: string; undone: boolean }) | null
  > {
    const result = (await this.db.customQuery(`
      query GetLobbyBoardLogEntry {
        league_lobby_board_log_by_pk(id: ${gqlLiteral(id)}) { ${LOG_FIELDS} board_id }
        league_lobby_board_log(where: { undoes_id: { _eq: ${gqlLiteral(id)} } }, limit: 1) { id }
      }
    `)) as unknown as {
      league_lobby_board_log_by_pk: (LogRow & { board_id: string }) | null;
      league_lobby_board_log: { id: string }[];
    };
    const row = result.league_lobby_board_log_by_pk;
    return row
      ? {
          ...toLogEntry(row),
          boardId: row.board_id,
          undone: result.league_lobby_board_log.length > 0,
        }
      : null;
  }

  /**
   * Takes the claim on a team unless someone else holds a live one, in one
   * statement (an upsert that only overwrites an expired claim or the
   * actor's own). Returns the claim as it stands afterwards: the actor's
   * when it was taken, otherwise the other holder's.
   */
  async claimTeam(
    boardId: string,
    teamId: string,
    actor: BoardActor,
    now: Date,
    expiresAt: Date,
  ): Promise<LobbyClaim> {
    const result = (await this.db.customQuery(`
      mutation ClaimLobbyTeam {
        insert_league_lobby_claims_one(
          object: {
            board_id: ${gqlLiteral(boardId)}
            team_id: ${gqlLiteral(teamId)}
            claimed_by_discord_id: ${gqlLiteral(actor.discordId)}
            claimed_by_name: ${gqlLiteral(actor.name)}
            expires_at: ${gqlLiteral(expiresAt.toISOString())}
          }
          on_conflict: {
            constraint: league_lobby_claims_pkey
            update_columns: [claimed_by_discord_id, claimed_by_name, expires_at]
            where: {
              _or: [
                { expires_at: { _lte: ${gqlLiteral(now.toISOString())} } }
                { claimed_by_discord_id: { _eq: ${gqlLiteral(actor.discordId)} } }
              ]
            }
          }
        ) { team_id claimed_by_discord_id claimed_by_name expires_at }
      }
    `)) as unknown as { insert_league_lobby_claims_one: ClaimRow | null };
    if (result.insert_league_lobby_claims_one) {
      return toClaim(result.insert_league_lobby_claims_one);
    }
    const held = (await this.db.customQuery(`
      query GetLobbyClaim {
        league_lobby_claims_by_pk(
          board_id: ${gqlLiteral(boardId)}
          team_id: ${gqlLiteral(teamId)}
        ) {
          team_id claimed_by_discord_id claimed_by_name expires_at
        }
      }
    `)) as unknown as { league_lobby_claims_by_pk: ClaimRow | null };
    if (!held.league_lobby_claims_by_pk) {
      // Released between the two statements: try once more.
      return this.claimTeam(boardId, teamId, actor, now, expiresAt);
    }
    return toClaim(held.league_lobby_claims_by_pk);
  }

  /** Drops the actor's claim on a team; someone else's is left alone. True when one was dropped. */
  async releaseClaim(
    boardId: string,
    teamId: string,
    discordId: string,
  ): Promise<boolean> {
    const result = (await this.db.customQuery(`
      mutation ReleaseLobbyClaim {
        delete_league_lobby_claims(
          where: {
            board_id: { _eq: ${gqlLiteral(boardId)} }
            team_id: { _eq: ${gqlLiteral(teamId)} }
            claimed_by_discord_id: { _eq: ${gqlLiteral(discordId)} }
          }
        ) { affected_rows }
      }
    `)) as unknown as {
      delete_league_lobby_claims: { affected_rows: number };
    };
    return result.delete_league_lobby_claims.affected_rows > 0;
  }

  /**
   * Saves a move: the placements written (the moved team, plus its lobby
   * renumbered if it ran out of room between ranks), or the team taken off
   * the board; the mover's claim released; and the log entry. Returns the log
   * entry's id; null, with nothing written, when the board has changed since
   * it was read or someone else holds the team.
   */
  async writeMove(
    board: BoardRead,
    actor: BoardActor,
    now: Date,
    change: {
      upserts: PlacementWrite[];
      removeTeamId: string | null;
      releaseTeamId: string;
    },
    log: LogWrite,
  ): Promise<string | null> {
    const boardId = gqlLiteral(board.boardId);
    const remove = change.removeTeamId
      ? `remove: delete_league_lobby_placements(
          where: {
            board_id: { _eq: ${boardId} }
            team_id: { _eq: ${gqlLiteral(change.removeTeamId)} }
          }
        ) { affected_rows }`
      : "";
    const stamp = now.toISOString();
    const result = await this.changeBoard(
      board,
      { updated_at: stamp },
      `${unchanged(board)} ${notHeldByOthers(actor, now, change.releaseTeamId)}`,
      `${remove}
      ${upsertPlacements(board.boardId, change.upserts, actor, stamp)}
      release: delete_league_lobby_claims(
        where: {
          board_id: { _eq: ${boardId} }
          team_id: { _eq: ${gqlLiteral(change.releaseTeamId)} }
          claimed_by_discord_id: { _eq: ${gqlLiteral(actor.discordId)} }
        }
      ) { affected_rows }`,
      logFields(actor, log),
    );
    return result && result.log.id;
  }

  /**
   * Saves a seeded board. False, with nothing written, when the board has
   * changed since it was read or someone else holds a team.
   */
  async writeSeed(
    board: BoardRead,
    actor: BoardActor,
    now: Date,
    placements: PlacementWrite[],
    log: LogWrite,
  ): Promise<boolean> {
    const stamp = now.toISOString();
    const result = await this.changeBoard(
      board,
      { updated_at: stamp },
      `${unchanged(board)} ${notHeldByOthers(actor, now)}`,
      upsertPlacements(board.boardId, placements, actor, stamp),
      logFields(actor, log),
    );
    return result !== null;
  }

  /**
   * Adds, changes and removes lobbies, with the log entry. A change writes
   * only the fields it names. Returns the added lobbies, with the ids the
   * database gave them; null, with nothing written, when the board has
   * changed since it was read.
   */
  async writeLobbies(
    board: BoardRead,
    actor: BoardActor,
    now: Date,
    change: LobbyChanges,
    log: LogWrite,
  ): Promise<BoardLobby[] | null> {
    const { boardId } = board;
    const remove = change.removeIds.length
      ? `remove: delete_league_lobby_board_lobbies(
          where: {
            board_id: { _eq: ${gqlLiteral(boardId)} }
            id: { _in: ${gqlLiteral(change.removeIds)} }
          }
        ) { affected_rows }`
      : "";
    const add = change.add.length
      ? `add: insert_league_lobby_board_lobbies(
          objects: ${gqlLiteral(change.add.map((lobby) => ({ board_id: boardId, ...lobbyFields(lobby) })))}
        ) { returning { id rank name division } }`
      : "";
    const edits = change.edit.map(
      (
        { lobbyId, ...fields },
        i,
      ) => `edit${i}: update_league_lobby_board_lobbies(
          where: {
            board_id: { _eq: ${gqlLiteral(boardId)} }
            id: { _eq: ${gqlLiteral(lobbyId)} }
          }
          _set: ${gqlLiteral(fields)}
        ) { affected_rows }`,
    );
    const result = await this.changeBoard<{ add?: { returning: LobbyRow[] } }>(
      board,
      { updated_at: now.toISOString() },
      unchanged(board),
      [remove, add, ...edits].join("\n"),
      logFields(actor, log),
    );
    return result && (result.add?.returning ?? []).map(toLobby);
  }

  /**
   * Publishes or reopens the board, only if its status is still the one read,
   * with the log entry. A database trigger saves the publish record. Clears
   * claims (nobody can move a team on a published board). Returns false when
   * the status had changed, e.g. two admins publishing at once.
   */
  async setStatus(
    board: BoardRef & Pick<LobbyBoardState, "status">,
    actor: BoardActor,
    now: Date,
    to: LobbyBoardStatus,
    log: LogWrite,
  ): Promise<boolean> {
    const stamp = now.toISOString();
    const published = to === "published";
    const result = await this.changeBoard(
      board,
      {
        status: to,
        updated_at: stamp,
        published_at: published ? stamp : null,
        published_by_discord_id: published ? actor.discordId : null,
        published_by_name: published ? actor.name : null,
      },
      `status: { _eq: ${gqlLiteral(board.status)} }`,
      `claims: delete_league_lobby_claims(
        where: { board_id: { _eq: ${gqlLiteral(board.boardId)} } }
      ) { affected_rows }`,
      logFields(actor, log),
    );
    return result !== null;
  }

  /**
   * Sets a board's columns only if it still matches `where`, with a log entry
   * and `writes` (mutation fields), in one transaction. Null, with nothing
   * written, when it no longer matches.
   *
   * It's written as a log entry with its board nested in it, as an upsert of
   * a board that exists: Hasura refuses the whole mutation when the board's
   * `where` doesn't match, which a plain update doesn't.
   */
  private async changeBoard<T = unknown>(
    board: BoardRef,
    set: { [key: string]: GqlInput },
    where: string,
    writes: string,
    log: { [key: string]: GqlInput },
  ): Promise<(T & { log: { id: string } }) | null> {
    const row = {
      id: board.boardId,
      season_id: board.seasonId,
      round: board.round,
      kind: board.kind,
      match_day_id: board.matchDayId,
      ...set,
    };
    const entry = Object.entries(log).map(
      ([column, value]) => `${column}: ${gqlLiteral(value)}`,
    );
    try {
      return (await this.db.customQuery(`
        mutation ChangeLobbyBoard {
          log: insert_league_lobby_board_log_one(object: {
            ${entry.join("\n")}
            board: {
              data: ${gqlLiteral(row)}
              on_conflict: {
                constraint: league_lobby_boards_pkey
                update_columns: [${Object.keys(set).join(", ")}]
                where: { ${where} }
              }
            }
          }) { id }
          ${writes}
        }
      `)) as unknown as T & { log: { id: string } };
    } catch (err) {
      if (
        violates(err, "cannot proceed to insert object relation") &&
        violates(err, "affects zero rows")
      ) {
        return null;
      }
      throw err;
    }
  }

  /**
   * The lobby a team is in by the publish records: the latest record of each
   * round is what counts for that round, and the latest round with the team
   * in it wins, by round order and not by when it was published.
   */
  async getTeamDivision(teamId: string): Promise<TeamLobbyDivision | null> {
    const result = (await this.db.customQuery(`
      query GetTeamLobbyDivision {
        league_teams_by_pk(id: ${gqlLiteral(teamId)}) {
          league_season {
            lobby_boards(order_by: { match_day: { number: desc_nulls_first } }) {
              kind match_day { number }
              publications(order_by: { published_at: desc }, limit: 1) {
                published_at
                teams(where: { team_id: { _eq: ${gqlLiteral(teamId)} } }) { lobby_name division }
              }
            }
          }
        }
      }
    `)) as unknown as {
      league_teams_by_pk: {
        league_season: {
          lobby_boards: {
            kind: LobbyRoundKind;
            match_day: { number: number } | null;
            publications: {
              published_at: string;
              teams: { lobby_name: string; division: LeagueDivisionName }[];
            }[];
          }[];
        };
      } | null;
    };
    const boards = result.league_teams_by_pk?.league_season.lobby_boards ?? [];
    for (const { kind, match_day, publications } of boards) {
      const team = publications[0]?.teams[0];
      if (team) {
        return {
          division: team.division,
          lobbyName: team.lobby_name,
          kind,
          roundLabel: roundLabel(kind, match_day?.number ?? null),
          publishedAt: publications[0].published_at,
        };
      }
    }
    return null;
  }

  /** Whether any publish record has the team in it. A team is in one season, so this is per season. */
  async hasBeenPlaced(teamId: string): Promise<boolean> {
    const result = (await this.db.customQuery(`
      query HasTeamBeenPlaced {
        league_lobby_publication_teams(
          where: { team_id: { _eq: ${gqlLiteral(teamId)} } }
          limit: 1
        ) { team_id }
      }
    `)) as unknown as {
      league_lobby_publication_teams: { team_id: string }[];
    };
    return result.league_lobby_publication_teams.length > 0;
  }
}

/** Whether a write failed with this in its message, e.g. a constraint's name. */
export function violates(err: unknown, constraint: string): boolean {
  return err instanceof Error && err.message.includes(constraint);
}

function upsertPlacements(
  boardId: string,
  placements: PlacementWrite[],
  actor: BoardActor,
  stamp: string,
): string {
  return placements.length
    ? `upsert: insert_league_lobby_placements(
        objects: ${gqlLiteral(placements.map((p) => placementObject(boardId, p, actor, stamp)))}
        on_conflict: {
          constraint: league_lobby_placements_pkey
          update_columns: [lobby_id, rank, placed_by_discord_id, placed_by_name, updated_at]
        }
      ) { affected_rows }`
    : "";
}

function placementObject(
  boardId: string,
  placement: PlacementWrite,
  actor: BoardActor,
  stamp: string,
): { [key: string]: GqlInput } {
  return {
    board_id: boardId,
    team_id: placement.teamId,
    lobby_id: placement.lobbyId,
    rank: placement.rank,
    ...placedBy(actor, stamp),
  };
}

function placedBy(actor: BoardActor, stamp: string) {
  return {
    placed_by_discord_id: actor.discordId,
    placed_by_name: actor.name,
    updated_at: stamp,
  };
}

/** A new lobby's columns, without the board (for a nested insert). */
function lobbyFields(lobby: NewLobby): { [key: string]: GqlInput } {
  return {
    rank: lobby.rank,
    name: lobby.name,
    division: lobby.division,
  };
}

/** Matches a board nothing has written to since it was read: every write sets its updated_at. */
function unchanged(board: BoardRead): string {
  return `updated_at: { _eq: ${gqlLiteral(board.updatedAt)} }`;
}

/** Matches a board where nobody else is holding the team, or any team. */
function notHeldByOthers(
  actor: BoardActor,
  now: Date,
  teamId?: string,
): string {
  const team = teamId ? `team_id: { _eq: ${gqlLiteral(teamId)} }` : "";
  return `_not: { claims: {
    ${team}
    claimed_by_discord_id: { _neq: ${gqlLiteral(actor.discordId)} }
    expires_at: { _gt: ${gqlLiteral(now.toISOString())} }
  } }`;
}

/** A log entry's columns, without the board (for a nested insert). */
function logFields(
  actor: BoardActor,
  log: LogWrite,
): { [key: string]: GqlInput } {
  return {
    action: log.action,
    team_id: log.teamId ?? null,
    team_name: log.teamName ?? null,
    from_lobby_id: log.fromLobbyId ?? null,
    from_lobby_name: log.fromLobbyName ?? null,
    from_rank: log.fromRank ?? null,
    to_lobby_id: log.toLobbyId ?? null,
    to_lobby_name: log.toLobbyName ?? null,
    to_rank: log.toRank ?? null,
    details: log.details ?? null,
    undoes_id: log.undoesId ?? null,
    actor_discord_id: actor.discordId,
    actor_name: actor.name,
  };
}

function toRound(row: RoundRow): LobbyRound {
  return {
    boardId: row.id,
    round: row.round,
    kind: row.kind,
    matchDayId: row.match_day_id,
    label: roundLabel(row.kind, row.match_day?.number ?? null),
    status: row.status,
  };
}

function toBoard(row: BoardRow): LobbyBoardState {
  return {
    ...toRound(row),
    seasonId: row.season_id,
    publishedAt: row.published_at,
    publishedByName: row.published_by_name,
    updatedAt: row.updated_at,
    lobbies: sortLobbies(row.lobbies.map(toLobby)),
    placements: row.placements.map(toPlacement),
    claims: row.claims.map(toClaim),
  };
}

function toLobby(row: LobbyRow): BoardLobby {
  return {
    lobbyId: row.id,
    rank: Number(row.rank),
    name: row.name,
    division: row.division,
  };
}

function toPlacement(row: PlacementRow): LobbyPlacement {
  return {
    teamId: row.team_id,
    lobbyId: row.lobby_id,
    rank: Number(row.rank),
    placedByName: row.placed_by_name,
    updatedAt: row.updated_at,
  };
}

function toClaim(row: ClaimRow): LobbyClaim {
  return {
    teamId: row.team_id,
    claimedByDiscordId: row.claimed_by_discord_id,
    claimedByName: row.claimed_by_name,
    expiresAt: row.expires_at,
  };
}

function toLogEntry(row: LogRow): LobbyBoardLogEntry {
  return {
    id: row.id,
    action: row.action,
    teamId: row.team_id,
    teamName: row.team_name,
    fromLobbyId: row.from_lobby_id,
    fromLobbyName: row.from_lobby_name,
    fromRank: row.from_rank === null ? null : Number(row.from_rank),
    toLobbyId: row.to_lobby_id,
    toLobbyName: row.to_lobby_name,
    toRank: row.to_rank === null ? null : Number(row.to_rank),
    details: row.details,
    undoesId: row.undoes_id,
    actorDiscordId: row.actor_discord_id,
    actorName: row.actor_name,
    createdAt: row.created_at,
  };
}

function toNumber(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function toDivision(name: string | null): VesaDivision {
  return VesaDivision[name as keyof typeof VesaDivision] ?? VesaDivision.None;
}

/** Each team's lobbies in the published rounds, in the order the rounds are given. */
function publishedLobbies(
  rounds: PublishedRoundRow[],
): Map<string, PublishedLobby[]> {
  const byTeam = new Map<string, PublishedLobby[]>();
  for (const row of rounds) {
    const { boardId, kind, label } = toRound(row);
    for (const team of row.publications[0]?.teams ?? []) {
      const lobbies = byTeam.get(team.team_id) ?? [];
      lobbies.push({
        boardId,
        kind,
        label,
        lobbyId: team.lobby_id,
        lobbyName: team.lobby_name,
        division: team.division,
      });
      byTeam.set(team.team_id, lobbies);
    }
  }
  return byTeam;
}

function toTeam(
  row: TeamRow,
  review: ReviewBoardRow | null,
  published: PublishedLobby[],
): LobbyBoardTeam {
  const players = row.league_team_players.map((member) => ({
    playerId: member.player.id,
    displayName: member.player.display_name,
    discordId: member.player.discord_id,
    elo: toNumber(member.player.elo),
    apexRank: member.apex_rank,
    platform: member.platform,
    prevSeasonDivision: member.prev_season_division,
    prevSeasonTeamName: member.prev_season_team_name,
    overstatId: member.player.overstat_id,
  }));
  const previousDivisions = players.map((player) =>
    toDivision(player.prevSeasonDivision),
  );
  return {
    teamId: row.id,
    teamName: row.team_name,
    teamStatus: row.status,
    reviewStatus: review?.reviewStatus ?? null,
    affinityScore: review?.vesaAffinityScore ?? null,
    ...combinedElo(players.map((player) => player.elo)),
    averagePreviousDivision: averagePreviousDivision(previousDivisions),
    returningPlayers: countReturningPlayers(previousDivisions),
    players,
    submittedAt: row.submitted_at,
    teamNoDays: row.days_unable_to_play,
    teamCompKnowledge: row.comp_knowledge,
    additionalComments: row.additional_comments ?? "",
    review,
    publishedLobbies: published,
  };
}
