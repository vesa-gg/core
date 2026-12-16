import { DB } from "../db/db";
import {
  CLAIM_SECONDS,
  claimIsLive,
  DEFAULT_LOBBY_SIZE,
  LobbyBoardLogEntry,
  LobbyBoardState,
  LobbyBoardView,
  LobbyClaim,
  lobbyOrder,
  MAX_LOBBIES,
  placeInLobby,
  seedByElo,
} from "../models/lobby-board";
import {
  BoardActor,
  LobbyBoardRepository,
  PlacementWrite,
} from "../repositories/lobby-board.repository";
import { Actor } from "../types/discord-ref";
import { AuthService } from "./auth";

/** The board can't do that right now (published, someone holds the team, it changed). → 409 */
export class LobbyBoardStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LobbyBoardStateError";
  }
}

/** The request itself is wrong (no such season or team, a lobby out of range). → 400 */
export class LobbyBoardValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LobbyBoardValidationError";
  }
}

export interface MoveTeamInput {
  seasonId: string;
  teamId: string;
  /** 1 is the strongest lobby; null takes the team off the board (unsorted). */
  lobby: number | null;
  /** The team it should follow in that lobby; null for the top. */
  afterTeamId: string | null;
  /** The team it should come before, used when `afterTeamId` has moved away. */
  beforeTeamId?: string | null;
}

export interface MoveResult {
  /** False when the team was already there: nothing was written. */
  moved: boolean;
  logId: string | null;
  lobby: number | null;
  rank: number | null;
}

export interface ClaimResult {
  /** True when the actor now holds the team. */
  held: boolean;
  claim: LobbyClaim;
}

export interface SeedResult {
  /** Teams placed, strongest first, `lobbySize` to a lobby. */
  placed: number;
  /** Placements the seed replaced. */
  replaced: number;
  lobbyCount: number;
  lobbySize: number;
}

export interface LobbyCountResult {
  /** False when the board already had that many lobbies: nothing was written. */
  changed: boolean;
  from: number;
  lobbyCount: number;
}

export interface SeedOptions {
  /** Teams per lobby, 2 to 40. Defaults to 20. */
  lobbySize?: number;
}

/**
 * How long a viewer grant lets a browser read the board through Hasura. An
 * open board page renews it (keepViewing) well before it runs out, so it
 * only lapses for someone who closed the page or lost league_admin.
 */
export const VIEWER_GRANT_HOURS = 4;
const LOG_LIMIT = 50;
const PUBLISHED = "Lobbies are published: reopen the board to change them";

/**
 * The league lobby sorting board. League admins (`league_admin`) sort a
 * season's accepted teams into lobbies by skill, lobby 1 the strongest,
 * several at once:
 *
 * - each placement is its own row (team, lobby, fractional rank), so a move
 *   writes only the team that moved;
 * - a team is claimed while someone drags it, and anyone else's move of a
 *   claimed team is refused until the claim is released or lapses;
 * - the board is a draft until it is published, which freezes it (a
 *   database trigger enforces that too); reopening makes it a draft again.
 *   Publishing and reopening need `manage_seasons` (Head of League);
 * - every change is logged, and a move can be undone while the team is
 *   still where that move put it.
 *
 * Browsers read the board as a Hasura subscription. getBoard grants the
 * caller's Nhost user read access for a few hours (league_lobby_board_viewers),
 * since Hasura can't see Discord roles.
 */
export class LobbyBoardService {
  private repo: LobbyBoardRepository;

  constructor(
    db: DB,
    private authService: AuthService,
    repo?: LobbyBoardRepository,
    private now: () => Date = () => new Date(),
  ) {
    this.repo = repo ?? new LobbyBoardRepository(db);
  }

  /**
   * The whole board for a season, made on first load with enough lobbies
   * for the eligible teams. Pass the caller's Nhost user id as
   * `viewerUserId` to let their browser subscribe to changes.
   */
  async getBoard(
    actor: Actor,
    seasonId: string,
    options: { viewerUserId?: string | null } = {},
  ): Promise<LobbyBoardView> {
    await this.requireAdmin(actor);
    const season = await this.repo.getSeason(seasonId);
    if (!season) {
      throw new LobbyBoardValidationError("No such season");
    }
    const requiresAcceptance = season.applicationFormId !== null;
    const teams = await this.repo.getTeams(seasonId, requiresAcceptance);
    let board = await this.repo.getBoard(seasonId);
    if (!board) {
      const eligible = teams.filter((team) => team.eligible).length;
      await this.repo.ensureBoard(
        seasonId,
        Math.min(
          MAX_LOBBIES,
          Math.max(1, Math.ceil(eligible / DEFAULT_LOBBY_SIZE)),
        ),
      );
      board = await this.repo.getBoard(seasonId);
      if (!board) {
        throw new Error(`Lobby board for season ${seasonId} was not created`);
      }
    }
    let viewerExpiresAt: string | null = null;
    if (options.viewerUserId) {
      viewerExpiresAt = await this.grantViewer(options.viewerUserId);
    }
    const log = await this.repo.getLog(seasonId, LOG_LIMIT);
    return {
      ...board,
      seasonName: season.name,
      requiresAcceptance,
      teams,
      log,
      serverTime: this.now().toISOString(),
      viewerExpiresAt,
    };
  }

  /**
   * Renews the caller's read access to boards for another
   * VIEWER_GRANT_HOURS. The board page calls it while it stays open, so a
   * long sorting session keeps its live updates.
   */
  async keepViewing(
    actor: Actor,
    viewerUserId: string,
  ): Promise<{ viewerExpiresAt: string }> {
    await this.requireAdmin(actor);
    return { viewerExpiresAt: await this.grantViewer(viewerUserId) };
  }

  /**
   * Holds a team while the actor drags it, for CLAIM_SECONDS; claiming again
   * renews it. When someone else holds it, `held` is false and `claim` says
   * who.
   */
  async claimTeam(
    actor: Actor,
    seasonId: string,
    teamId: string,
  ): Promise<ClaimResult> {
    await this.requireAdmin(actor);
    const board = await this.draftBoard(seasonId);
    await this.teamOnSeason(teamId, board.seasonId);
    const now = this.now();
    const claim = await this.repo.claimTeam(
      seasonId,
      teamId,
      boardActor(actor),
      now,
      new Date(now.getTime() + CLAIM_SECONDS * 1000),
    );
    return { held: claim.claimedByDiscordId === actor.id, claim };
  }

  /**
   * Drops the actor's own claim. `released` is false when they held none
   * (it lapsed, or someone else holds the team).
   */
  async releaseTeam(
    actor: Actor,
    seasonId: string,
    teamId: string,
  ): Promise<{ released: boolean }> {
    await this.requireAdmin(actor);
    const team = await this.teamOnSeason(teamId, seasonId);
    return { released: await this.repo.releaseClaim(team.teamId, actor.id) };
  }

  /** Moves a team to a lobby (or off the board) at a position, and releases the actor's claim on it. */
  async moveTeam(actor: Actor, input: MoveTeamInput): Promise<MoveResult> {
    await this.requireAdmin(actor);
    const board = await this.draftBoard(input.seasonId);
    const team = await this.teamOnSeason(input.teamId, board.seasonId);
    if (input.lobby !== null) {
      checkLobby(input.lobby, board.lobbyCount);
    }
    this.refuseIfHeldByOther(board, input.teamId, actor);

    const current =
      board.placements.find((p) => p.teamId === input.teamId) ?? null;
    let upserts: PlacementWrite[] = [];
    let rank: number | null = null;
    if (input.lobby !== null) {
      const lobbyTeams = lobbyOrder(board.placements, input.lobby);
      if (
        current &&
        current.lobby === input.lobby &&
        staysPut(lobbyTeams, input)
      ) {
        return {
          moved: false,
          logId: null,
          lobby: current.lobby,
          rank: current.rank,
        };
      }
      const placed = placeInLobby(
        lobbyTeams,
        input.teamId,
        input.afterTeamId,
        input.beforeTeamId ?? null,
      );
      rank = placed.rank;
      upserts = placed.renumbered
        ? placed.renumbered.map((p) => ({ ...p, lobby: input.lobby! }))
        : [{ teamId: input.teamId, lobby: input.lobby, rank }];
    } else if (!current) {
      return { moved: false, logId: null, lobby: null, rank: null };
    }

    const logId = await this.write(() =>
      this.repo.writeMove(
        board.seasonId,
        boardActor(actor),
        this.now(),
        {
          upserts,
          removeTeamId: input.lobby === null ? input.teamId : null,
          releaseTeamId: input.teamId,
        },
        {
          action: "move",
          teamId: team.teamId,
          teamName: team.teamName,
          fromLobby: current?.lobby ?? null,
          fromRank: current?.rank ?? null,
          toLobby: input.lobby,
          toRank: rank,
        },
      ),
    );
    return { moved: true, logId, lobby: input.lobby, rank };
  }

  /**
   * Puts a move (or an undo) back, if the team is still where it put it.
   * Logged as an "undo" pointing at the entry; an entry can be undone once.
   */
  async undo(
    actor: Actor,
    seasonId: string,
    logId: string,
  ): Promise<MoveResult> {
    await this.requireAdmin(actor);
    const entry = await this.repo.getLogEntry(logId);
    if (!entry || entry.seasonId !== seasonId) {
      throw new LobbyBoardValidationError("No such change on this board");
    }
    if ((entry.action !== "move" && entry.action !== "undo") || !entry.teamId) {
      throw new LobbyBoardValidationError("Only a team's move can be undone");
    }
    const board = await this.draftBoard(seasonId);
    if (await this.repo.isUndone(logId)) {
      throw new LobbyBoardStateError("That change was already undone");
    }
    const current =
      board.placements.find((p) => p.teamId === entry.teamId) ?? null;
    const stillThere =
      (current === null && entry.toLobby === null) ||
      (current !== null &&
        current.lobby === entry.toLobby &&
        current.rank === entry.toRank);
    if (!stillThere) {
      throw new LobbyBoardStateError(
        `${entry.teamName ?? "That team"} has moved since; move it by hand instead`,
      );
    }
    if (entry.fromLobby !== null) {
      checkLobby(entry.fromLobby, board.lobbyCount);
    }
    this.refuseIfHeldByOther(board, entry.teamId, actor);

    const back: PlacementWrite[] =
      entry.fromLobby !== null && entry.fromRank !== null
        ? [
            {
              teamId: entry.teamId,
              lobby: entry.fromLobby,
              rank: entry.fromRank,
            },
          ]
        : [];
    const newLogId = await this.write(() =>
      this.repo.writeMove(
        seasonId,
        boardActor(actor),
        this.now(),
        {
          upserts: back,
          removeTeamId: back.length === 0 ? entry.teamId : null,
          releaseTeamId: entry.teamId!,
        },
        {
          action: "undo",
          teamId: entry.teamId,
          teamName: entry.teamName,
          fromLobby: entry.toLobby,
          fromRank: entry.toRank,
          toLobby: entry.fromLobby,
          toRank: entry.fromRank,
          undoesId: entry.id,
        },
      ),
    );
    return {
      moved: true,
      logId: newLogId,
      lobby: entry.fromLobby,
      rank: entry.fromRank,
    };
  }

  /**
   * Adds or removes lobbies at the bottom (the weakest end). A lobby can
   * only be removed while it's empty.
   */
  async setLobbyCount(
    actor: Actor,
    seasonId: string,
    lobbyCount: number,
  ): Promise<LobbyCountResult> {
    await this.requireAdmin(actor);
    if (
      !Number.isInteger(lobbyCount) ||
      lobbyCount < 1 ||
      lobbyCount > MAX_LOBBIES
    ) {
      throw new LobbyBoardValidationError(
        `Lobby count must be a whole number from 1 to ${MAX_LOBBIES}`,
      );
    }
    const board = await this.draftBoard(seasonId);
    if (lobbyCount === board.lobbyCount) {
      return { changed: false, from: board.lobbyCount, lobbyCount };
    }
    const stranded = board.placements.filter((p) => p.lobby > lobbyCount);
    if (stranded.length > 0) {
      const lobbies = [...new Set(stranded.map((p) => p.lobby))].sort(
        (a, b) => a - b,
      );
      throw new LobbyBoardStateError(
        `Move the teams out of lobby ${lobbies.join(", ")} first`,
      );
    }
    await this.repo.setLobbyCount(
      seasonId,
      boardActor(actor),
      this.now(),
      lobbyCount,
      {
        action: "lobbies",
        details: { from: board.lobbyCount, to: lobbyCount },
      },
    );
    return { changed: true, from: board.lobbyCount, lobbyCount };
  }

  /**
   * Replaces the whole draft with eligible teams sorted by combined ELO,
   * `lobbySize` to a lobby, as a starting point. Refused while anyone holds
   * a team.
   */
  async seedByElo(
    actor: Actor,
    seasonId: string,
    options: SeedOptions = {},
  ): Promise<SeedResult> {
    await this.requireAdmin(actor);
    const lobbySize = options.lobbySize ?? DEFAULT_LOBBY_SIZE;
    if (!Number.isInteger(lobbySize) || lobbySize < 2 || lobbySize > 40) {
      throw new LobbyBoardValidationError(
        "Lobby size must be a whole number from 2 to 40",
      );
    }
    const board = await this.draftBoard(seasonId);
    const now = this.now();
    const holder = board.claims.find(
      (claim) =>
        claimIsLive(claim, now) && claim.claimedByDiscordId !== actor.id,
    );
    if (holder) {
      throw new LobbyBoardStateError(
        `${holder.claimedByName} is moving a team; try again in a moment`,
      );
    }
    const season = await this.repo.getSeason(seasonId);
    const teams = await this.repo.getTeams(
      seasonId,
      season?.applicationFormId != null,
    );
    const seed = seedByElo(teams, lobbySize);
    if (seed.lobbyCount > MAX_LOBBIES) {
      throw new LobbyBoardValidationError(
        `That would need ${seed.lobbyCount} lobbies; the most is ${MAX_LOBBIES}`,
      );
    }
    await this.write(() =>
      this.repo.replacePlacements(
        seasonId,
        boardActor(actor),
        now,
        seed.placements,
        seed.lobbyCount,
        {
          action: "seed",
          details: {
            lobbySize,
            placed: seed.placements.length,
            replaced: board.placements.length,
            lobbyCount: seed.lobbyCount,
          },
        },
      ),
    );
    return {
      placed: seed.placements.length,
      replaced: board.placements.length,
      lobbyCount: seed.lobbyCount,
      lobbySize,
    };
  }

  /**
   * Freezes the board. Head of League only (`manage_seasons`), since it's
   * the final say on the lobbies. Returns how many eligible teams were left
   * unsorted.
   */
  async publish(actor: Actor, seasonId: string): Promise<{ unsorted: number }> {
    await this.authService.requirePermission(actor, "manage_seasons");
    const board = await this.draftBoard(seasonId);
    const season = await this.repo.getSeason(seasonId);
    const teams = await this.repo.getTeams(
      seasonId,
      season?.applicationFormId != null,
    );
    const placed = new Set(board.placements.map((p) => p.teamId));
    const unsorted = teams.filter(
      (team) => team.eligible && !placed.has(team.teamId),
    ).length;
    const changed = await this.repo.setStatus(
      seasonId,
      boardActor(actor),
      this.now(),
      "draft",
      "published",
      { action: "publish", details: { placed: placed.size, unsorted } },
    );
    if (!changed) {
      throw new LobbyBoardStateError(
        "Someone else published the lobbies first",
      );
    }
    return { unsorted };
  }

  /** Makes a published board a draft again. Head of League only, like publish. */
  async reopen(actor: Actor, seasonId: string): Promise<{ status: "draft" }> {
    await this.authService.requirePermission(actor, "manage_seasons");
    const board = await this.repo.getBoard(seasonId);
    if (!board) {
      throw new LobbyBoardValidationError("This season has no lobby board yet");
    }
    if (board.status !== "published") {
      throw new LobbyBoardStateError("The lobbies aren't published");
    }
    const changed = await this.repo.setStatus(
      seasonId,
      boardActor(actor),
      this.now(),
      "published",
      "draft",
      { action: "reopen" },
    );
    if (!changed) {
      throw new LobbyBoardStateError("Someone else reopened the lobbies first");
    }
    return { status: "draft" };
  }

  /** Newest first. */
  async getLog(actor: Actor, seasonId: string): Promise<LobbyBoardLogEntry[]> {
    await this.requireAdmin(actor);
    return this.repo.getLog(seasonId, LOG_LIMIT);
  }

  private async grantViewer(userId: string): Promise<string> {
    const expiresAt = new Date(
      this.now().getTime() + VIEWER_GRANT_HOURS * 3600_000,
    );
    await this.repo.grantViewer(userId, expiresAt);
    return expiresAt.toISOString();
  }

  private async requireAdmin(actor: Actor): Promise<void> {
    await this.authService.requirePermission(actor, "league_admin");
  }

  private async draftBoard(seasonId: string): Promise<LobbyBoardState> {
    const board = await this.repo.getBoard(seasonId);
    if (!board) {
      throw new LobbyBoardValidationError(
        "This season has no lobby board yet; load it first",
      );
    }
    if (board.status === "published") {
      throw new LobbyBoardStateError(PUBLISHED);
    }
    return board;
  }

  private async teamOnSeason(
    teamId: string,
    seasonId: string,
  ): Promise<{ teamId: string; teamName: string }> {
    const team = await this.repo.getTeam(teamId);
    if (!team || team.seasonId !== seasonId) {
      throw new LobbyBoardValidationError(
        "That team didn't sign up for this season",
      );
    }
    return team;
  }

  private refuseIfHeldByOther(
    board: LobbyBoardState,
    teamId: string,
    actor: Actor,
  ): void {
    const claim = board.claims.find((c) => c.teamId === teamId);
    if (
      claim &&
      claim.claimedByDiscordId !== actor.id &&
      claimIsLive(claim, this.now())
    ) {
      throw new LobbyBoardStateError(
        `${claim.claimedByName} is moving this team`,
      );
    }
  }

  /** Runs a write, turning the frozen-board trigger (a publish that won a race) into a 409. */
  private async write<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (err) {
      if (
        err instanceof Error &&
        err.message.includes("Lobbies are published")
      ) {
        throw new LobbyBoardStateError(PUBLISHED);
      }
      throw err;
    }
  }
}

function boardActor(actor: Actor): BoardActor {
  return { discordId: actor.id, name: actor.displayName };
}

function checkLobby(lobby: number, lobbyCount: number): void {
  if (!Number.isInteger(lobby) || lobby < 1 || lobby > lobbyCount) {
    throw new LobbyBoardValidationError(`There is no lobby ${lobby}`);
  }
}

/** Whether a move within the team's own lobby leaves it where it is. */
function staysPut(
  lobbyTeams: { teamId: string }[],
  input: MoveTeamInput,
): boolean {
  const index = lobbyTeams.findIndex((t) => t.teamId === input.teamId);
  if (input.afterTeamId === null) {
    return index === 0;
  }
  if (input.afterTeamId === input.teamId) {
    return true;
  }
  return index > 0 && lobbyTeams[index - 1].teamId === input.afterTeamId;
}
