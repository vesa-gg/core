import { DB } from "../db/db";
import { GqlInput, gqlLiteral } from "../db/graphql-literal";
import { ApplicationReviewStatus } from "../models/league-application";
import {
  combinedElo,
  LobbyBoardAction,
  LobbyBoardLogEntry,
  LobbyBoardState,
  LobbyBoardStatus,
  LobbyBoardTeam,
  LobbyClaim,
  LobbyPlacement,
} from "../models/lobby-board";

export interface LobbyBoardSeason {
  id: string;
  name: string;
  applicationFormId: string | null;
}

/** A placement to write: the team's lobby and rank, and who put it there. */
export interface PlacementWrite {
  teamId: string;
  lobby: number;
  rank: number;
}

export interface LogWrite {
  action: LobbyBoardAction;
  teamId?: string | null;
  teamName?: string | null;
  fromLobby?: number | null;
  fromRank?: number | null;
  toLobby?: number | null;
  toRank?: number | null;
  details?: { [key: string]: GqlInput } | null;
  undoesId?: string | null;
}

export interface BoardActor {
  discordId: string;
  name: string;
}

interface PlacementRow {
  team_id: string;
  lobby: number;
  rank: number;
  placed_by_name: string;
  updated_at: string;
}

interface ClaimRow {
  team_id: string;
  claimed_by_discord_id: string;
  claimed_by_name: string;
  expires_at: string;
}

interface BoardRow {
  season_id: string;
  lobby_count: number;
  status: LobbyBoardStatus;
  published_at: string | null;
  published_by_name: string | null;
  updated_at: string;
  placements: PlacementRow[];
  claims: ClaimRow[];
}

interface LogRow {
  id: string;
  action: LobbyBoardAction;
  team_id: string | null;
  team_name: string | null;
  from_lobby: number | null;
  from_rank: number | null;
  to_lobby: number | null;
  to_rank: number | null;
  details: Record<string, unknown> | null;
  undoes_id: string | null;
  actor_discord_id: string;
  actor_name: string;
  created_at: string;
}

interface TeamRow {
  id: string;
  team_name: string;
  status: string;
  submitted_at: string;
  application: {
    review_status: ApplicationReviewStatus;
    vesa_affinity_score: number | string | null;
  } | null;
  league_team_players: {
    slot: number;
    elo: number | string | null;
    apex_rank: string | null;
    platform: string | null;
    prev_season_division: string | null;
    player: {
      id: string;
      display_name: string;
      discord_id: string;
      elo: number | string | null;
    };
  }[];
}

const BOARD_FIELDS = `
  season_id lobby_count status published_at published_by_name updated_at
  placements { team_id lobby rank placed_by_name updated_at }
  claims { team_id claimed_by_discord_id claimed_by_name expires_at }
`;

const LOG_FIELDS = `
  id action team_id team_name from_lobby from_rank to_lobby to_rank details
  undoes_id actor_discord_id actor_name created_at
`;

/**
 * Nhost access for the lobby sorting board. Every value goes through
 * gqlLiteral, since these queries run with the admin secret. Each write is
 * one GraphQL mutation, which Hasura runs as one transaction, so a move and
 * its log entry are saved together or not at all. Who may call what is
 * decided by LobbyBoardService, not here.
 */
export class LobbyBoardRepository {
  constructor(private db: DB) {}

  async getSeason(seasonId: string): Promise<LobbyBoardSeason | null> {
    const result = (await this.db.customQuery(`
      query GetLobbyBoardSeason {
        league_seasons_by_pk(id: ${gqlLiteral(seasonId)}) { id name application_form_id }
      }
    `)) as unknown as {
      league_seasons_by_pk: {
        id: string;
        name: string;
        application_form_id: string | null;
      } | null;
    };
    const season = result.league_seasons_by_pk;
    return season
      ? {
          id: season.id,
          name: season.name,
          applicationFormId: season.application_form_id,
        }
      : null;
  }

  /** Every team that signed up for the season, dropped ones included. */
  async getTeams(
    seasonId: string,
    requiresAcceptance: boolean,
  ): Promise<LobbyBoardTeam[]> {
    const result = (await this.db.customQuery(`
      query GetLobbyBoardTeams {
        league_teams(
          where: { season_id: { _eq: ${gqlLiteral(seasonId)} } }
          order_by: { submitted_at: asc }
        ) {
          id team_name status submitted_at
          application { review_status vesa_affinity_score }
          league_team_players(order_by: { slot: asc }) {
            slot elo apex_rank platform prev_season_division
            player { id display_name discord_id elo }
          }
        }
      }
    `)) as unknown as { league_teams: TeamRow[] };
    return result.league_teams.map((row) => toTeam(row, requiresAcceptance));
  }

  async getTeam(
    teamId: string,
  ): Promise<{ teamId: string; seasonId: string; teamName: string } | null> {
    const result = (await this.db.customQuery(`
      query GetLobbyBoardTeam {
        league_teams_by_pk(id: ${gqlLiteral(teamId)}) { id season_id team_name }
      }
    `)) as unknown as {
      league_teams_by_pk: {
        id: string;
        season_id: string;
        team_name: string;
      } | null;
    };
    const team = result.league_teams_by_pk;
    return team
      ? { teamId: team.id, seasonId: team.season_id, teamName: team.team_name }
      : null;
  }

  /** Makes the season's board if it has none; an existing board is left alone. */
  async ensureBoard(seasonId: string, lobbyCount: number): Promise<void> {
    await this.db.customQuery(`
      mutation EnsureLobbyBoard {
        insert_league_lobby_boards_one(
          object: {
            season_id: ${gqlLiteral(seasonId)}
            lobby_count: ${gqlLiteral(lobbyCount)}
          }
          on_conflict: { constraint: league_lobby_boards_pkey, update_columns: [] }
        ) { season_id }
      }
    `);
  }

  async getBoard(seasonId: string): Promise<LobbyBoardState | null> {
    const result = (await this.db.customQuery(`
      query GetLobbyBoard {
        league_lobby_boards_by_pk(season_id: ${gqlLiteral(seasonId)}) { ${BOARD_FIELDS} }
      }
    `)) as unknown as { league_lobby_boards_by_pk: BoardRow | null };
    const board = result.league_lobby_boards_by_pk;
    return board ? toBoard(board) : null;
  }

  /** Newest first. */
  async getLog(seasonId: string, limit: number): Promise<LobbyBoardLogEntry[]> {
    const result = (await this.db.customQuery(`
      query GetLobbyBoardLog {
        league_lobby_board_log(
          where: { season_id: { _eq: ${gqlLiteral(seasonId)} } }
          order_by: { created_at: desc }
          limit: ${gqlLiteral(limit)}
        ) { ${LOG_FIELDS} }
      }
    `)) as unknown as { league_lobby_board_log: LogRow[] };
    return result.league_lobby_board_log.map(toLogEntry);
  }

  async getLogEntry(
    id: string,
  ): Promise<(LobbyBoardLogEntry & { seasonId: string }) | null> {
    const result = (await this.db.customQuery(`
      query GetLobbyBoardLogEntry {
        league_lobby_board_log_by_pk(id: ${gqlLiteral(id)}) { ${LOG_FIELDS} season_id }
      }
    `)) as unknown as {
      league_lobby_board_log_by_pk: (LogRow & { season_id: string }) | null;
    };
    const row = result.league_lobby_board_log_by_pk;
    return row ? { ...toLogEntry(row), seasonId: row.season_id } : null;
  }

  /** Whether a log entry has already been undone. */
  async isUndone(logId: string): Promise<boolean> {
    const result = (await this.db.customQuery(`
      query IsLobbyBoardLogUndone {
        league_lobby_board_log(
          where: { undoes_id: { _eq: ${gqlLiteral(logId)} } }
          limit: 1
        ) { id }
      }
    `)) as unknown as { league_lobby_board_log: { id: string }[] };
    return result.league_lobby_board_log.length > 0;
  }

  /**
   * Takes the claim on a team unless someone else holds a live one, in one
   * statement (an upsert that only overwrites an expired claim or the
   * actor's own). Returns the claim as it stands afterwards: the actor's
   * when it was taken, otherwise the other holder's.
   */
  async claimTeam(
    seasonId: string,
    teamId: string,
    actor: BoardActor,
    now: Date,
    expiresAt: Date,
  ): Promise<LobbyClaim> {
    const result = (await this.db.customQuery(`
      mutation ClaimLobbyTeam {
        insert_league_lobby_claims_one(
          object: {
            team_id: ${gqlLiteral(teamId)}
            season_id: ${gqlLiteral(seasonId)}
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
        league_lobby_claims_by_pk(team_id: ${gqlLiteral(teamId)}) {
          team_id claimed_by_discord_id claimed_by_name expires_at
        }
      }
    `)) as unknown as { league_lobby_claims_by_pk: ClaimRow | null };
    if (!held.league_lobby_claims_by_pk) {
      // Released between the two statements: try once more.
      return this.claimTeam(seasonId, teamId, actor, now, expiresAt);
    }
    return toClaim(held.league_lobby_claims_by_pk);
  }

  /** Drops the actor's claim on a team; someone else's is left alone. True when one was dropped. */
  async releaseClaim(teamId: string, discordId: string): Promise<boolean> {
    const result = (await this.db.customQuery(`
      mutation ReleaseLobbyClaim {
        delete_league_lobby_claims(
          where: {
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
   * the board; the mover's claim released; and the log entry. One
   * transaction. Returns the log entry's id.
   */
  async writeMove(
    seasonId: string,
    actor: BoardActor,
    now: Date,
    change: {
      upserts: PlacementWrite[];
      removeTeamId: string | null;
      releaseTeamId: string;
    },
    log: LogWrite,
  ): Promise<string> {
    const stamp = now.toISOString();
    const upsert =
      change.upserts.length > 0
        ? `upsert: insert_league_lobby_placements(
            objects: ${gqlLiteral(change.upserts.map((p) => placementObject(seasonId, p, actor, stamp)))}
            on_conflict: {
              constraint: league_lobby_placements_pkey
              update_columns: [lobby, rank, placed_by_discord_id, placed_by_name, updated_at]
            }
          ) { affected_rows }`
        : "";
    const remove = change.removeTeamId
      ? `remove: delete_league_lobby_placements(
          where: { team_id: { _eq: ${gqlLiteral(change.removeTeamId)} } }
        ) { affected_rows }`
      : "";
    const result = (await this.db.customQuery(`
      mutation WriteLobbyMove {
        ${remove}
        ${upsert}
        release: delete_league_lobby_claims(
          where: {
            team_id: { _eq: ${gqlLiteral(change.releaseTeamId)} }
            claimed_by_discord_id: { _eq: ${gqlLiteral(actor.discordId)} }
          }
        ) { affected_rows }
        ${touchBoard(seasonId, stamp)}
        ${insertLog(seasonId, actor, log)}
      }
    `)) as unknown as { log: { id: string } };
    return result.log.id;
  }

  /** Replaces every placement on the board (seeding). One transaction. */
  async replacePlacements(
    seasonId: string,
    actor: BoardActor,
    now: Date,
    placements: PlacementWrite[],
    lobbyCount: number,
    log: LogWrite,
  ): Promise<string> {
    const stamp = now.toISOString();
    const insert =
      placements.length > 0
        ? `insert: insert_league_lobby_placements(
            objects: ${gqlLiteral(placements.map((p) => placementObject(seasonId, p, actor, stamp)))}
          ) { affected_rows }`
        : "";
    const result = (await this.db.customQuery(`
      mutation SeedLobbyBoard {
        clear: delete_league_lobby_placements(
          where: { season_id: { _eq: ${gqlLiteral(seasonId)} } }
        ) { affected_rows }
        ${insert}
        board: update_league_lobby_boards_by_pk(
          pk_columns: { season_id: ${gqlLiteral(seasonId)} }
          _set: { lobby_count: ${gqlLiteral(lobbyCount)}, updated_at: ${gqlLiteral(stamp)} }
        ) { season_id }
        ${insertLog(seasonId, actor, log)}
      }
    `)) as unknown as { log: { id: string } };
    return result.log.id;
  }

  async setLobbyCount(
    seasonId: string,
    actor: BoardActor,
    now: Date,
    lobbyCount: number,
    log: LogWrite,
  ): Promise<void> {
    await this.db.customQuery(`
      mutation SetLobbyCount {
        board: update_league_lobby_boards_by_pk(
          pk_columns: { season_id: ${gqlLiteral(seasonId)} }
          _set: { lobby_count: ${gqlLiteral(lobbyCount)}, updated_at: ${gqlLiteral(now.toISOString())} }
        ) { season_id }
        ${insertLog(seasonId, actor, log)}
      }
    `);
  }

  /**
   * Publishes or reopens the board, only if it is still in `from`. Clears
   * claims (nobody can move a team on a published board). Returns false when
   * the board was no longer in `from`, e.g. two admins publishing at once.
   */
  async setStatus(
    seasonId: string,
    actor: BoardActor,
    now: Date,
    from: LobbyBoardStatus,
    to: LobbyBoardStatus,
    log: LogWrite,
  ): Promise<boolean> {
    const stamp = now.toISOString();
    const published =
      to === "published"
        ? `published_at: ${gqlLiteral(stamp)}
           published_by_discord_id: ${gqlLiteral(actor.discordId)}
           published_by_name: ${gqlLiteral(actor.name)}`
        : `published_at: null, published_by_discord_id: null, published_by_name: null`;
    const result = (await this.db.customQuery(`
      mutation SetLobbyBoardStatus {
        board: update_league_lobby_boards(
          where: {
            season_id: { _eq: ${gqlLiteral(seasonId)} }
            status: { _eq: ${gqlLiteral(from)} }
          }
          _set: { status: ${gqlLiteral(to)}, updated_at: ${gqlLiteral(stamp)}, ${published} }
        ) { affected_rows }
        claims: delete_league_lobby_claims(
          where: { season_id: { _eq: ${gqlLiteral(seasonId)} } }
        ) { affected_rows }
      }
    `)) as unknown as { board: { affected_rows: number } };
    if (result.board.affected_rows === 0) {
      return false;
    }
    await this.db.customQuery(`
      mutation LogLobbyBoardStatus {
        ${insertLog(seasonId, actor, log)}
      }
    `);
    return true;
  }

  /** Lets a Nhost user read boards through Hasura until `expiresAt`. */
  async grantViewer(userId: string, expiresAt: Date): Promise<void> {
    await this.db.customQuery(`
      mutation GrantLobbyBoardViewer {
        insert_league_lobby_board_viewers_one(
          object: {
            user_id: ${gqlLiteral(userId)}
            expires_at: ${gqlLiteral(expiresAt.toISOString())}
          }
          on_conflict: {
            constraint: league_lobby_board_viewers_pkey
            update_columns: [expires_at]
          }
        ) { user_id }
      }
    `);
  }
}

function placementObject(
  seasonId: string,
  placement: PlacementWrite,
  actor: BoardActor,
  stamp: string,
): { [key: string]: GqlInput } {
  return {
    team_id: placement.teamId,
    season_id: seasonId,
    lobby: placement.lobby,
    rank: placement.rank,
    placed_by_discord_id: actor.discordId,
    placed_by_name: actor.name,
    updated_at: stamp,
  };
}

function touchBoard(seasonId: string, stamp: string): string {
  return `board: update_league_lobby_boards_by_pk(
    pk_columns: { season_id: ${gqlLiteral(seasonId)} }
    _set: { updated_at: ${gqlLiteral(stamp)} }
  ) { season_id }`;
}

function insertLog(seasonId: string, actor: BoardActor, log: LogWrite): string {
  const object: { [key: string]: GqlInput } = {
    season_id: seasonId,
    action: log.action,
    team_id: log.teamId ?? null,
    team_name: log.teamName ?? null,
    from_lobby: log.fromLobby ?? null,
    from_rank: log.fromRank ?? null,
    to_lobby: log.toLobby ?? null,
    to_rank: log.toRank ?? null,
    details: log.details ?? null,
    undoes_id: log.undoesId ?? null,
    actor_discord_id: actor.discordId,
    actor_name: actor.name,
  };
  return `log: insert_league_lobby_board_log_one(object: ${gqlLiteral(object)}) { id }`;
}

function toBoard(row: BoardRow): LobbyBoardState {
  return {
    seasonId: row.season_id,
    lobbyCount: row.lobby_count,
    status: row.status,
    publishedAt: row.published_at,
    publishedByName: row.published_by_name,
    updatedAt: row.updated_at,
    placements: row.placements.map(toPlacement),
    claims: row.claims.map(toClaim),
  };
}

function toPlacement(row: PlacementRow): LobbyPlacement {
  return {
    teamId: row.team_id,
    lobby: row.lobby,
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
    fromLobby: row.from_lobby,
    fromRank: row.from_rank === null ? null : Number(row.from_rank),
    toLobby: row.to_lobby,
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

function toTeam(row: TeamRow, requiresAcceptance: boolean): LobbyBoardTeam {
  const players = row.league_team_players.map((member) => ({
    playerId: member.player.id,
    displayName: member.player.display_name,
    discordId: member.player.discord_id,
    elo: toNumber(member.elo) ?? toNumber(member.player.elo),
    apexRank: member.apex_rank,
    platform: member.platform,
    prevSeasonDivision: member.prev_season_division,
  }));
  const reviewStatus = row.application?.review_status ?? null;
  const dropped = row.status === "dropped";
  return {
    teamId: row.id,
    teamName: row.team_name,
    teamStatus: row.status,
    reviewStatus,
    affinityScore: toNumber(row.application?.vesa_affinity_score),
    eligible: !dropped && (!requiresAcceptance || reviewStatus === "accepted"),
    ...combinedElo(players.map((player) => player.elo)),
    players,
    submittedAt: row.submitted_at,
  };
}
