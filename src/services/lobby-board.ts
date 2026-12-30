import { DB } from "../db/db";
import { GqlInput } from "../db/graphql-literal";
import {
  LEAGUE_DIVISIONS,
  LeagueDivisionName,
} from "../models/league-schedule";
import {
  BoardLobby,
  CLAIM_SECONDS,
  claimIsLive,
  copiedLobbyName,
  defaultDivision,
  defaultLobbyName,
  isPlaceable,
  LobbyBoardLive,
  LobbyBoardState,
  LobbyBoardTeam,
  LobbyBoardView,
  LobbyClaim,
  lobbyOrder,
  LobbyRoundKind,
  MAX_LOBBIES,
  MAX_LOBBY_NAME,
  NewLobby,
  nextLobbyRound,
  placeInLobby,
  RANK_STEP,
  rankBetween,
  seedByElo,
  seedByPreviousDivision,
  SeedPlacement,
  sortLobbies,
  suggestedLobbyCount,
  TeamLobbyDivision,
  teamList,
} from "../models/lobby-board";
import {
  BoardActor,
  BoardTeamRef,
  LobbyBoardRepository,
  LobbyChanges,
  PlacementWrite,
  violates,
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

/** The request itself is wrong (no such season, team or lobby). → 400 */
export class LobbyBoardValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LobbyBoardValidationError";
  }
}

export interface MoveTeamInput {
  boardId: string;
  teamId: string;
  /** Null takes the team out of its lobby, back to its list. */
  lobbyId: string | null;
  /** The team it should follow in that lobby; null for the top. */
  afterTeamId: string | null;
  /** The team it should come before, used when `afterTeamId` has moved away. */
  beforeTeamId?: string | null;
}

export interface MoveResult {
  /** False when the team was already there: nothing was written. */
  moved: boolean;
  logId: string | null;
  lobbyId: string | null;
  rank: number | null;
}

export interface ClaimResult {
  /** True when the actor now holds the team. */
  held: boolean;
  claim: LobbyClaim;
}

interface SeedCounts {
  /** Every team in a lobby after seeding. */
  placed: number;
  /** Accepted and pending teams the seed brought in from their lists. */
  added: number;
  /** Accepted and pending teams that could be sorted but didn't fit in the lobbies. */
  left: number;
  lobbyCount: number;
}

export interface SeedResult extends SeedCounts {
  /** Accepted and pending teams left out for having no ELO, to place by hand. */
  noElo: number;
}

export interface PreviousDivisionSeedResult extends SeedCounts {
  /** What the round was sorted by; a log entry without it was by ELO. */
  by: "previousDivision";
  /** Accepted and pending teams left out for having no returning players, to place by hand. */
  noReturning: number;
}

export interface LobbiesResult {
  /** False when nothing needed changing: nothing was written. */
  changed: boolean;
  /** The round's lobbies as they now are, strongest first. */
  lobbies: BoardLobby[];
}

export interface StartRoundResult {
  boardId: string;
  round: number;
  kind: LobbyRoundKind;
  label: string;
  /** Teams carried over from the round before. */
  copied: number;
  /** Names of the teams left out because they dropped or were rejected. */
  leftOut: string[];
}

const PUBLISHED = "Lobbies are published: reopen the board to change them";

/**
 * The league lobby board (docs/specs/lobby-board.md, docs/adr/0012). League
 * admins (`league_admin`) sort a season's teams into lobbies by skill, the
 * first lobby the strongest, several at once. Head of League
 * (`manage_seasons`) also sets the lobbies, publishes, reopens and starts
 * rounds.
 *
 * - each placement is its own row (team, lobby, fractional rank), so a move
 *   writes only the team that moved;
 * - a team is claimed while someone drags it, and anyone else's move of a
 *   claimed team is refused until the claim is released or lapses;
 * - publishing freezes a round and saves a record of it (database triggers do
 *   both); reopening makes it a draft again and keeps the record;
 * - every change is logged, and a move can be undone while the team is still
 *   where that move put it.
 *
 * The board shows review status but never sets it. Browsers don't read the
 * tables themselves: the website's Worker relays LOBBY_BOARD_SUBSCRIPTION.
 */
export class LobbyBoardService {
  private repo: LobbyBoardRepository;

  constructor(
    db: DB,
    private authService: AuthService,
    repo?: LobbyBoardRepository,
    private now: () => Date = () => new Date(),
    /** Waits a random time, up to `maxMs`. */
    private waitUpTo: (maxMs: number) => Promise<void> = (maxMs) =>
      new Promise((resolve) => setTimeout(resolve, Math.random() * maxMs)),
  ) {
    this.repo = repo ?? new LobbyBoardRepository(db);
  }

  /**
   * One round's board for a season: `round` when given, else the latest. The
   * first load makes the first round, with the suggested number of lobbies.
   */
  async getBoard(
    actor: Actor,
    seasonId: string,
    options: { round?: number | null } = {},
  ): Promise<LobbyBoardView> {
    await this.requireAdmin(actor);
    const season = await this.repo.getSeasonTeams(seasonId);
    if (!season) {
      throw new LobbyBoardValidationError("No such season");
    }
    let { rounds, placementDays } = await this.repo.getRounds(seasonId);
    if (rounds.length === 0) {
      const { kind, matchDayId } = nextLobbyRound([], placementDays)!;
      await this.repo.createRound(
        {
          seasonId,
          round: 1,
          kind,
          matchDayId,
          lobbies: addLobbies([], kind, suggestedLobbyCount(season.teams)).map(
            (lobby) => ({ ...lobby, teams: [] }),
          ),
        },
        boardActor(actor),
        this.now(),
        { action: "round", details: { round: 1, kind } },
      );
      ({ rounds, placementDays } = await this.repo.getRounds(seasonId));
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
    const board: LobbyBoardLive = await this.repo.getLiveBoard(chosen.boardId);
    return { ...board, ...season, serverTime: this.now().toISOString() };
  }

  /**
   * Starts the season's next round (nextLobbyRound) as a copy of the round
   * before it, which must be published: the same lobbies, with the same teams
   * in the same places, except teams that dropped or were rejected since.
   * Rounds after it, for a placement day added late, don't change. Head of
   * League only.
   */
  async startRound(actor: Actor, seasonId: string): Promise<StartRoundResult> {
    await this.requireHead(actor);
    const { rounds, placementDays } = await this.repo.getRounds(seasonId);
    if (rounds.length === 0) {
      throw new LobbyBoardValidationError(
        "This season has no lobby board yet; load it first",
      );
    }
    const next = nextLobbyRound(rounds, placementDays);
    if (!next) {
      throw new LobbyBoardStateError(
        "Every placement day and the final divisions have a round",
      );
    }
    const source = next.copies!;
    const [previous, season] = await Promise.all([
      this.repo.getBoard(source.boardId),
      this.repo.getSeasonTeams(seasonId),
    ]);
    if (!previous || !season) {
      throw new Error(`Lobby board ${source.boardId} disappeared`);
    }
    if (previous.status !== "published") {
      throw new LobbyBoardStateError(
        `Publish ${source.label} before starting ${next.label}`,
      );
    }
    const round = Math.max(...rounds.map((r) => r.round)) + 1;
    const { kind, matchDayId, label } = next;
    const teams = new Map(season.teams.map((team) => [team.teamId, team]));
    const placed = previous.placements.flatMap(
      ({ teamId }) => teams.get(teamId) ?? [],
    );
    const staying = new Set(placed.filter(isPlaceable).map((t) => t.teamId));
    const leftOut = placed
      .filter((team) => !isPlaceable(team))
      .map((team) => team.teamName);
    const lobbies = previous.lobbies.map(({ lobbyId, name, ...lobby }) => ({
      ...lobby,
      name: copiedLobbyName(name, previous.kind, kind),
      teams: lobbyOrder(previous.placements, lobbyId)
        .filter(({ teamId }) => staying.has(teamId))
        .map(({ teamId, rank }) => ({ teamId, rank })),
    }));
    const copied = staying.size;
    const boardId = await this.repo.createRound(
      { seasonId, round, kind, matchDayId, lobbies },
      boardActor(actor),
      this.now(),
      {
        action: "round",
        details: {
          round,
          kind,
          from: source.label,
          copied,
          leftOut,
        },
      },
    );
    if (!boardId) {
      throw new LobbyBoardStateError(
        "Someone else started the next round first",
      );
    }
    return { boardId, round, kind, label, copied, leftOut };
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

  /**
   * Moves a team to a lobby, or back to its list, at a position, and releases
   * the actor's claim on it, also when it stays where it is or can't go
   * there. A team that dropped or was rejected can only be taken out of its
   * lobby.
   */
  async moveTeam(actor: Actor, input: MoveTeamInput): Promise<MoveResult> {
    await this.requireAdmin(actor);
    let moved = false;
    try {
      const result = await this.retry(SAVE_TRIES, () =>
        this.placeTeam(actor, input),
      );
      moved = result.moved;
      return result;
    } finally {
      // A move that was saved released it already.
      if (!moved) {
        await this.repo.releaseClaim(input.boardId, input.teamId, actor.id);
      }
    }
  }

  /** One try at a move. Null when the board changed before it was saved. */
  private async placeTeam(
    actor: Actor,
    input: MoveTeamInput,
  ): Promise<MoveResult | null> {
    const board = await this.draftBoard(input.boardId);
    const team = await this.teamOnSeason(input.teamId, board.seasonId);
    const target =
      input.lobbyId === null ? null : findLobby(board, input.lobbyId);
    if (target) {
      requirePlaceable(team);
    }
    this.refuseIfHeldByOther(board, input.teamId, actor);

    const current =
      board.placements.find((p) => p.teamId === input.teamId) ?? null;
    let upserts: PlacementWrite[] = [];
    let rank: number | null = null;
    if (target) {
      const { lobbyId } = target;
      const lobbyTeams = lobbyOrder(board.placements, lobbyId);
      if (current?.lobbyId === lobbyId && staysPut(lobbyTeams, input)) {
        return { moved: false, logId: null, lobbyId, rank: current.rank };
      }
      const placed = placeInLobby(
        lobbyTeams,
        input.teamId,
        input.afterTeamId,
        input.beforeTeamId ?? null,
      );
      rank = placed.rank;
      upserts = (placed.renumbered ?? [{ teamId: input.teamId, rank }]).map(
        (p) => ({ ...p, lobbyId }),
      );
    } else if (!current) {
      return { moved: false, logId: null, lobbyId: null, rank: null };
    }

    const logId = await this.write(() =>
      this.repo.writeMove(
        board,
        boardActor(actor),
        this.now(),
        {
          upserts,
          removeTeamId: target ? null : input.teamId,
          releaseTeamId: input.teamId,
        },
        {
          action: "move",
          teamId: team.teamId,
          teamName: team.teamName,
          fromLobbyId: current?.lobbyId ?? null,
          fromLobbyName: current && lobbyName(board, current.lobbyId),
          fromRank: current?.rank ?? null,
          toLobbyId: target?.lobbyId ?? null,
          toLobbyName: target?.name ?? null,
          toRank: rank,
          details: current && neighbours(board, current),
        },
      ),
    );
    return logId
      ? { moved: true, logId, lobbyId: target?.lobbyId ?? null, rank }
      : null;
  }

  /**
   * Puts a move (or an undo) back, if the team is still where it put it: next
   * to the teams it was between, as far as they're still in that lobby.
   * Logged as an "undo" pointing at the entry; an entry can be undone once.
   */
  async undo(
    actor: Actor,
    boardId: string,
    logId: string,
  ): Promise<MoveResult> {
    await this.requireAdmin(actor);
    return this.retry(SAVE_TRIES, () => this.undoMove(actor, boardId, logId));
  }

  /** One try at an undo. Null when the board changed before it was saved. */
  private async undoMove(
    actor: Actor,
    boardId: string,
    logId: string,
  ): Promise<MoveResult | null> {
    const entry = await this.repo.getLogEntry(logId);
    if (!entry || entry.boardId !== boardId) {
      throw new LobbyBoardValidationError("No such change on this board");
    }
    if ((entry.action !== "move" && entry.action !== "undo") || !entry.teamId) {
      throw new LobbyBoardValidationError("Only a team's move can be undone");
    }
    const { teamId } = entry;
    const board = await this.draftBoard(boardId);
    if (entry.undone) {
      throw new LobbyBoardStateError(ALREADY_UNDONE);
    }
    const team = await this.teamOnSeason(teamId, board.seasonId);
    const current = board.placements.find((p) => p.teamId === teamId) ?? null;
    const stillThere =
      (current?.lobbyId ?? null) === entry.toLobbyId &&
      (current?.rank ?? null) === entry.toRank;
    if (!stillThere) {
      throw new LobbyBoardStateError(
        `${team.teamName} has moved since; move it by hand instead`,
      );
    }
    let back: PlacementWrite | null = null;
    let upserts: PlacementWrite[] = [];
    if (entry.fromLobbyId !== null && entry.fromRank !== null) {
      requirePlaceable(team);
      const lobby = board.lobbies.find((l) => l.lobbyId === entry.fromLobbyId);
      if (!lobby) {
        throw new LobbyBoardStateError(
          `${entry.fromLobbyName} has been removed since; move ${team.teamName} by hand instead`,
        );
      }
      const { above, below } = (entry.details ?? {}) as Partial<Neighbours>;
      const placed = placeInLobby(
        lobbyOrder(board.placements, lobby.lobbyId),
        teamId,
        above ?? null,
        below ?? null,
        entry.fromRank,
      );
      back = { teamId, lobbyId: lobby.lobbyId, rank: placed.rank };
      upserts = (placed.renumbered ?? [back]).map((p) => ({
        ...p,
        lobbyId: lobby.lobbyId,
      }));
    }
    this.refuseIfHeldByOther(board, teamId, actor);

    const newLogId = await this.write(() =>
      this.repo.writeMove(
        board,
        boardActor(actor),
        this.now(),
        {
          upserts,
          removeTeamId: back ? null : teamId,
          releaseTeamId: teamId,
        },
        {
          action: "undo",
          teamId,
          teamName: team.teamName,
          fromLobbyId: entry.toLobbyId,
          fromLobbyName: current && lobbyName(board, current.lobbyId),
          fromRank: entry.toRank,
          toLobbyId: back?.lobbyId ?? null,
          toLobbyName: back && lobbyName(board, back.lobbyId),
          toRank: back?.rank ?? null,
          undoesId: entry.id,
          details: current && neighbours(board, current),
        },
      ),
    );
    return newLogId
      ? {
          moved: true,
          logId: newLogId,
          lobbyId: back?.lobbyId ?? null,
          rank: back?.rank ?? null,
        }
      : null;
  }

  /**
   * Sets how many lobbies the round has, adding or removing them at the
   * bottom (the weakest end). Head of League only, like every change to the
   * lobbies: the count is chosen, not computed, to keep a healthy waitlist.
   * Only empty lobbies can be removed.
   */
  async setLobbyCount(
    actor: Actor,
    boardId: string,
    lobbyCount: number,
  ): Promise<LobbiesResult> {
    await this.requireHead(actor);
    if (
      !Number.isInteger(lobbyCount) ||
      lobbyCount < 1 ||
      lobbyCount > MAX_LOBBIES
    ) {
      throw new LobbyBoardValidationError(
        `Lobby count must be a whole number from 1 to ${MAX_LOBBIES}`,
      );
    }
    return this.changeLobbies(actor, boardId, (board) => {
      const { lobbies, kind } = board;
      refuseIfOccupied(board, lobbies.slice(lobbyCount));
      return {
        lobbies: [
          ...lobbies.slice(0, lobbyCount),
          ...addLobbies(lobbies, kind, lobbyCount - lobbies.length),
        ],
        details: { change: "count", from: lobbies.length, to: lobbyCount },
      };
    });
  }

  /**
   * Adds a lobby straight after another, or at the top with `afterLobbyId`
   * null. It gets a default name and the division of its place in the order;
   * the other lobbies keep theirs. Head of League only.
   */
  async addLobby(
    actor: Actor,
    boardId: string,
    afterLobbyId: string | null,
  ): Promise<LobbiesResult> {
    await this.requireHead(actor);
    return this.changeLobbies(actor, boardId, ({ kind, ...board }) => {
      if (board.lobbies.length >= MAX_LOBBIES) {
        throw new LobbyBoardValidationError(
          `A round can have at most ${MAX_LOBBIES} lobbies`,
        );
      }
      const index =
        afterLobbyId === null
          ? 0
          : board.lobbies.indexOf(findLobby(board, afterLobbyId)) + 1;
      const taken = board.lobbies.map((l) => l.name);
      const lobby: NewLobby = {
        rank: 0,
        name: defaultLobbyName(kind, index + 1, taken),
        division: defaultDivision(index + 1),
      };
      return {
        lobbies: insertAt(board.lobbies, lobby, index),
        details: { change: "add", name: lobby.name },
      };
    });
  }

  /** Renames a lobby or changes the division it counts as. Head of League only. */
  async editLobby(
    actor: Actor,
    boardId: string,
    lobbyId: string,
    changes: { name?: string; division?: LeagueDivisionName },
  ): Promise<LobbiesResult> {
    await this.requireHead(actor);
    const name = changes.name?.trim();
    if (name !== undefined && (!name || name.length > MAX_LOBBY_NAME)) {
      throw new LobbyBoardValidationError(
        `A lobby's name must be 1 to ${MAX_LOBBY_NAME} characters`,
      );
    }
    if (
      changes.division !== undefined &&
      !LEAGUE_DIVISIONS.includes(changes.division)
    ) {
      throw new LobbyBoardValidationError(
        `A lobby must count as Division 1 to ${LEAGUE_DIVISIONS.length}`,
      );
    }
    return this.changeLobbies(actor, boardId, (board) => {
      const lobby = findLobby(board, lobbyId);
      const edited = {
        ...lobby,
        name: name ?? lobby.name,
        division: changes.division ?? lobby.division,
      };
      return {
        lobbies: board.lobbies.map((l) => (l === lobby ? edited : l)),
        details: {
          change: "edit",
          name: lobby.name,
          ...(edited.name !== lobby.name && { newName: edited.name }),
          ...(edited.division !== lobby.division && {
            division: edited.division,
          }),
        },
      };
    });
  }

  /** Swaps a lobby with the one above or below it; its teams go with it. Head of League only. */
  async moveLobby(
    actor: Actor,
    boardId: string,
    lobbyId: string,
    direction: "up" | "down",
  ): Promise<LobbiesResult> {
    await this.requireHead(actor);
    return this.changeLobbies(actor, boardId, ({ lobbies }) => {
      const lobby = findLobby({ lobbies }, lobbyId);
      const others = lobbies.filter((l) => l !== lobby);
      const index = lobbies.indexOf(lobby) + (direction === "up" ? -1 : 1);
      const possible = index >= 0 && index <= others.length;
      return {
        lobbies: possible ? insertAt(others, lobby, index) : lobbies,
        details: { change: "move", name: lobby.name, direction },
      };
    });
  }

  /** Removes an empty lobby. Head of League only. */
  async removeLobby(
    actor: Actor,
    boardId: string,
    lobbyId: string,
  ): Promise<LobbiesResult> {
    await this.requireHead(actor);
    return this.changeLobbies(actor, boardId, (board) => {
      const lobby = findLobby(board, lobbyId);
      refuseIfOccupied(board, [lobby]);
      if (board.lobbies.length === 1) {
        throw new LobbyBoardStateError("A round needs at least one lobby");
      }
      return {
        lobbies: board.lobbies.filter((l) => l !== lobby),
        details: { change: "remove", name: lobby.name },
      };
    });
  }

  /**
   * Re-sorts the round by combined ELO and fills the spots left with accepted
   * and pending teams (rules: seedByElo in the models). Refused while anyone
   * else holds a team. When the board changes meanwhile, it sorts again from the new board.
   */
  async seedByElo(actor: Actor, boardId: string): Promise<SeedResult> {
    return this.seed(actor, boardId, seedByElo);
  }

  /** The same by average previous division, for when players' ELO isn't known. */
  async seedByPreviousDivision(
    actor: Actor,
    boardId: string,
  ): Promise<PreviousDivisionSeedResult> {
    return this.seed(actor, boardId, (...board) => ({
      by: "previousDivision" as const,
      ...seedByPreviousDivision(...board),
    }));
  }

  private async seed<T extends { placements: SeedPlacement[] }>(
    actor: Actor,
    boardId: string,
    sort: (...board: Parameters<typeof seedByElo>) => T,
  ): Promise<Omit<T, "placements"> & { placed: number; lobbyCount: number }> {
    await this.requireAdmin(actor);
    return this.retry(SEED_TRIES, async () => {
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
      const { placements, ...counts } = sort(
        teams,
        board.lobbies,
        board.placements,
      );
      const result = {
        placed: placements.length,
        ...counts,
        lobbyCount: board.lobbies.length,
      };
      const saved = await this.write(() =>
        this.repo.writeSeed(board, boardActor(actor), now, placements, {
          action: "seed",
          details: result,
        }),
      );
      return saved ? result : null;
    });
  }

  /**
   * Freezes the round and saves a record of it: every placed team, its lobby,
   * and the lobby's name and division. Head of League only. Returns how many
   * accepted teams were left unsorted.
   */
  async publish(
    actor: Actor,
    boardId: string,
  ): Promise<{ placed: number; unsorted: number }> {
    await this.requireHead(actor);
    const board = await this.draftBoard(boardId);
    const teams = await this.seasonTeams(board.seasonId);
    const placedIds = new Set(board.placements.map((p) => p.teamId));
    const result = {
      placed: placedIds.size,
      unsorted: teams.filter(
        (team) => teamList(team) === "unsorted" && !placedIds.has(team.teamId),
      ).length,
    };
    const changed = await this.repo.setStatus(
      board,
      boardActor(actor),
      this.now(),
      "published",
      { action: "publish", details: result },
    );
    if (!changed) {
      throw new LobbyBoardStateError(
        "Someone else published the lobbies first",
      );
    }
    return result;
  }

  /**
   * Makes a published round a draft again; its records stay. Head of League
   * only. Any round, at any time: a change to an earlier one doesn't reach the
   * rounds copied from it, so the page warns about that.
   */
  async reopen(actor: Actor, boardId: string): Promise<{ status: "draft" }> {
    await this.requireHead(actor);
    const board = await this.repo.getBoard(boardId);
    if (!board) {
      throw new LobbyBoardValidationError("No such lobby board");
    }
    if (board.status !== "published") {
      throw new LobbyBoardStateError("The lobbies aren't published");
    }
    const changed = await this.repo.setStatus(
      board,
      boardActor(actor),
      this.now(),
      "draft",
      { action: "reopen" },
    );
    if (!changed) {
      throw new LobbyBoardStateError("Someone else reopened the lobbies first");
    }
    return { status: "draft" };
  }

  /**
   * A team's division for the rules that need one: the division of its lobby
   * in the latest publish record of the latest round it's in, by round order
   * and not by when it was published. Null when it's
   * in none. Takes no actor: it's for core's own checks (sub requests, roster
   * changes), not for showing to teams, who can't see the board.
   */
  async getTeamDivision(teamId: string): Promise<TeamLobbyDivision | null> {
    return this.repo.getTeamDivision(teamId);
  }

  /**
   * Whether a team has been placed this season: it's in any publish record,
   * even one a later publish replaced. A draft doesn't count. Takes no actor,
   * like getTeamDivision.
   */
  async hasBeenPlaced(teamId: string): Promise<boolean> {
    return this.repo.hasBeenPlaced(teamId);
  }

  private async requireAdmin(actor: Actor): Promise<void> {
    await this.authService.requirePermission(actor, "league_admin");
  }

  private async requireHead(actor: Actor): Promise<void> {
    await this.authService.requirePermission(actor, "manage_seasons");
  }

  private async seasonTeams(seasonId: string): Promise<LobbyBoardTeam[]> {
    return (await this.repo.getSeasonTeams(seasonId))?.teams ?? [];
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
  ): Promise<BoardTeamRef> {
    const team = await this.repo.getTeam(teamId);
    if (!team || team.seasonId !== seasonId) {
      throw new LobbyBoardValidationError(
        "That team didn't sign up for this season",
      );
    }
    return team;
  }

  /**
   * Changes the round's lobbies: `change` gives them in order, from the board
   * as it is. Writes what differs.
   */
  private changeLobbies(
    actor: Actor,
    boardId: string,
    change: (board: LobbyBoardState) => {
      lobbies: (BoardLobby | NewLobby)[];
      details: { [key: string]: GqlInput };
    },
  ): Promise<LobbiesResult> {
    return this.retry(SAVE_TRIES, async () => {
      const board = await this.draftBoard(boardId);
      const { lobbies, details } = change(board);
      const add: NewLobby[] = [];
      const kept: BoardLobby[] = [];
      const edit: LobbyChanges["edit"] = [];
      for (const lobby of lobbies) {
        if (!("lobbyId" in lobby)) {
          add.push(lobby);
          continue;
        }
        kept.push(lobby);
        const now = findLobby(board, lobby.lobbyId);
        const { lobbyId, rank, name, division } = lobby;
        const changes = {
          ...(rank !== now.rank && { rank }),
          ...(name !== now.name && { name }),
          ...(division !== now.division && { division }),
        };
        if (Object.keys(changes).length) {
          edit.push({ lobbyId, ...changes });
        }
      }
      const removeIds = board.lobbies
        .filter((l) => !kept.some((lobby) => lobby.lobbyId === l.lobbyId))
        .map((l) => l.lobbyId);
      if (!add.length && !edit.length && !removeIds.length) {
        return { changed: false, lobbies: board.lobbies };
      }
      const added = await this.write(() =>
        this.repo.writeLobbies(
          board,
          boardActor(actor),
          this.now(),
          { add, edit, removeIds },
          { action: "lobbies", details },
        ),
      );
      return (
        added && { changed: true, lobbies: sortLobbies([...kept, ...added]) }
      );
    });
  }

  /**
   * Makes a change that is saved only if the board is still as it was read.
   * `attempt` reads the board, checks the change against it and saves it, or
   * gives null when something changed in between; then it's tried again from
   * the new board, so a check that no longer holds refuses it.
   */
  private async retry<T>(
    tries: number,
    attempt: () => Promise<T | null>,
  ): Promise<T> {
    for (let i = 0; i < tries; i++) {
      if (i > 0) {
        await this.waitUpTo(RETRY_SPREAD_MS * i);
      }
      const result = await attempt();
      if (result) {
        return result;
      }
    }
    throw new LobbyBoardStateError("The board changed, try again");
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

  /** Runs a write, turning what the database refused because of a race into a 409. */
  private async write<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (err) {
      if (violates(err, "Lobbies are published")) {
        throw new LobbyBoardStateError(PUBLISHED);
      }
      if (violates(err, "league_lobby_placements_lobby_fkey")) {
        throw new LobbyBoardStateError(
          "Someone else changed that lobby or its teams first; try again",
        );
      }
      if (violates(err, "league_lobby_board_log_undoes_id_key")) {
        throw new LobbyBoardStateError(ALREADY_UNDONE);
      }
      throw err;
    }
  }
}

/** How often a change is worked out again when the board changes under it. */
const SAVE_TRIES = 5;
const SEED_TRIES = 3;
/** Longer than a save takes, or admins who collided would collide again. */
const RETRY_SPREAD_MS = 300;
const ALREADY_UNDONE = "That change was already undone";

function boardActor(actor: Actor): BoardActor {
  return { discordId: actor.id, name: actor.displayName };
}

function findLobby(
  board: Pick<LobbyBoardState, "lobbies">,
  lobbyId: string,
): BoardLobby {
  const lobby = board.lobbies.find((l) => l.lobbyId === lobbyId);
  if (!lobby) {
    throw new LobbyBoardStateError(
      "Someone else has already removed that lobby",
    );
  }
  return lobby;
}

function lobbyName(board: LobbyBoardState, lobbyId: string): string {
  return findLobby(board, lobbyId).name;
}

/** The teams a placed team is between, kept with a move for its undo. */
type Neighbours = { above: string | null; below: string | null };

function neighbours(
  board: LobbyBoardState,
  { teamId, lobbyId }: { teamId: string; lobbyId: string },
): Neighbours {
  const order = lobbyOrder(board.placements, lobbyId).map((p) => p.teamId);
  const index = order.indexOf(teamId);
  return { above: order[index - 1] ?? null, below: order[index + 1] ?? null };
}

function requirePlaceable(team: BoardTeamRef): void {
  if (!isPlaceable(team)) {
    throw new LobbyBoardStateError(
      team.teamStatus === "dropped"
        ? `${team.teamName} has dropped, so it can't be put in a lobby`
        : `${team.teamName} is rejected, so it can't be put in a lobby`,
    );
  }
}

function refuseIfOccupied(board: LobbyBoardState, lobbies: BoardLobby[]): void {
  const occupied = lobbies.filter((lobby) =>
    board.placements.some((p) => p.lobbyId === lobby.lobbyId),
  );
  if (occupied.length > 0) {
    throw new LobbyBoardStateError(
      `Move the teams out of ${occupied.map((l) => l.name).join(", ")} first`,
    );
  }
}

/** `count` more lobbies for the bottom of a round, with default names and divisions. */
function addLobbies(
  existing: BoardLobby[],
  kind: LobbyRoundKind,
  count: number,
): NewLobby[] {
  const taken = existing.map((lobby) => lobby.name);
  let rank = existing.length ? existing[existing.length - 1].rank : 0;
  return Array.from({ length: Math.max(0, count) }, (_, i) => {
    const position = existing.length + i + 1;
    const name = defaultLobbyName(kind, position, taken);
    taken.push(name);
    rank += RANK_STEP;
    return {
      rank,
      name,
      division: defaultDivision(position),
    };
  });
}

/** `lobby` put into `lobbies` at an index, ranked between its new neighbours. */
function insertAt<T extends NewLobby>(
  lobbies: BoardLobby[],
  lobby: T,
  index: number,
): (BoardLobby | T)[] {
  const rank = rankBetween(
    lobbies[index - 1]?.rank ?? null,
    lobbies[index]?.rank ?? null,
  );
  const order: (BoardLobby | T)[] = [...lobbies];
  order.splice(index, 0, { ...lobby, rank: rank ?? NaN });
  return rank === null
    ? order.map((l, i) => ({ ...l, rank: (i + 1) * RANK_STEP }))
    : order;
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
