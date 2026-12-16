import {
  LobbyBoardLogEntry,
  LobbyBoardState,
  LobbyBoardTeam,
  LobbyClaim,
  LobbyRound,
  LobbyRoundKind,
  RANK_STEP,
} from "../../src/models/lobby-board";
import {
  BoardActor,
  LobbyBoardRepository,
  LobbyBoardSeason,
  LogWrite,
  PlacementWrite,
} from "../../src/repositories/lobby-board.repository";
import { AuthService, UnauthorizedError } from "../../src/services/auth";
import {
  LobbyBoardService,
  LobbyBoardStateError,
  LobbyBoardValidationError,
} from "../../src/services/lobby-board";
import { Actor } from "../../src/types/discord-ref";
import { DbMock } from "../mocks/db.mock";

const SEASON = "season-1";
const BOARD = "board-1";
const ADMIN_ROLE = "role-admin";
/** Head of League: league_admin and manage_seasons. */
const HEAD_ROLE = "role-head-of-league";

const alice: Actor = {
  id: "alice-discord",
  displayName: "Alice",
  roleIds: [ADMIN_ROLE, HEAD_ROLE],
};
const bob: Actor = {
  id: "bob-discord",
  displayName: "Bob",
  roleIds: [ADMIN_ROLE],
};
const player: Actor = {
  id: "player-discord",
  displayName: "Player",
  roleIds: ["role-player"],
};

const team = (
  teamId: string,
  combinedElo: number | null,
  eligible = true,
  reviewStatus: "accepted" | "waitlisted" | "pending" = "accepted",
  submittedAt = "2026-12-01T00:00:00Z",
): LobbyBoardTeam => ({
  teamId,
  teamName: `Team ${teamId}`,
  teamStatus: eligible ? "pending" : "dropped",
  reviewStatus,
  affinityScore: null,
  eligible: eligible && reviewStatus !== "pending",
  waitlisted: reviewStatus === "waitlisted",
  combinedElo,
  eloKnown: 3,
  players: [],
  submittedAt,
});

type FakeBoard = Omit<LobbyBoardState, "placements" | "claims"> & {
  placements: Map<string, PlacementWrite & { placedByName: string }>;
  claims: Map<string, LobbyClaim>;
};

/** The boards in memory, with the same rules the real tables and trigger have. */
class FakeRepo extends LobbyBoardRepository {
  season: LobbyBoardSeason | null = {
    id: SEASON,
    name: "S16",
    applicationFormId: "form-1",
  };
  teams: LobbyBoardTeam[] = [];
  boards: FakeBoard[] = [];
  log: (LobbyBoardLogEntry & { boardId: string })[] = [];
  viewers = new Map<string, Date>();
  failNextWrite: Error | null = null;
  /** Someone else changed this team's application behind the board's back. */
  staleApplication: string | null = null;

  constructor() {
    super(new DbMock());
  }

  override async getSeason(seasonId: string) {
    return this.season?.id === seasonId ? this.season : null;
  }

  override async getTeams(_seasonId: string, _requiresAcceptance: boolean) {
    return this.teams.map((t) => ({ ...t }));
  }

  override async getTeam(teamId: string) {
    const found = this.teams.find((t) => t.teamId === teamId);
    return found
      ? { teamId, seasonId: SEASON, teamName: found.teamName }
      : null;
  }

  override async listRounds(seasonId: string): Promise<LobbyRound[]> {
    return this.boards
      .filter((b) => b.seasonId === seasonId)
      .sort((a, b) => a.round - b.round)
      .map((b) => ({
        boardId: b.boardId,
        round: b.round,
        kind: b.kind,
        label: b.label,
        status: b.status,
        lobbyCount: b.lobbyCount,
      }));
  }

  override async createRound(
    seasonId: string,
    round: {
      round: number;
      kind: LobbyRoundKind;
      label: string;
      lobbyCount: number;
    },
    placements: PlacementWrite[],
    actor: BoardActor,
    _now: Date,
    log: LogWrite,
  ) {
    if (this.boards.some((b) => b.round === round.round)) return null;
    const boardId = `board-${round.round}`;
    this.boards.push({
      boardId,
      seasonId,
      ...round,
      status: "draft",
      publishedAt: null,
      publishedByName: null,
      updatedAt: "2026-12-16T00:00:00Z",
      placements: new Map(
        placements.map((p) => [p.teamId, { ...p, placedByName: actor.name }]),
      ),
      claims: new Map(),
    });
    this.addLog(boardId, actor, log);
    return boardId;
  }

  override async getBoard(boardId: string): Promise<LobbyBoardState | null> {
    const board = this.find(boardId);
    if (!board) return null;
    return {
      ...board,
      placements: [...board.placements.values()].map((p) => ({
        ...p,
        updatedAt: "2026-12-16T00:00:00Z",
      })),
      claims: [...board.claims.values()],
    };
  }

  override async getLog(boardId: string, limit: number) {
    return this.log
      .filter((entry) => entry.boardId === boardId)
      .reverse()
      .slice(0, limit);
  }

  override async getLogEntry(id: string) {
    return this.log.find((entry) => entry.id === id) ?? null;
  }

  override async isUndone(logId: string) {
    return this.log.some((entry) => entry.undoesId === logId);
  }

  override async claimTeam(
    boardId: string,
    teamId: string,
    actor: BoardActor,
    now: Date,
    expiresAt: Date,
  ) {
    const claims = this.find(boardId)!.claims;
    const held = claims.get(teamId);
    if (
      held &&
      held.claimedByDiscordId !== actor.discordId &&
      new Date(held.expiresAt) > now
    ) {
      return held;
    }
    const claim = {
      teamId,
      claimedByDiscordId: actor.discordId,
      claimedByName: actor.name,
      expiresAt: expiresAt.toISOString(),
    };
    claims.set(teamId, claim);
    return claim;
  }

  override async releaseClaim(
    boardId: string,
    teamId: string,
    discordId: string,
  ) {
    const claims = this.find(boardId)!.claims;
    if (claims.get(teamId)?.claimedByDiscordId === discordId) {
      claims.delete(teamId);
      return true;
    }
    return false;
  }

  override async writeMove(
    boardId: string,
    actor: BoardActor,
    _now: Date,
    change: {
      upserts: PlacementWrite[];
      removeTeamId: string | null;
      releaseTeamId: string;
    },
    log: LogWrite,
  ) {
    const board = this.writable(boardId);
    if (change.removeTeamId) board.placements.delete(change.removeTeamId);
    for (const p of change.upserts) {
      board.placements.set(p.teamId, { ...p, placedByName: actor.name });
    }
    await this.releaseClaim(boardId, change.releaseTeamId, actor.discordId);
    return this.addLog(boardId, actor, log);
  }

  override async replacePlacements(
    boardId: string,
    actor: BoardActor,
    _now: Date,
    placements: PlacementWrite[],
    log: LogWrite,
  ) {
    const board = this.writable(boardId);
    board.placements.clear();
    for (const p of placements)
      board.placements.set(p.teamId, { ...p, placedByName: actor.name });
    return this.addLog(boardId, actor, log);
  }

  override async setLobbyCount(
    boardId: string,
    actor: BoardActor,
    _now: Date,
    lobbyCount: number,
    log: LogWrite,
  ) {
    this.find(boardId)!.lobbyCount = lobbyCount;
    this.addLog(boardId, actor, log);
  }

  override async setStatus(
    boardId: string,
    actor: BoardActor,
    _now: Date,
    from: "draft" | "published",
    to: "draft" | "published",
    log: LogWrite,
  ) {
    const board = this.find(boardId);
    if (board?.status !== from) return false;
    board.status = to;
    board.publishedByName = to === "published" ? actor.name : null;
    board.claims.clear();
    this.addLog(boardId, actor, log);
    return true;
  }

  override async setWaitlisted(
    boardId: string,
    teamId: string,
    waitlisted: boolean,
    reviewerPlayerId: string | null,
    actor: BoardActor,
    _now: Date,
    log: LogWrite,
  ) {
    const found = this.teams.find((t) => t.teamId === teamId);
    if (!found || this.staleApplication === teamId) return false;
    if (found.reviewStatus !== (waitlisted ? "accepted" : "waitlisted")) {
      return false;
    }
    found.reviewStatus = waitlisted ? "waitlisted" : "accepted";
    found.waitlisted = waitlisted;
    this.reviewers.push(reviewerPlayerId);
    this.addLog(boardId, actor, log);
    return true;
  }

  reviewers: (string | null)[] = [];

  override async playerIdFor(discordId: string) {
    return discordId === alice.id ? "alice-player" : null;
  }

  override async grantViewer(userId: string, expiresAt: Date) {
    this.viewers.set(userId, expiresAt);
  }

  /** The latest round. */
  get board(): FakeBoard {
    return this.boards[this.boards.length - 1];
  }

  where(teamId: string, board = this.board) {
    return board.placements.get(teamId) ?? null;
  }

  lobby(lobby: number, board = this.board) {
    return [...board.placements.values()]
      .filter((p) => p.lobby === lobby)
      .sort((a, b) => a.rank - b.rank)
      .map((p) => p.teamId);
  }

  private find(boardId: string) {
    return this.boards.find((b) => b.boardId === boardId);
  }

  private writable(boardId: string) {
    if (this.failNextWrite) {
      const err = this.failNextWrite;
      this.failNextWrite = null;
      throw err;
    }
    const board = this.find(boardId)!;
    if (board.status === "published") {
      throw new Error("Lobbies are published: reopen the board to change them");
    }
    return board;
  }

  private addLog(boardId: string, actor: BoardActor, log: LogWrite) {
    const id = `log-${this.log.length + 1}`;
    this.log.push({
      id,
      boardId,
      action: log.action,
      teamId: log.teamId ?? null,
      teamName: log.teamName ?? null,
      fromLobby: log.fromLobby ?? null,
      fromRank: log.fromRank ?? null,
      toLobby: log.toLobby ?? null,
      toRank: log.toRank ?? null,
      details: (log.details as Record<string, unknown>) ?? null,
      undoesId: log.undoesId ?? null,
      actorDiscordId: actor.discordId,
      actorName: actor.name,
      createdAt: "2026-12-16T00:00:00Z",
    });
    return id;
  }
}

describe("LobbyBoardService", () => {
  let repo: FakeRepo;
  let clock: Date;
  let service: LobbyBoardService;

  const authService = {
    requirePermission: jest.fn(async (actor: Actor, permission: string) => {
      const role = permission === "manage_seasons" ? HEAD_ROLE : ADMIN_ROLE;
      if (
        !["league_admin", "manage_seasons"].includes(permission) ||
        !actor.roleIds.includes(role)
      ) {
        throw new UnauthorizedError(permission as "league_admin");
      }
    }),
  } as unknown as AuthService;

  const move = (
    actor: Actor,
    teamId: string,
    lobby: number | null,
    afterTeamId: string | null = null,
  ) => service.moveTeam(actor, { boardId: BOARD, teamId, lobby, afterTeamId });

  beforeEach(async () => {
    repo = new FakeRepo();
    repo.teams = [
      team("a", 9000),
      team("b", 8000),
      team("c", 7000),
      team("d", 6000),
    ];
    clock = new Date("2026-12-16T05:00:00Z");
    service = new LobbyBoardService(
      new DbMock(),
      authService,
      repo,
      () => clock,
    );
    await service.getBoard(alice, SEASON);
  });

  describe("getBoard", () => {
    it("is for league admins only", async () => {
      await expect(service.getBoard(player, SEASON)).rejects.toBeInstanceOf(
        UnauthorizedError,
      );
    });

    it("makes placement day 1 on first load, suggesting a lobby per 20 accepted teams", async () => {
      repo.boards = [];
      repo.log = [];
      repo.teams = [
        ...Array.from({ length: 41 }, (_, i) => team(`t${i}`, 1000 + i)),
        ...Array.from({ length: 30 }, (_, i) =>
          team(`w${i}`, 1000, true, "waitlisted"),
        ),
      ];
      const view = await service.getBoard(alice, SEASON);
      expect(view).toMatchObject({
        boardId: BOARD,
        round: 1,
        kind: "placement",
        label: "Placement day 1",
        lobbyCount: 2,
        status: "draft",
        seasonName: "S16",
        requiresAcceptance: true,
      });
      expect(view.rounds).toHaveLength(1);
      expect(view.teams).toHaveLength(71);
      expect(view.log[0]).toMatchObject({ action: "round" });
    });

    it("doesn't make a second round on the next load", async () => {
      await service.getBoard(bob, SEASON);
      expect(repo.boards).toHaveLength(1);
    });

    it("loads the round asked for, else the latest", async () => {
      await service.publish(alice, BOARD);
      await service.startRound(alice, SEASON, "placement");
      expect((await service.getBoard(bob, SEASON)).round).toBe(2);
      expect((await service.getBoard(bob, SEASON, { round: 1 })).boardId).toBe(
        BOARD,
      );
      await expect(
        service.getBoard(bob, SEASON, { round: 7 }),
      ).rejects.toBeInstanceOf(LobbyBoardValidationError);
    });

    it("grants the caller's browser a few hours of read access", async () => {
      const view = await service.getBoard(alice, SEASON, {
        viewerUserId: "nhost-user",
      });
      expect(view.viewerExpiresAt).toBe("2026-12-16T09:00:00.000Z");
      expect(repo.viewers.get("nhost-user")).toEqual(
        new Date("2026-12-16T09:00:00Z"),
      );
    });

    it("asks for no grant without a viewer", async () => {
      expect(
        (await service.getBoard(alice, SEASON)).viewerExpiresAt,
      ).toBeNull();
      expect(repo.viewers.size).toBe(0);
    });
  });

  describe("keepViewing", () => {
    it("renews the grant from now", async () => {
      await service.getBoard(alice, SEASON, { viewerUserId: "nhost-user" });
      clock = new Date("2026-12-16T08:30:00Z");
      expect(await service.keepViewing(alice, "nhost-user")).toEqual({
        viewerExpiresAt: "2026-12-16T12:30:00.000Z",
      });
      expect(repo.viewers.get("nhost-user")).toEqual(
        new Date("2026-12-16T12:30:00Z"),
      );
    });

    it("is for league admins only, so losing the role stops renewals", async () => {
      await expect(
        service.keepViewing(player, "nhost-user"),
      ).rejects.toBeInstanceOf(UnauthorizedError);
      expect(repo.viewers.size).toBe(0);
    });

    it("refuses an unknown season", async () => {
      await expect(service.getBoard(alice, "nope")).rejects.toBeInstanceOf(
        LobbyBoardValidationError,
      );
    });
  });

  describe("moveTeam", () => {
    it("places teams and keeps the order asked for", async () => {
      await move(alice, "a", 1);
      await move(alice, "b", 1, "a");
      await move(alice, "c", 1, "a"); // between a and b
      await move(alice, "d", 1); // top
      expect(repo.lobby(1)).toEqual(["d", "a", "c", "b"]);
    });

    it("writes only the moved team, and logs where it came from", async () => {
      await move(alice, "a", 1);
      await move(alice, "b", 1, "a");
      const result = await move(bob, "a", 1, "b");
      expect(result).toMatchObject({
        moved: true,
        lobby: 1,
        rank: 3 * RANK_STEP,
      });
      expect(repo.where("b")!.rank).toBe(2 * RANK_STEP);
      expect(repo.log.at(-1)).toMatchObject({
        action: "move",
        teamId: "a",
        teamName: "Team a",
        fromLobby: 1,
        fromRank: RANK_STEP,
        toLobby: 1,
        toRank: 3 * RANK_STEP,
        actorName: "Bob",
      });
    });

    it("takes a team off the board with lobby null", async () => {
      await move(alice, "a", 1);
      await move(alice, "a", null);
      expect(repo.where("a")).toBeNull();
      expect(repo.log.at(-1)).toMatchObject({
        fromLobby: 1,
        toLobby: null,
        toRank: null,
      });
    });

    it("does nothing when the team is already there", async () => {
      await move(alice, "a", 1);
      await move(alice, "b", 1, "a");
      const logged = repo.log.length;
      expect((await move(alice, "b", 1, "a")).moved).toBe(false);
      expect((await move(alice, "c", null)).moved).toBe(false);
      expect(repo.log).toHaveLength(logged);
    });

    it("refuses a lobby that doesn't exist", async () => {
      await expect(move(alice, "a", 2)).rejects.toThrow("There is no lobby 2");
      await expect(move(alice, "a", 0)).rejects.toBeInstanceOf(
        LobbyBoardValidationError,
      );
    });

    it("refuses a team from another season", async () => {
      await expect(move(alice, "someone-else", 1)).rejects.toBeInstanceOf(
        LobbyBoardValidationError,
      );
    });

    it("refuses a team someone else is holding, until the claim lapses", async () => {
      expect((await service.claimTeam(bob, BOARD, "a")).held).toBe(true);
      await expect(move(alice, "a", 1)).rejects.toThrow(
        "Bob is moving this team",
      );
      clock = new Date(clock.getTime() + 31_000);
      await expect(move(alice, "a", 1)).resolves.toMatchObject({ moved: true });
    });

    it("releases the mover's own claim", async () => {
      await service.claimTeam(alice, BOARD, "a");
      await move(alice, "a", 1);
      expect(repo.board.claims.has("a")).toBe(false);
    });

    it("is for league admins only", async () => {
      await expect(move(player, "a", 1)).rejects.toBeInstanceOf(
        UnauthorizedError,
      );
    });

    it("turns a publish that won the race into a 409", async () => {
      repo.failNextWrite = new Error(
        "Graph ql error: Lobbies are published: reopen the board to change them",
      );
      await expect(move(alice, "a", 1)).rejects.toBeInstanceOf(
        LobbyBoardStateError,
      );
    });
  });

  describe("claimTeam", () => {
    it("tells the second admin who holds the team", async () => {
      await service.claimTeam(alice, BOARD, "a");
      const second = await service.claimTeam(bob, BOARD, "a");
      expect(second.held).toBe(false);
      expect(second.claim.claimedByName).toBe("Alice");
    });

    it("lets the holder renew it", async () => {
      await service.claimTeam(alice, BOARD, "a");
      clock = new Date(clock.getTime() + 20_000);
      const renewed = await service.claimTeam(alice, BOARD, "a");
      expect(renewed.held).toBe(true);
      expect(renewed.claim.expiresAt).toBe("2026-12-16T05:00:50.000Z");
    });

    it("only releases the actor's own claim", async () => {
      await service.claimTeam(alice, BOARD, "a");
      expect(await service.releaseTeam(bob, BOARD, "a")).toEqual({
        released: false,
      });
      expect(repo.board.claims.has("a")).toBe(true);
      expect(await service.releaseTeam(alice, BOARD, "a")).toEqual({
        released: true,
      });
      expect(repo.board.claims.has("a")).toBe(false);
    });
  });

  describe("undo", () => {
    it("puts a move back", async () => {
      await move(alice, "a", 1);
      const { logId } = await move(alice, "a", null);
      await service.undo(bob, BOARD, logId!);
      expect(repo.where("a")).toMatchObject({ lobby: 1, rank: RANK_STEP });
      expect(repo.log.at(-1)).toMatchObject({
        action: "undo",
        undoesId: logId,
        actorName: "Bob",
      });
    });

    it("takes a newly placed team back off the board", async () => {
      const { logId } = await move(alice, "a", 1);
      await service.undo(alice, BOARD, logId!);
      expect(repo.where("a")).toBeNull();
    });

    it("refuses when the team has moved since", async () => {
      await service.setLobbyCount(alice, BOARD, 2);
      const { logId } = await move(alice, "a", 1);
      await move(bob, "a", 2);
      await expect(service.undo(alice, BOARD, logId!)).rejects.toThrow(
        "Team a has moved since",
      );
    });

    it("undoes an entry only once", async () => {
      const { logId } = await move(alice, "a", 1);
      await service.undo(alice, BOARD, logId!);
      await expect(service.undo(alice, BOARD, logId!)).rejects.toThrow(
        "already undone",
      );
    });

    it("refuses board-wide changes", async () => {
      await service.setLobbyCount(alice, BOARD, 2);
      await expect(
        service.undo(alice, BOARD, repo.log.at(-1)!.id),
      ).rejects.toBeInstanceOf(LobbyBoardValidationError);
    });
  });

  describe("setLobbyCount", () => {
    it("adds lobbies and logs it", async () => {
      expect(await service.setLobbyCount(alice, BOARD, 3)).toEqual({
        changed: true,
        from: 1,
        lobbyCount: 3,
      });
      expect(repo.board!.lobbyCount).toBe(3);
      expect(repo.log.at(-1)).toMatchObject({
        action: "lobbies",
        details: { from: 1, to: 3 },
      });
    });

    it("won't remove a lobby with teams in it", async () => {
      await service.setLobbyCount(alice, BOARD, 3);
      await move(alice, "a", 3);
      await expect(service.setLobbyCount(alice, BOARD, 2)).rejects.toThrow(
        "Move the teams out of lobby 3 first",
      );
    });

    it("writes nothing when the count is unchanged", async () => {
      const logged = repo.log.length;
      expect(await service.setLobbyCount(alice, BOARD, 1)).toEqual({
        changed: false,
        from: 1,
        lobbyCount: 1,
      });
      expect(repo.log).toHaveLength(logged);
    });

    it("is Head of League only", async () => {
      await expect(service.setLobbyCount(bob, BOARD, 3)).rejects.toBeInstanceOf(
        UnauthorizedError,
      );
    });

    it("refuses silly counts", async () => {
      await expect(
        service.setLobbyCount(alice, BOARD, 0),
      ).rejects.toBeInstanceOf(LobbyBoardValidationError);
      await expect(
        service.setLobbyCount(alice, BOARD, 1.5),
      ).rejects.toBeInstanceOf(LobbyBoardValidationError);
    });
  });

  describe("seedByElo", () => {
    it("fills the lobbies Head of League set with accepted teams by ELO", async () => {
      repo.teams.push(team("gone", 99999, false));
      repo.teams.push(team("wait", 99999, true, "waitlisted"));
      repo.teams.push(
        ...Array.from({ length: 40 }, (_, i) => team(`x${i}`, 100 + i)),
      );
      await service.setLobbyCount(alice, BOARD, 2);
      await move(alice, "wait", 1);
      expect(await service.seedByElo(bob, BOARD)).toEqual({
        placed: 40,
        replaced: 1,
        left: 4,
        lobbyCount: 2,
      });
      expect(repo.lobby(1).slice(0, 4)).toEqual(["a", "b", "c", "d"]);
      expect(repo.lobby(2)).toHaveLength(20);
      expect(repo.where("gone")).toBeNull();
      expect(repo.where("wait")).toBeNull();
      expect(repo.log.at(-1)).toMatchObject({
        action: "seed",
        details: { placed: 40, replaced: 1, left: 4, lobbyCount: 2 },
      });
    });

    it("waits while someone else holds a team", async () => {
      await service.claimTeam(bob, BOARD, "a");
      await expect(service.seedByElo(alice, BOARD)).rejects.toThrow(
        "Bob is moving a team",
      );
    });
  });

  describe("setWaitlisted", () => {
    it("lets any league admin waitlist an accepted team, and logs it", async () => {
      expect(await service.setWaitlisted(bob, BOARD, "a", true)).toEqual({
        changed: true,
        reviewStatus: "waitlisted",
      });
      expect(repo.teams.find((t) => t.teamId === "a")!.reviewStatus).toBe(
        "waitlisted",
      );
      expect(repo.log.at(-1)).toMatchObject({
        action: "waitlist",
        teamId: "a",
        actorName: "Bob",
      });
    });

    it("accepts a waitlisted team, recording the reviewer", async () => {
      repo.teams.push(team("w", null, true, "waitlisted"));
      expect(await service.setWaitlisted(alice, BOARD, "w", false)).toEqual({
        changed: true,
        reviewStatus: "accepted",
      });
      expect(repo.reviewers).toEqual(["alice-player"]);
      expect(repo.log.at(-1)).toMatchObject({ action: "accept" });
    });

    it("leaves a placed team where it is: waitlisted teams can play placements", async () => {
      await move(alice, "a", 1);
      await service.setWaitlisted(alice, BOARD, "a", true);
      expect(repo.where("a")).toMatchObject({ lobby: 1 });
    });

    it("works on a published round, since it changes the team, not the lobbies", async () => {
      await service.publish(alice, BOARD);
      await expect(
        service.setWaitlisted(bob, BOARD, "a", true),
      ).resolves.toMatchObject({ changed: true });
    });

    it("writes nothing when the team is already there", async () => {
      const logged = repo.log.length;
      expect(await service.setWaitlisted(alice, BOARD, "a", false)).toEqual({
        changed: false,
        reviewStatus: "accepted",
      });
      expect(repo.log).toHaveLength(logged);
    });

    it("refuses a team that is neither accepted nor waitlisted", async () => {
      repo.teams.push(team("p", null, true, "pending"));
      await expect(
        service.setWaitlisted(alice, BOARD, "p", true),
      ).rejects.toBeInstanceOf(LobbyBoardValidationError);
      await expect(
        service.setWaitlisted(alice, BOARD, "nope", true),
      ).rejects.toBeInstanceOf(LobbyBoardValidationError);
    });

    it("refuses when the application changed since", async () => {
      repo.staleApplication = "a";
      await expect(
        service.setWaitlisted(alice, BOARD, "a", true),
      ).rejects.toBeInstanceOf(LobbyBoardStateError);
    });

    it("refuses a season with no applications", async () => {
      repo.season!.applicationFormId = null;
      await expect(
        service.setWaitlisted(alice, BOARD, "a", true),
      ).rejects.toThrow("no waitlist");
    });

    it("is for league admins only", async () => {
      await expect(
        service.setWaitlisted(player, BOARD, "a", true),
      ).rejects.toBeInstanceOf(UnauthorizedError);
    });
  });

  describe("startRound", () => {
    beforeEach(async () => {
      await service.setLobbyCount(alice, BOARD, 2);
      await move(alice, "a", 1);
      await move(alice, "b", 2);
    });

    it("copies the published round's lobbies into the next placement day", async () => {
      await service.publish(alice, BOARD);
      expect(await service.startRound(alice, SEASON, "placement")).toEqual({
        boardId: "board-2",
        round: 2,
        kind: "placement",
        label: "Placement day 2",
        copied: 2,
      });
      expect(repo.board).toMatchObject({ status: "draft", lobbyCount: 2 });
      expect(repo.lobby(1)).toEqual(["a"]);
      expect(repo.lobby(2)).toEqual(["b"]);
    });

    it("lets the new round move teams without touching the one before", async () => {
      await service.publish(alice, BOARD);
      await service.startRound(alice, SEASON, "placement");
      await service.moveTeam(bob, {
        boardId: "board-2",
        teamId: "b",
        lobby: 1,
        afterTeamId: "a",
      });
      expect(repo.lobby(1)).toEqual(["a", "b"]);
      expect(repo.lobby(1, repo.boards[0])).toEqual(["a"]);
    });

    it("refuses until the latest round is published", async () => {
      await expect(
        service.startRound(alice, SEASON, "placement"),
      ).rejects.toThrow("Publish Placement day 1");
    });

    it("ends with the final divisions", async () => {
      await service.publish(alice, BOARD);
      expect((await service.startRound(alice, SEASON, "divisions")).label).toBe(
        "Final divisions",
      );
      await service.publish(alice, "board-2");
      await expect(
        service.startRound(alice, SEASON, "placement"),
      ).rejects.toThrow("last round");
    });

    it("only reopens the latest round", async () => {
      await service.publish(alice, BOARD);
      await service.startRound(alice, SEASON, "placement");
      await expect(service.reopen(alice, BOARD)).rejects.toThrow(
        "Placement day 2 has started",
      );
    });

    it("is Head of League only", async () => {
      await service.publish(alice, BOARD);
      await expect(
        service.startRound(bob, SEASON, "placement"),
      ).rejects.toBeInstanceOf(UnauthorizedError);
    });
  });

  describe("publish and reopen", () => {
    it("freezes the board, then reopens it", async () => {
      await move(alice, "a", 1);
      expect(await service.publish(alice, BOARD)).toEqual({ unsorted: 3 });
      expect(repo.board!.status).toBe("published");
      await expect(move(bob, "b", 1)).rejects.toThrow("Lobbies are published");
      await expect(service.claimTeam(bob, BOARD, "b")).rejects.toBeInstanceOf(
        LobbyBoardStateError,
      );
      await expect(
        service.setLobbyCount(alice, BOARD, 2),
      ).rejects.toBeInstanceOf(LobbyBoardStateError);

      await service.reopen(alice, BOARD);
      expect(repo.board!.status).toBe("draft");
      await expect(move(bob, "b", 1)).resolves.toMatchObject({ moved: true });
      expect(repo.log.map((entry) => entry.action)).toEqual([
        "round",
        "move",
        "publish",
        "reopen",
        "move",
      ]);
    });

    it("doesn't count waitlisted teams as unsorted", async () => {
      repo.teams.push(team("w", null, true, "waitlisted"));
      expect(await service.publish(alice, BOARD)).toEqual({ unsorted: 4 });
    });

    it("drops every claim on publish", async () => {
      await service.claimTeam(bob, BOARD, "a");
      await service.publish(alice, BOARD);
      expect(repo.board.claims.size).toBe(0);
    });

    it("refuses to publish twice or reopen a draft", async () => {
      await service.publish(alice, BOARD);
      await expect(service.publish(alice, BOARD)).rejects.toBeInstanceOf(
        LobbyBoardStateError,
      );
      await service.reopen(alice, BOARD);
      await expect(service.reopen(alice, BOARD)).rejects.toThrow(
        "aren't published",
      );
    });

    it("is Head of League only; other league admins only sort", async () => {
      await expect(service.publish(bob, BOARD)).rejects.toBeInstanceOf(
        UnauthorizedError,
      );
      expect(repo.board!.status).toBe("draft");
      await service.publish(alice, BOARD);
      await expect(service.reopen(bob, BOARD)).rejects.toBeInstanceOf(
        UnauthorizedError,
      );
      expect(repo.board!.status).toBe("published");
    });
  });
});
