import { DB } from "../db/db";
import {
  CLAIM_SECONDS,
  claimIsLive,
  LobbyBoardLogEntry,
  LobbyBoardState,
  LobbyBoardTeam,
  LobbyBoardView,
  LobbyClaim,
  lobbyOrder,
  LobbyRoundKind,
  MAX_LOBBIES,
  placeInLobby,
  seedByElo,
  suggestedLobbyCount,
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
  boardId: string;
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
  /** Teams placed, strongest first, LOBBY_SIZE to a lobby. */
  placed: number;
  /** Placements the seed replaced. */
  replaced: number;
  /** Accepted teams that didn't fit in the lobbies and stay unsorted. */
  left: number;
  lobbyCount: number;
}

export interface LobbyCountResult {
  /** False when the board already had that many lobbies: nothing was written. */
  changed: boolean;
  from: number;
  lobbyCount: number;
}

export interface StartRoundResult {
  boardId: string;
  round: number;
  kind: LobbyRoundKind;
  label: string;
  /** Placements carried over from the round before. */
  copied: number;
}

export interface WaitlistResult {
  /** False when the team was already there: nothing was written. */
  changed: boolean;
  reviewStatus: "accepted" | "waitlisted";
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
 * season's teams into lobbies by skill, lobby 1 the strongest, several at
 * once. A season is sorted in rounds: placement day 1, 2, ..., then the
 * final divisions, each its own board that starts as a copy of the round
 * before.
 *
 * - each placement is its own row (team, lobby, fractional rank), so a move
 *   writes only the team that moved;
 * - a team is claimed while someone drags it, and anyone else's move of a
 *   claimed team is refused until the claim is released or lapses;
 * - a round is a draft until it is published, which freezes it (a database
 *   trigger enforces that too); reopening makes it a draft again;
 * - Head of League (`manage_seasons`) sets the lobby count, publishes,
 *   reopens and starts the next round; any league admin sorts and moves
 *   teams between accepted and waitlisted;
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
   * One round's board for a season: `round` when given, else the latest.
   * The first load makes placement day 1, with a suggested lobby count that
   * Head of League then sets. Pass the caller's Nhost user id as
   * `viewerUserId` to let their browser subscribe to changes.
   */
  async getBoard(
    actor: Actor,
    seasonId: string,
    options: { round?: number | null; viewerUserId?: string | null } = {},
  ): Promise<LobbyBoardView> {
    await this.requireAdmin(actor);
    const season = await this.repo.getSeason(seasonId);
    if (!season) {
      throw new LobbyBoardValidationError("No such season");
    }
    const requiresAcceptance = season.applicationFormId !== null;
    const teams = await this.repo.getTeams(seasonId, requiresAcceptance);
    let rounds = await this.repo.listRounds(seasonId);
    if (rounds.length === 0) {
      const accepted = teams.filter(
        (team) => team.eligible && !team.waitlisted,
      ).length;
      await this.repo.createRound(
        seasonId,
        {
          round: 1,
          kind: "placement",
          label: roundLabel("placement", 1),
          lobbyCount: suggestedLobbyCount(accepted),
        },
        [],
        boardActor(actor),
        this.now(),
        { action: "round", details: { round: 1, kind: "placement" } },
      );
      rounds = await this.repo.listRounds(seasonId);
    }
    const chosen =
      options.round == null
        ? rounds[rounds.length - 1]
        : rounds.find((r) => r.round === options.round);
    if (!chosen) {
      throw new LobbyBoardValidationError(
        `This season has no round ${options.round}`,
      );
    }
    const board = await this.repo.getBoard(chosen.boardId);
    if (!board) {
      throw new Error(`Lobby board ${chosen.boardId} disappeared`);
    }
    let viewerExpiresAt: string | null = null;
    if (options.viewerUserId) {
      viewerExpiresAt = await this.grantViewer(options.viewerUserId);
    }
    const log = await this.repo.getLog(board.boardId, LOG_LIMIT);
    return {
      ...board,
      seasonName: season.name,
      rounds,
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
   * Starts the season's next round as a copy of the latest one, which must
   * be published: placements and lobby count carry over, and admins then
   * move teams by the day's results. `divisions` starts the final round;
   * nothing comes after it. Head of League only.
   */
  async startRound(
    actor: Actor,
    seasonId: string,
    kind: LobbyRoundKind,
  ): Promise<StartRoundResult> {
    await this.authService.requirePermission(actor, "manage_seasons");
    if (kind !== "placement" && kind !== "divisions") {
      throw new LobbyBoardValidationError(
        "A round is a placement day or the final divisions",
      );
    }
    const rounds = await this.repo.listRounds(seasonId);
    const latest = rounds[rounds.length - 1];
    if (!latest) {
      throw new LobbyBoardValidationError(
        "This season has no lobby board yet; load it first",
      );
    }
    if (latest.kind === "divisions") {
      throw new LobbyBoardStateError("The final divisions are the last round");
    }
    if (latest.status !== "published") {
      throw new LobbyBoardStateError(
        `Publish ${latest.label} before starting the next round`,
      );
    }
    const previous = await this.repo.getBoard(latest.boardId);
    if (!previous) {
      throw new Error(`Lobby board ${latest.boardId} disappeared`);
    }
    const round = latest.round + 1;
    const day = rounds.filter((r) => r.kind === "placement").length + 1;
    const label = roundLabel(kind, day);
    const placements = previous.placements.map((p) => ({
      teamId: p.teamId,
      lobby: p.lobby,
      rank: p.rank,
    }));
    const boardId = await this.repo.createRound(
      seasonId,
      { round, kind, label, lobbyCount: previous.lobbyCount },
      placements,
      boardActor(actor),
      this.now(),
      {
        action: "round",
        details: { round, kind, from: latest.round, copied: placements.length },
      },
    );
    if (!boardId) {
      throw new LobbyBoardStateError(
        "Someone else started the next round first",
      );
    }
    return { boardId, round, kind, label, copied: placements.length };
  }

  /**
   * Holds a team while the actor drags it, for CLAIM_SECONDS; claiming again
   * renews it. When someone else holds it, `held` is false and `claim` says
   * who.
   */
  async claimTeam(
    actor: Actor,
    boardId: string,
    teamId: string,
  ): Promise<ClaimResult> {
    await this.requireAdmin(actor);
    const board = await this.draftBoard(boardId);
    await this.teamOnSeason(teamId, board.seasonId);
    const now = this.now();
    const claim = await this.repo.claimTeam(
      boardId,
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
    boardId: string,
    teamId: string,
  ): Promise<{ released: boolean }> {
    await this.requireAdmin(actor);
    return {
      released: await this.repo.releaseClaim(boardId, teamId, actor.id),
    };
  }

  /** Moves a team to a lobby (or off the board) at a position, and releases the actor's claim on it. */
  async moveTeam(actor: Actor, input: MoveTeamInput): Promise<MoveResult> {
    await this.requireAdmin(actor);
    const board = await this.draftBoard(input.boardId);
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
        board.boardId,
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
    boardId: string,
    logId: string,
  ): Promise<MoveResult> {
    await this.requireAdmin(actor);
    const entry = await this.repo.getLogEntry(logId);
    if (!entry || entry.boardId !== boardId) {
      throw new LobbyBoardValidationError("No such change on this board");
    }
    if ((entry.action !== "move" && entry.action !== "undo") || !entry.teamId) {
      throw new LobbyBoardValidationError("Only a team's move can be undone");
    }
    const board = await this.draftBoard(boardId);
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
        boardId,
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
   * Sets how many lobbies the round has. Head of League only: the count is
   * chosen, not computed, to keep a healthy waitlist. Lobbies are added or
   * removed at the bottom (the weakest end), and a lobby can only be
   * removed while it's empty.
   */
  async setLobbyCount(
    actor: Actor,
    boardId: string,
    lobbyCount: number,
  ): Promise<LobbyCountResult> {
    await this.authService.requirePermission(actor, "manage_seasons");
    if (
      !Number.isInteger(lobbyCount) ||
      lobbyCount < 1 ||
      lobbyCount > MAX_LOBBIES
    ) {
      throw new LobbyBoardValidationError(
        `Lobby count must be a whole number from 1 to ${MAX_LOBBIES}`,
      );
    }
    const board = await this.draftBoard(boardId);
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
      boardId,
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
   * Replaces the whole draft with accepted teams sorted by combined ELO,
   * LOBBY_SIZE to a lobby, filling the lobbies Head of League set. Teams
   * that don't fit stay unsorted, and waitlisted teams stay on the
   * waitlist. A starting point; refused while anyone holds a team.
   */
  async seedByElo(actor: Actor, boardId: string): Promise<SeedResult> {
    await this.requireAdmin(actor);
    const board = await this.draftBoard(boardId);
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
    const teams = await this.seasonTeams(board.seasonId);
    const seed = seedByElo(teams, board.lobbyCount);
    await this.write(() =>
      this.repo.replacePlacements(
        boardId,
        boardActor(actor),
        now,
        seed.placements,
        {
          action: "seed",
          details: {
            placed: seed.placements.length,
            replaced: board.placements.length,
            left: seed.left,
            lobbyCount: board.lobbyCount,
          },
        },
      ),
    );
    return {
      placed: seed.placements.length,
      replaced: board.placements.length,
      left: seed.left,
      lobbyCount: board.lobbyCount,
    };
  }

  /**
   * Moves a team's application between accepted and waitlisted, from the
   * board. Any league admin; allowed on a published round too, since it
   * changes the team, not the lobbies. Where the team sits doesn't change:
   * a waitlisted team can still play a placement day.
   */
  async setWaitlisted(
    actor: Actor,
    boardId: string,
    teamId: string,
    waitlisted: boolean,
  ): Promise<WaitlistResult> {
    await this.requireAdmin(actor);
    const board = await this.repo.getBoard(boardId);
    if (!board) {
      throw new LobbyBoardValidationError("No such lobby board");
    }
    const season = await this.repo.getSeason(board.seasonId);
    if (!season?.applicationFormId) {
      throw new LobbyBoardValidationError(
        "This season takes no applications, so it has no waitlist",
      );
    }
    const teams = await this.repo.getTeams(board.seasonId, true);
    const team = teams.find((t) => t.teamId === teamId);
    if (!team) {
      throw new LobbyBoardValidationError(
        "That team didn't sign up for this season",
      );
    }
    if (
      team.reviewStatus !== "accepted" &&
      team.reviewStatus !== "waitlisted"
    ) {
      throw new LobbyBoardValidationError(
        "Only an accepted or waitlisted team can be moved between them",
      );
    }
    const target = waitlisted ? "waitlisted" : "accepted";
    if (team.reviewStatus === target) {
      return { changed: false, reviewStatus: target };
    }
    const changed = await this.repo.setWaitlisted(
      boardId,
      teamId,
      waitlisted,
      await this.repo.playerIdFor(actor.id),
      boardActor(actor),
      this.now(),
      {
        action: waitlisted ? "waitlist" : "accept",
        teamId,
        teamName: team.teamName,
      },
    );
    if (!changed) {
      throw new LobbyBoardStateError(
        `${team.teamName}'s application changed since; reload and try again`,
      );
    }
    return { changed: true, reviewStatus: target };
  }

  /**
   * Freezes the round. Head of League only (`manage_seasons`), since it's
   * the final say on the lobbies. Returns how many accepted teams were left
   * unsorted.
   */
  async publish(actor: Actor, boardId: string): Promise<{ unsorted: number }> {
    await this.authService.requirePermission(actor, "manage_seasons");
    const board = await this.draftBoard(boardId);
    const teams = await this.seasonTeams(board.seasonId);
    const placed = new Set(board.placements.map((p) => p.teamId));
    const unsorted = teams.filter(
      (team) => team.eligible && !team.waitlisted && !placed.has(team.teamId),
    ).length;
    const changed = await this.repo.setStatus(
      boardId,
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

  /**
   * Makes a published round a draft again. Head of League only, like
   * publish. Only the latest round can be reopened: a later round was
   * copied from it, so changing it would not reach the next day.
   */
  async reopen(actor: Actor, boardId: string): Promise<{ status: "draft" }> {
    await this.authService.requirePermission(actor, "manage_seasons");
    const board = await this.repo.getBoard(boardId);
    if (!board) {
      throw new LobbyBoardValidationError("No such lobby board");
    }
    if (board.status !== "published") {
      throw new LobbyBoardStateError("The lobbies aren't published");
    }
    const rounds = await this.repo.listRounds(board.seasonId);
    const latest = rounds[rounds.length - 1];
    if (latest && latest.boardId !== boardId) {
      throw new LobbyBoardStateError(
        `${latest.label} has started; change that round instead`,
      );
    }
    const changed = await this.repo.setStatus(
      boardId,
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
  async getLog(actor: Actor, boardId: string): Promise<LobbyBoardLogEntry[]> {
    await this.requireAdmin(actor);
    return this.repo.getLog(boardId, LOG_LIMIT);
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

  private async seasonTeams(seasonId: string): Promise<LobbyBoardTeam[]> {
    const season = await this.repo.getSeason(seasonId);
    return this.repo.getTeams(seasonId, season?.applicationFormId != null);
  }

  private async draftBoard(boardId: string): Promise<LobbyBoardState> {
    const board = await this.repo.getBoard(boardId);
    if (!board) {
      throw new LobbyBoardValidationError("No such lobby board");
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

function roundLabel(kind: LobbyRoundKind, day: number): string {
  return kind === "divisions" ? "Final divisions" : `Placement day ${day}`;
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
