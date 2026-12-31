import {
  BoardLobby,
  LobbyBoardLogEntry,
  LobbyBoardState,
  LobbyBoardTeam,
  LobbyClaim,
  LobbyRound,
  nextLobbyRound,
  RANK_STEP,
  roundLabel,
  sortLobbies,
} from "../../src/models/lobby-board";
import {
  BoardActor,
  LobbyBoardRepository,
  LobbyChanges,
  LogWrite,
  NewRound,
  PlacementDay,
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
  overrides: Partial<LobbyBoardTeam> = {},
): LobbyBoardTeam => ({
  teamId,
  teamName: `Team ${teamId}`,
  teamStatus: "pending",
  reviewStatus: "accepted",
  affinityScore: null,
  combinedElo,
  eloKnown: 3,
  averagePreviousDivision: null,
  returningPlayers: 0,
  players: [],
  submittedAt: "2026-12-01T00:00:00Z",
  teamNoDays: "Open schedule",
  teamCompKnowledge: "",
  additionalComments: "",
  review: null,
  publishedLobbies: [],
  ...overrides,
});

type FakeBoard = Omit<NewRound, "lobbies"> & {
  boardId: string;
  lobbies: BoardLobby[];
  placements: PlacementWrite[];
  status: "draft" | "published";
  publishedByName: string | null;
  claims: Map<string, LobbyClaim>;
};

/** The boards in memory, with the same rules the real tables and triggers have. */
class FakeRepo extends LobbyBoardRepository {
  takesApplications = true;
  teams: LobbyBoardTeam[] = [];
  placementDays: PlacementDay[] = [
    { id: "day-1", number: 1 },
    { id: "day-2", number: 2 },
  ];
  boards: FakeBoard[] = [];
  log: (LobbyBoardLogEntry & { boardId: string })[] = [];
  failNextWrite: Error | null = null;
  /** Another admin starts the round just before this one's insert. */
  loseNextRound = false;

  constructor() {
    super(new DbMock());
  }

  override async getSeasonTeams(seasonId: string) {
    return seasonId === SEASON
      ? {
          seasonName: "S16",
          takesApplications: this.takesApplications,
          teams: this.teams.map((t) => ({ ...t })),
        }
      : null;
  }

  override async getTeam(teamId: string) {
    const found = this.teams.find((t) => t.teamId === teamId);
    return found ? { ...found, seasonId: SEASON } : null;
  }

  override async getRounds(seasonId: string) {
    return {
      rounds: this.boards
        .filter((b) => b.seasonId === seasonId)
        .sort((a, b) => this.dayNumber(a) - this.dayNumber(b))
        .map((b) => this.toRound(b)),
      placementDays: this.placementDays,
    };
  }

  override async createRound(
    round: NewRound,
    actor: BoardActor,
    _now: Date,
    log: LogWrite,
  ) {
    if (this.loseNextRound || this.boards.some((b) => b.round === round.round))
      return null;
    const boardId = this.newId("board");
    const lobbies = round.lobbies.map((lobby) => ({
      ...lobby,
      lobbyId: this.newId("lobby"),
    }));
    this.boards.push({
      ...round,
      boardId,
      lobbies: lobbies.map(({ teams: _, ...lobby }) => lobby),
      placements: lobbies.flatMap(({ lobbyId, teams }) =>
        teams.map((placed) => ({ ...placed, lobbyId })),
      ),
      status: "draft",
      publishedByName: null,
      claims: new Map(),
    });
    this.addLog(boardId, actor, log);
    return boardId;
  }

  override async getBoard(boardId: string): Promise<LobbyBoardState | null> {
    const board = this.find(boardId);
    return board
      ? {
          ...this.toRound(board),
          seasonId: board.seasonId,
          publishedAt: null,
          publishedByName: board.publishedByName,
          updatedAt: this.updatedAt,
          lobbies: sortLobbies(board.lobbies),
          placements: board.placements.map((p) => ({
            ...p,
            placedByName: "",
            updatedAt: "2026-12-16T00:00:00Z",
          })),
          claims: [...board.claims.values()],
        }
      : null;
  }

  override async getLiveBoard(boardId: string) {
    const { rounds, placementDays } = await this.getRounds(SEASON);
    return {
      ...(await this.getBoard(boardId))!,
      rounds,
      nextRound: nextLobbyRound(rounds, placementDays),
      log: this.log.filter((entry) => entry.boardId === boardId).reverse(),
    };
  }

  override async getLogEntry(id: string) {
    const entry = this.log.find((e) => e.id === id);
    return entry
      ? { ...entry, undone: this.log.some((e) => e.undoesId === id) }
      : null;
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

  /** Another admin's change just before one is saved. True to do it again before the next. */
  beforeSave: (() => Promise<unknown>) | null = null;

  /** Whether the board is still as it was read and, to move a team, nobody else holds it (null: any). */
  private async canSave(
    { boardId, updatedAt }: Pick<LobbyBoardState, "boardId" | "updatedAt">,
    hold?: { teamId: string | null; actor: BoardActor; now: Date },
  ) {
    const change = this.beforeSave;
    this.beforeSave = null;
    if ((await change?.()) === true) this.beforeSave = change;
    const held = [...this.find(boardId)!.claims.values()].some(
      (claim) =>
        hold &&
        (hold.teamId ?? claim.teamId) === claim.teamId &&
        claim.claimedByDiscordId !== hold.actor.discordId &&
        new Date(claim.expiresAt) > hold.now,
    );
    return updatedAt === this.updatedAt && !held;
  }

  override async writeMove(
    read: LobbyBoardState,
    actor: BoardActor,
    now: Date,
    change: {
      upserts: PlacementWrite[];
      removeTeamId: string | null;
      releaseTeamId: string;
    },
    log: LogWrite,
  ) {
    const { boardId } = read;
    const teamId = change.releaseTeamId;
    if (!(await this.canSave(read, { teamId, actor, now }))) return null;
    const board = this.writable(boardId);
    board.placements = board.placements.filter(
      (p) => p.teamId !== change.removeTeamId,
    );
    this.upsert(board, change.upserts);
    await this.releaseClaim(boardId, change.releaseTeamId, actor.discordId);
    return this.addLog(boardId, actor, log);
  }

  override async writeSeed(
    read: LobbyBoardState,
    actor: BoardActor,
    now: Date,
    placements: PlacementWrite[],
    log: LogWrite,
  ) {
    const { boardId } = read;
    if (!(await this.canSave(read, { teamId: null, actor, now }))) return false;
    this.upsert(this.writable(boardId), placements);
    this.addLog(boardId, actor, log);
    return true;
  }

  /** Every write to a board adds to the log. */
  private get updatedAt() {
    return `write-${this.log.length}`;
  }

  override async writeLobbies(
    read: LobbyBoardState,
    actor: BoardActor,
    _now: Date,
    change: LobbyChanges,
    log: LogWrite,
  ) {
    const { boardId } = read;
    if (!(await this.canSave(read))) return null;
    const board = this.writable(boardId);
    const { add, edit, removeIds } = change;
    const added = add.map((lobby) => ({
      ...lobby,
      lobbyId: this.newId("lobby"),
    }));
    board.lobbies = [
      ...board.lobbies
        .filter((l) => !removeIds.includes(l.lobbyId))
        .map((l) => ({ ...l, ...edit.find((e) => e.lobbyId === l.lobbyId) })),
      ...added,
    ];
    this.lobbyWrites.push(change);
    this.addLog(boardId, actor, log);
    return added;
  }

  lobbyWrites: LobbyChanges[] = [];

  override async setStatus(
    { boardId, status }: Pick<LobbyBoardState, "boardId" | "status">,
    actor: BoardActor,
    _now: Date,
    to: "draft" | "published",
    log: LogWrite,
  ) {
    const board = this.find(boardId);
    if (board?.status !== status) return false;
    board.status = to;
    board.publishedByName = to === "published" ? actor.name : null;
    board.claims.clear();
    this.addLog(boardId, actor, log);
    return true;
  }

  /** The round started last. */
  get board(): FakeBoard {
    return this.boards[this.boards.length - 1];
  }

  where(teamId: string, board = this.board) {
    return board.placements.find((p) => p.teamId === teamId) ?? null;
  }

  /** The id of the Nth lobby, from 1. */
  lobbyId(position: number, board = this.board) {
    return sortLobbies(board.lobbies)[position - 1].lobbyId;
  }

  /** The teams in the Nth lobby, in order. */
  lobby(position: number, board = this.board) {
    const id = this.lobbyId(position, board);
    return board.placements
      .filter((p) => p.lobbyId === id)
      .sort((a, b) => a.rank - b.rank)
      .map((p) => p.teamId);
  }

  names(board = this.board) {
    return sortLobbies(board.lobbies).map((l) => l.name);
  }

  /** Orders the rounds: by placement day, then the final divisions. */
  private dayNumber({ matchDayId }: FakeBoard) {
    return (
      this.placementDays.find((d) => d.id === matchDayId)?.number ?? Infinity
    );
  }

  private toRound(board: FakeBoard): LobbyRound {
    const { boardId, round, kind, matchDayId, status } = board;
    const day = this.placementDays.find((d) => d.id === matchDayId);
    const label = roundLabel(kind, day?.number ?? null);
    return { boardId, round, kind, matchDayId, label, status };
  }

  private ids = 0;

  /** The database's ids. */
  private newId(of: string) {
    return `${of}-${++this.ids}`;
  }

  private find(boardId: string) {
    return this.boards.find((b) => b.boardId === boardId);
  }

  private upsert(board: FakeBoard, placements: PlacementWrite[]) {
    const ids = new Set(placements.map((p) => p.teamId));
    board.placements = [
      ...board.placements.filter((p) => !ids.has(p.teamId)),
      ...placements,
    ];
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
      fromLobbyId: log.fromLobbyId ?? null,
      fromLobbyName: log.fromLobbyName ?? null,
      fromRank: log.fromRank ?? null,
      toLobbyId: log.toLobbyId ?? null,
      toLobbyName: log.toLobbyName ?? null,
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
  /** The first round's board. */
  let BOARD: string;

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

  /** Moves a team to the first round's Nth lobby, or with null back to its list. */
  const move = (
    actor: Actor,
    teamId: string,
    lobby: number | null,
    afterTeamId: string | null = null,
  ) =>
    service.moveTeam(actor, {
      boardId: BOARD,
      teamId,
      lobbyId: lobby === null ? null : repo.lobbyId(lobby, repo.boards[0]),
      afterTeamId,
    });
  const setTeam = (teamId: string, changes: Partial<LobbyBoardTeam>) =>
    Object.assign(
      repo.teams.find((t) => t.teamId === teamId)!,
      changes,
    );

  /** The longest each wait between tries could have been. */
  let waits: number[];

  beforeEach(async () => {
    waits = [];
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
      async (maxMs) => void waits.push(maxMs),
    );
    BOARD = (await service.getBoard(alice, SEASON)).boardId;
  });

  describe("getBoard", () => {
    it("is for league admins only", async () => {
      await expect(service.getBoard(player, SEASON)).rejects.toBeInstanceOf(
        UnauthorizedError,
      );
    });

    it("makes placement day 1 on first load, suggesting a lobby per 20 accepted or pending teams", async () => {
      repo.boards = [];
      repo.log = [];
      repo.teams = [
        ...Array.from({ length: 21 }, (_, i) => team(`t${i}`, 1000 + i)),
        ...Array.from({ length: 20 }, (_, i) =>
          team(`p${i}`, 1000, { reviewStatus: "pending" }),
        ),
        ...Array.from({ length: 30 }, (_, i) =>
          team(`w${i}`, 1000, { reviewStatus: "waitlisted" }),
        ),
      ];
      const view = await service.getBoard(bob, SEASON);
      expect(view).toMatchObject({
        round: 1,
        kind: "placement",
        matchDayId: "day-1",
        label: "Placement Day 1",
        status: "draft",
        seasonName: "S16",
        takesApplications: true,
        nextRound: { kind: "placement", label: "Placement Day 2" },
        serverTime: "2026-12-16T05:00:00.000Z",
      });
      expect(view.lobbies).toMatchObject([
        { name: "Lobby 1", division: "Division1" },
        { name: "Lobby 2", division: "Division2" },
      ]);
      expect(view.rounds).toHaveLength(1);
      expect(view.teams).toHaveLength(71);
      expect(view.log[0]).toMatchObject({ action: "round" });
    });

    it("starts with the final divisions when the schedule has no placement days", async () => {
      repo.boards = [];
      repo.placementDays = [];
      const view = await service.getBoard(alice, SEASON);
      expect(view).toMatchObject({
        kind: "divisions",
        matchDayId: null,
        label: "Final divisions",
        nextRound: null,
      });
      expect(view.lobbies[0].name).toBe("Division 1");
    });

    it("doesn't make a second round on the next load", async () => {
      await service.getBoard(bob, SEASON);
      expect(repo.boards).toHaveLength(1);
    });

    it("loads the round asked for, else the latest", async () => {
      await service.publish(alice, BOARD);
      await service.startRound(alice, SEASON);
      expect((await service.getBoard(bob, SEASON)).round).toBe(2);
      expect((await service.getBoard(bob, SEASON, { round: 1 })).boardId).toBe(
        BOARD,
      );
      await expect(
        service.getBoard(bob, SEASON, { round: 7 }),
      ).rejects.toBeInstanceOf(LobbyBoardValidationError);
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
      const lobbyId = repo.lobbyId(1);
      const result = await move(bob, "a", 1, "b");
      expect(result).toMatchObject({
        moved: true,
        lobbyId,
        rank: 3 * RANK_STEP,
      });
      expect(repo.where("b")!.rank).toBe(2 * RANK_STEP);
      expect(repo.log.at(-1)).toMatchObject({
        action: "move",
        teamId: "a",
        teamName: "Team a",
        fromLobbyId: lobbyId,
        fromLobbyName: "Lobby 1",
        fromRank: RANK_STEP,
        toLobbyId: lobbyId,
        toLobbyName: "Lobby 1",
        toRank: 3 * RANK_STEP,
        actorName: "Bob",
      });
    });

    it("takes a team back to its list with no lobby", async () => {
      await move(alice, "a", 1);
      await move(alice, "a", null);
      expect(repo.where("a")).toBeNull();
      expect(repo.log.at(-1)).toMatchObject({
        fromLobbyName: "Lobby 1",
        toLobbyId: null,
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

    it.each(["waitlisted", "pending"] as const)(
      "places a team whose review is %s",
      async (reviewStatus) => {
        setTeam("a", { reviewStatus });
        await expect(move(bob, "a", 1)).resolves.toMatchObject({ moved: true });
      },
    );

    it("won't place a dropped or rejected team, but takes one out of its lobby", async () => {
      await move(alice, "a", 1);
      await move(alice, "b", 1);
      setTeam("a", { teamStatus: "dropped" });
      setTeam("b", { reviewStatus: "rejected" });
      await expect(move(alice, "a", 1, "b")).rejects.toThrow(
        "Team a has dropped",
      );
      await expect(move(alice, "b", 1, "a")).rejects.toThrow(
        "Team b is rejected",
      );
      expect(repo.lobby(1)).toEqual(["b", "a"]);
      await move(alice, "a", null);
      await move(alice, "b", null);
      expect(repo.lobby(1)).toEqual([]);
    });

    it("refuses a lobby that isn't in the round", async () => {
      await expect(
        service.moveTeam(alice, {
          boardId: BOARD,
          teamId: "a",
          lobbyId: "another-round's",
          afterTeamId: null,
        }),
      ).rejects.toThrow("already removed that lobby");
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

    it("doesn't bring back a team someone else moved out while it renumbers the lobby", async () => {
      await move(alice, "a", 1);
      await move(alice, "b", 1, "a");
      await move(alice, "c", 1, "b");
      // No room left between a and b.
      repo.where("b")!.rank = repo.where("a")!.rank + 1e-9;
      repo.beforeSave = () => move(bob, "c", null);
      await move(alice, "d", 1, "a");
      expect(repo.lobby(1)).toEqual(["a", "d", "b"]);
      expect(repo.where("c")).toBeNull();
    });

    it("is refused when someone starts holding the team before it's saved", async () => {
      repo.beforeSave = () => service.claimTeam(bob, BOARD, "a");
      await expect(move(alice, "a", 1)).rejects.toThrow(
        "Bob is moving this team",
      );
      expect(repo.where("a")).toBeNull();
      expect(repo.board.claims.get("a")?.claimedByName).toBe("Bob");
    });

    it("isn't held up by someone holding another team", async () => {
      await service.claimTeam(bob, BOARD, "b");
      await expect(move(alice, "a", 1)).resolves.toMatchObject({ moved: true });
    });

    it("waits longer than a save takes between tries, and longer each time", async () => {
      let changes = 0;
      repo.beforeSave = async () => {
        await move(bob, "b", ++changes % 2 ? 1 : null);
        return changes < 4;
      };
      await expect(move(alice, "a", 1)).resolves.toMatchObject({ moved: true });
      expect(waits).toEqual([300, 600, 900, 1200]);
    });

    it("gives up when the board keeps changing", async () => {
      let tries = 0;
      repo.beforeSave = async () => {
        await move(bob, "b", ++tries % 2 ? 1 : null);
        return true;
      };
      await expect(move(alice, "a", 1)).rejects.toThrow(
        "The board changed, try again",
      );
      expect(tries).toBe(5);
      expect(repo.where("a")).toBeNull();
    });

    it("releases the mover's own claim", async () => {
      await service.claimTeam(alice, BOARD, "a");
      await move(alice, "a", 1);
      expect(repo.board.claims.has("a")).toBe(false);
    });

    it("releases the mover's claim when the team stays put", async () => {
      await move(alice, "a", 1);
      for (const [teamId, lobby] of [
        ["a", 1],
        ["c", null],
      ] as const) {
        await service.claimTeam(alice, BOARD, teamId);
        expect((await move(alice, teamId, lobby)).moved).toBe(false);
        expect((await service.claimTeam(bob, BOARD, teamId)).held).toBe(true);
      }
    });

    it("releases the mover's claim when the move is refused, but nobody else's", async () => {
      await service.claimTeam(alice, BOARD, "a");
      setTeam("a", { teamStatus: "dropped" });
      await expect(move(alice, "a", 1)).rejects.toThrow("has dropped");
      expect((await service.claimTeam(bob, BOARD, "a")).held).toBe(true);
      await expect(move(alice, "a", 1)).rejects.toThrow("has dropped");
      expect(repo.board.claims.get("a")?.claimedByName).toBe("Bob");
    });

    it("is for league admins only", async () => {
      await expect(move(player, "a", 1)).rejects.toBeInstanceOf(
        UnauthorizedError,
      );
    });

    it.each([
      [
        "a publish",
        "Lobbies are published: reopen the board to change them",
        "Lobbies are published",
      ],
      [
        "removing the lobby",
        'violates foreign key constraint "league_lobby_placements_lobby_fkey"',
        "Someone else changed that lobby",
      ],
    ])(
      "turns %s that won the race into a 409",
      async (_race, message, shown) => {
        repo.failNextWrite = new Error(`Graph ql error: ${message}`);
        const failed = move(alice, "a", 1);
        await expect(failed).rejects.toBeInstanceOf(LobbyBoardStateError);
        await expect(failed).rejects.toThrow(shown);
      },
    );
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
      expect(repo.where("a")).toMatchObject({
        lobbyId: repo.lobbyId(1),
        rank: RANK_STEP,
      });
      expect(repo.log.at(-1)).toMatchObject({
        action: "undo",
        undoesId: logId,
        toLobbyName: "Lobby 1",
        actorName: "Bob",
      });
    });

    describe("in a lobby that changed since", () => {
      /** Lobby 1 is a, b, c, d; then b goes to its list. */
      let logId: string;
      beforeEach(async () => {
        await move(alice, "a", 1);
        await move(alice, "b", 1, "a");
        await move(alice, "c", 1, "b");
        await move(alice, "d", 1, "c");
        logId = (await move(alice, "b", null)).logId!;
      });
      const undone = async () => {
        await service.undo(alice, BOARD, logId);
        return repo.lobby(1);
      };

      it("goes below the team it was below", async () => {
        await move(alice, "a", 1, "d");
        expect(await undone()).toEqual(["c", "d", "a", "b"]);
      });

      it("goes above the team it was above when that one has left", async () => {
        await move(alice, "a", null);
        await move(alice, "c", 1, "d");
        expect(await undone()).toEqual(["d", "b", "c"]);
      });

      it("goes to the bottom when both have left", async () => {
        await move(alice, "a", null);
        await move(alice, "c", null);
        expect(await undone()).toEqual(["d", "b"]);
      });

      it("goes back to the top when it was first", async () => {
        logId = (await move(alice, "a", null)).logId!;
        await move(alice, "d", 1);
        expect(await undone()).toEqual(["a", "d", "c"]);
      });

      it("isn't thrown off by new numbers for the same order", async () => {
        const { placements } = repo.board;
        placements.sort((x, y) => x.rank - y.rank);
        placements.forEach((p, i) => (p.rank = (i + 10) * RANK_STEP));
        expect(await undone()).toEqual(["a", "b", "c", "d"]);
      });

      it("keeps the move before it undoable", async () => {
        const earlier = repo.log.find(
          (e) => e.teamId === "b" && e.action === "move",
        )!;
        await undone();
        await service.undo(alice, BOARD, earlier.id);
        expect(repo.where("b")).toBeNull();
      });
    });

    it("takes a newly placed team back to its list", async () => {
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

    it("is refused when the team is moved or held before it's saved", async () => {
      await service.setLobbyCount(alice, BOARD, 2);
      const { logId } = await move(alice, "a", 1);
      repo.beforeSave = () => service.claimTeam(bob, BOARD, "a");
      await expect(service.undo(alice, BOARD, logId!)).rejects.toThrow(
        "Bob is moving this team",
      );
      await service.releaseTeam(bob, BOARD, "a");
      repo.beforeSave = () => move(bob, "a", 2);
      await expect(service.undo(alice, BOARD, logId!)).rejects.toThrow(
        "Team a has moved since",
      );
      expect(repo.lobby(2)).toEqual(["a"]);
    });

    it("undoes an entry only once", async () => {
      const { logId } = await move(alice, "a", 1);
      await service.undo(alice, BOARD, logId!);
      await expect(service.undo(alice, BOARD, logId!)).rejects.toThrow(
        "already undone",
      );
    });

    it("refuses the second of two undos at once", async () => {
      const { logId } = await move(alice, "a", 1);
      repo.failNextWrite = new Error(
        'Graph ql error: duplicate key value violates unique constraint "league_lobby_board_log_undoes_id_key"',
      );
      await expect(service.undo(alice, BOARD, logId!)).rejects.toThrow(
        "already undone",
      );
    });

    it("refuses when the lobby it came from is gone", async () => {
      await service.setLobbyCount(alice, BOARD, 2);
      await move(alice, "a", 2);
      const { logId } = await move(alice, "a", 1);
      await service.setLobbyCount(alice, BOARD, 1);
      await expect(service.undo(alice, BOARD, logId!)).rejects.toThrow(
        "Lobby 2 has been removed since",
      );
    });

    it("won't put a team that dropped since back in a lobby", async () => {
      await move(alice, "a", 1);
      const { logId } = await move(alice, "a", null);
      setTeam("a", { teamStatus: "dropped" });
      await expect(service.undo(alice, BOARD, logId!)).rejects.toThrow(
        "Team a has dropped",
      );
    });

    it("refuses board-wide changes", async () => {
      await service.setLobbyCount(alice, BOARD, 2);
      await expect(
        service.undo(alice, BOARD, repo.log.at(-1)!.id),
      ).rejects.toBeInstanceOf(LobbyBoardValidationError);
    });
  });

  describe("lobbies", () => {
    beforeEach(async () => {
      await service.setLobbyCount(alice, BOARD, 3);
    });

    it("adds and removes lobbies at the weak end, and logs it", async () => {
      const first = repo.lobbyId(1);
      const { changed, lobbies } = await service.setLobbyCount(alice, BOARD, 9);
      expect(changed).toBe(true);
      expect(lobbies).toHaveLength(9);
      expect(lobbies[0].lobbyId).toBe(first);
      // Division 8 is core's lowest.
      expect(lobbies[8]).toMatchObject({
        name: "Lobby 9",
        division: "Division8",
      });
      expect(repo.log.at(-1)).toMatchObject({
        action: "lobbies",
        details: { change: "count", from: 3, to: 9 },
      });
      await service.setLobbyCount(alice, BOARD, 1);
      expect(repo.names()).toEqual(["Lobby 1"]);
    });

    it("won't remove a lobby with teams in it", async () => {
      await move(alice, "a", 3);
      await expect(service.setLobbyCount(alice, BOARD, 2)).rejects.toThrow(
        "Move the teams out of Lobby 3 first",
      );
      await expect(
        service.removeLobby(alice, BOARD, repo.lobbyId(3)),
      ).rejects.toThrow("Move the teams out of Lobby 3 first");
    });

    it("writes nothing when nothing changes", async () => {
      const logged = repo.log.length;
      const same = { changed: false };
      expect(await service.setLobbyCount(alice, BOARD, 3)).toMatchObject(same);
      expect(
        await service.moveLobby(alice, BOARD, repo.lobbyId(1), "up"),
      ).toMatchObject(same);
      expect(
        await service.moveLobby(alice, BOARD, repo.lobbyId(3), "down"),
      ).toMatchObject(same);
      expect(
        await service.editLobby(alice, BOARD, repo.lobbyId(1), {
          name: " Lobby 1 ",
        }),
      ).toMatchObject(same);
      expect(repo.log).toHaveLength(logged);
    });

    it.each([0, 1.5, 51])("refuses a count of %p", async (count) => {
      await expect(
        service.setLobbyCount(alice, BOARD, count),
      ).rejects.toBeInstanceOf(LobbyBoardValidationError);
    });

    it("adds a lobby between two others, writing only the new one", async () => {
      await move(alice, "b", 2);
      const { lobbies } = await service.addLobby(alice, BOARD, repo.lobbyId(1));
      expect(repo.names()).toEqual([
        "Lobby 1",
        "Lobby 4",
        "Lobby 2",
        "Lobby 3",
      ]);
      expect(lobbies.map((l) => l.lobbyId)).toEqual(
        [1, 2, 3, 4].map((n) => repo.lobbyId(n)),
      );
      expect(repo.lobbyWrites.at(-1)).toMatchObject({
        add: [{ name: "Lobby 4", division: "Division2" }],
        edit: [],
        removeIds: [],
      });
      expect(repo.lobby(3)).toEqual(["b"]);
      await service.addLobby(alice, BOARD, null);
      expect(repo.names()[0]).toBe("Lobby 5");
    });

    it("renames a lobby and sets its division", async () => {
      await service.editLobby(alice, BOARD, repo.lobbyId(1), {
        name: " Lobby 1.5a ",
        division: "Division2",
      });
      expect(repo.board.lobbies).toContainEqual(
        expect.objectContaining({
          name: "Lobby 1.5a",
          division: "Division2",
        }),
      );
      expect(repo.log.at(-1)!.details).toEqual({
        change: "edit",
        name: "Lobby 1",
        newName: "Lobby 1.5a",
        division: "Division2",
      });
    });

    it("keeps both of two edits made at once", async () => {
      const id = repo.lobbyId(1);
      repo.beforeSave = () =>
        service.editLobby(alice, BOARD, id, { name: "Lobby 1.5a" });
      await service.editLobby(alice, BOARD, id, { division: "Division2" });
      expect(repo.board.lobbies.find((l) => l.lobbyId === id)).toMatchObject({
        name: "Lobby 1.5a",
        division: "Division2",
      });
    });

    it.each(["edit", "remove"] as const)(
      "refuses to %s a lobby someone else just removed, and logs only the removal",
      async (change) => {
        const id = repo.lobbyId(3);
        repo.beforeSave = () => service.removeLobby(alice, BOARD, id);
        const logged = repo.log.length;
        const refused =
          change === "edit"
            ? service.editLobby(alice, BOARD, id, { name: "x" })
            : service.removeLobby(alice, BOARD, id);
        await expect(refused).rejects.toThrow(
          "Someone else has already removed that lobby",
        );
        expect(repo.names()).toEqual(["Lobby 1", "Lobby 2"]);
        expect(repo.log.slice(logged).map((e) => e.details)).toEqual([
          { change: "remove", name: "Lobby 3" },
        ]);
      },
    );

    it("won't remove a lobby someone else just put a team in", async () => {
      const id = repo.lobbyId(3);
      repo.beforeSave = () => move(bob, "a", 3);
      await expect(service.removeLobby(alice, BOARD, id)).rejects.toThrow(
        "Move the teams out of Lobby 3 first",
      );
    });

    it("counts from the lobbies there are when two admins set the count at once", async () => {
      repo.beforeSave = () => service.setLobbyCount(alice, BOARD, 5);
      const { changed } = await service.setLobbyCount(alice, BOARD, 5);
      expect(changed).toBe(false);
      expect(repo.names()).toHaveLength(5);
    });

    it("refuses an empty or endless name, and a division that doesn't exist", async () => {
      const edit = (changes: { name?: string; division?: never }) =>
        service.editLobby(alice, BOARD, repo.lobbyId(1), changes);
      for (const changes of [
        { name: "  " },
        { name: "x".repeat(41) },
        { division: "Division9" as never },
      ]) {
        await expect(edit(changes)).rejects.toBeInstanceOf(
          LobbyBoardValidationError,
        );
      }
    });

    it("moves a lobby with its teams, writing one lobby and no placements", async () => {
      await move(alice, "a", 3);
      const id = repo.lobbyId(3);
      await service.moveLobby(alice, BOARD, id, "up");
      expect(repo.names()).toEqual(["Lobby 1", "Lobby 3", "Lobby 2"]);
      expect(repo.lobbyWrites.at(-1)).toEqual({
        add: [],
        edit: [{ lobbyId: id, rank: expect.any(Number) }],
        removeIds: [],
      });
      expect(repo.lobby(2)).toEqual(["a"]);
      await service.moveLobby(alice, BOARD, id, "down");
      expect(repo.names()).toEqual(["Lobby 1", "Lobby 2", "Lobby 3"]);
    });

    it("removes an empty lobby, but not the last one", async () => {
      await service.removeLobby(alice, BOARD, repo.lobbyId(2));
      expect(repo.names()).toEqual(["Lobby 1", "Lobby 3"]);
      await service.setLobbyCount(alice, BOARD, 1);
      await expect(
        service.removeLobby(alice, BOARD, repo.lobbyId(1)),
      ).rejects.toThrow("at least one lobby");
    });

    it("is Head of League only", async () => {
      const id = repo.lobbyId(1);
      for (const refused of [
        service.setLobbyCount(bob, BOARD, 4),
        service.addLobby(bob, BOARD, null),
        service.editLobby(bob, BOARD, id, { name: "x" }),
        service.moveLobby(bob, BOARD, id, "down"),
        service.removeLobby(bob, BOARD, id),
      ]) {
        await expect(refused).rejects.toBeInstanceOf(UnauthorizedError);
      }
    });

    it("is refused on a published round", async () => {
      await service.publish(alice, BOARD);
      await expect(
        service.editLobby(alice, BOARD, repo.lobbyId(1), { name: "x" }),
      ).rejects.toBeInstanceOf(LobbyBoardStateError);
    });
  });

  describe("seedByElo", () => {
    it("sorts again when a team moves meanwhile, so the move counts", async () => {
      await move(alice, "a", 1);
      await move(alice, "b", 1);
      setTeam("b", { reviewStatus: "waitlisted" });
      repo.beforeSave = () => move(bob, "b", null);
      const result = await service.seedByElo(alice, BOARD);
      expect(result).toMatchObject({ placed: 3, added: 2 });
      expect(repo.where("b")).toBeNull();
      expect(repo.lobby(1)).toEqual(["a", "c", "d"]);
      expect(repo.log.filter((e) => e.action === "seed")).toHaveLength(1);
    });

    it("is refused when someone starts holding a team before it's saved", async () => {
      await move(alice, "a", 1);
      repo.beforeSave = () => service.claimTeam(bob, BOARD, "a");
      await expect(service.seedByElo(alice, BOARD)).rejects.toThrow(
        "Bob is moving a team",
      );
      expect(repo.log.at(-1)!.action).toBe("move");
    });

    it("gives up after three tries, leaving the board alone", async () => {
      let tries = 0;
      repo.beforeSave = async () => {
        await move(bob, "a", ++tries % 2 ? 1 : null);
        return true;
      };
      await expect(service.seedByElo(alice, BOARD)).rejects.toThrow(
        "The board changed, try again",
      );
      expect(tries).toBe(3);
      expect(repo.board.placements.map((p) => p.teamId)).toEqual(["a"]);
      expect(repo.log.some((e) => e.action === "seed")).toBe(false);
    });

    it("fills the lobbies with accepted and pending teams by ELO, keeping placed teams placed", async () => {
      repo.teams.push(
        team("gone", 99999, { teamStatus: "dropped" }),
        team("wait", 99999, { reviewStatus: "waitlisted" }),
        team("unknown", null),
        ...Array.from({ length: 40 }, (_, i) =>
          team(`x${i}`, 100 + i, {
            reviewStatus: i % 2 ? "accepted" : "pending",
          }),
        ),
      );
      await service.setLobbyCount(alice, BOARD, 2);
      await move(alice, "wait", 2);
      const result = {
        placed: 40,
        added: 39,
        left: 5,
        noElo: 1,
        lobbyCount: 2,
      };
      expect(await service.seedByElo(bob, BOARD)).toEqual(result);
      expect(repo.lobby(1).slice(0, 5)).toEqual(["wait", "a", "b", "c", "d"]);
      expect(repo.lobby(2)).toHaveLength(20);
      expect(repo.where("gone")).toBeNull();
      expect(repo.where("unknown")).toBeNull();
      expect(repo.log.at(-1)).toMatchObject({
        action: "seed",
        details: result,
      });
    });

    it("waits while someone else holds a team", async () => {
      await service.claimTeam(bob, BOARD, "a");
      await expect(service.seedByElo(alice, BOARD)).rejects.toThrow(
        "Bob is moving a team",
      );
      await expect(service.seedByElo(bob, BOARD)).resolves.toMatchObject({
        placed: 4,
      });
    });

    it("is for league admins only", async () => {
      await expect(service.seedByElo(player, BOARD)).rejects.toBeInstanceOf(
        UnauthorizedError,
      );
    });
  });

  describe("seedByPreviousDivision", () => {
    beforeEach(() => {
      setTeam("a", { averagePreviousDivision: 5 });
      setTeam("b", { averagePreviousDivision: 1.5 });
      setTeam("c", { averagePreviousDivision: 3 });
      setTeam("d", { averagePreviousDivision: null });
    });

    it("sorts by previous division and logs what it sorted by", async () => {
      await move(alice, "a", 1);
      const result = {
        by: "previousDivision",
        placed: 3,
        added: 2,
        left: 0,
        noReturning: 1,
        lobbyCount: repo.board.lobbies.length,
      };
      expect(await service.seedByPreviousDivision(bob, BOARD)).toEqual(result);
      expect(repo.lobby(1)).toEqual(["b", "c", "a"]);
      expect(repo.where("d")).toBeNull();
      expect(repo.log.at(-1)).toMatchObject({
        action: "seed",
        details: result,
      });
    });

    it("sorts again when a team moves meanwhile, and waits for a held one", async () => {
      repo.beforeSave = () => move(bob, "d", 1);
      await service.seedByPreviousDivision(alice, BOARD);
      expect(repo.lobby(1)).toEqual(["d", "b", "c", "a"]);
      await service.claimTeam(bob, BOARD, "a");
      await expect(
        service.seedByPreviousDivision(alice, BOARD),
      ).rejects.toThrow("Bob is moving a team");
    });

    it("is for league admins only", async () => {
      await expect(
        service.seedByPreviousDivision(player, BOARD),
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
      await service.editLobby(alice, BOARD, repo.lobbyId(2), {
        name: "Lobby 1.5",
        division: "Division3",
      });
      await service.publish(alice, BOARD);
      const result = await service.startRound(alice, SEASON);
      expect(result).toEqual({
        boardId: expect.any(String),
        round: 2,
        kind: "placement",
        label: "Placement Day 2",
        copied: 2,
        leftOut: [],
      });
      expect(repo.board).toMatchObject({
        status: "draft",
        matchDayId: "day-2",
      });
      expect(repo.board.lobbies).toMatchObject([
        { name: "Lobby 1", division: "Division1" },
        { name: "Lobby 1.5", division: "Division3" },
      ]);
      expect(repo.lobby(1)).toEqual(["a"]);
      expect(repo.lobby(2)).toEqual(["b"]);
      // Its own lobbies, not the first round's.
      expect(repo.lobbyId(1)).not.toBe(repo.lobbyId(1, repo.boards[0]));
    });

    it("sends dropped and rejected teams back to their lists", async () => {
      await move(alice, "c", 1);
      await service.publish(alice, BOARD);
      setTeam("a", { teamStatus: "dropped" });
      setTeam("b", { reviewStatus: "rejected" });
      setTeam("c", { reviewStatus: "waitlisted" });
      expect(await service.startRound(alice, SEASON)).toMatchObject({
        copied: 1,
        leftOut: ["Team a", "Team b"],
      });
      expect(repo.lobby(1)).toEqual(["c"]);
      // The round before keeps its record.
      expect(repo.where("a", repo.boards[0])).not.toBeNull();
    });

    it("lets the new round move teams without touching the one before", async () => {
      await service.publish(alice, BOARD);
      const { boardId } = await service.startRound(alice, SEASON);
      await service.moveTeam(bob, {
        boardId,
        teamId: "b",
        lobbyId: repo.lobbyId(1),
        afterTeamId: "a",
      });
      expect(repo.lobby(1)).toEqual(["a", "b"]);
      expect(repo.lobby(1, repo.boards[0])).toEqual(["a"]);
    });

    it("refuses until the latest round is published", async () => {
      await expect(service.startRound(alice, SEASON)).rejects.toThrow(
        "Publish Placement Day 1",
      );
    });

    it("ends with the final divisions, in lobbies named for them", async () => {
      await service.publish(alice, BOARD);
      const second = await service.startRound(alice, SEASON);
      await service.publish(alice, second.boardId);
      const final = await service.startRound(alice, SEASON);
      expect(final).toMatchObject({
        kind: "divisions",
        label: "Final divisions",
      });
      expect(repo.names()).toEqual(["Division 1", "Division 2"]);
      await service.publish(alice, final.boardId);
      await expect(service.startRound(alice, SEASON)).rejects.toThrow(
        "Every placement day and the final divisions have a round",
      );
    });

    it("follows the schedule: a day added since gets the next round", async () => {
      repo.placementDays = [{ id: "day-1", number: 1 }];
      await service.publish(alice, BOARD);
      expect((await service.getBoard(alice, SEASON)).nextRound!.kind).toBe(
        "divisions",
      );
      repo.placementDays.push({ id: "extra", number: 2 });
      await service.startRound(alice, SEASON);
      expect(repo.board.matchDayId).toBe("extra");
    });

    describe("for a placement day added after the final divisions started", () => {
      let second: string;
      let final: string;
      beforeEach(async () => {
        await service.publish(alice, BOARD);
        second = (await service.startRound(alice, SEASON)).boardId;
        await service.publish(alice, second);
        final = (await service.startRound(alice, SEASON)).boardId;
        await service.moveTeam(alice, {
          boardId: final,
          teamId: "b",
          lobbyId: repo.lobbyId(1),
          afterTeamId: "a",
        });
        repo.placementDays.push({ id: "extra", number: 3 });
      });

      it("copies the placement round before it, and leaves the final divisions alone", async () => {
        const before = structuredClone(repo.board.placements);
        // The final divisions are still a draft: it doesn't matter.
        expect(await service.startRound(alice, SEASON)).toMatchObject({
          round: 4,
          label: "Placement Day 3",
        });
        const extra = repo.board;
        expect(repo.names(extra)).toEqual(["Lobby 1", "Lobby 2"]);
        expect(repo.lobby(2, extra)).toEqual(["b"]);
        expect(
          repo.boards.find((b) => b.boardId === final)!.placements,
        ).toEqual(before);
        const view = await service.getBoard(bob, SEASON);
        expect(view.boardId).toBe(final);
        expect(view.rounds.map((r) => r.round)).toEqual([1, 2, 4, 3]);
        expect(view.nextRound).toBeNull();
      });

      it("needs the round it copies to be published", async () => {
        await service.reopen(alice, second);
        await expect(service.startRound(alice, SEASON)).rejects.toThrow(
          "Publish Placement Day 2 before starting Placement Day 3",
        );
      });

      it("copies the final divisions when no placement round comes before it", async () => {
        repo.boards = repo.boards.filter((b) => b.boardId === final);
        repo.placementDays = [{ id: "extra", number: 1 }];
        await service.publish(alice, final);
        await service.startRound(alice, SEASON);
        expect(repo.names()).toEqual(["Lobby 1", "Lobby 2"]);
        expect(repo.lobby(1)).toEqual(["a", "b"]);
      });
    });

    it("lets one of two admins starting it at once win", async () => {
      await service.publish(alice, BOARD);
      repo.loseNextRound = true;
      await expect(service.startRound(alice, SEASON)).rejects.toThrow(
        "Someone else started the next round first",
      );
    });

    it("is Head of League only", async () => {
      await service.publish(alice, BOARD);
      await expect(service.startRound(bob, SEASON)).rejects.toBeInstanceOf(
        UnauthorizedError,
      );
    });
  });

  describe("publish and reopen", () => {
    it("freezes the board, then reopens it", async () => {
      await move(alice, "a", 1);
      expect(await service.publish(alice, BOARD)).toEqual({
        placed: 1,
        unsorted: 3,
      });
      expect(repo.board.status).toBe("published");
      await expect(move(bob, "b", 1)).rejects.toThrow("Lobbies are published");
      await expect(service.claimTeam(bob, BOARD, "b")).rejects.toBeInstanceOf(
        LobbyBoardStateError,
      );

      await service.reopen(alice, BOARD);
      expect(repo.board.status).toBe("draft");
      await expect(move(bob, "b", 1)).resolves.toMatchObject({ moved: true });
      expect(repo.log.map((entry) => entry.action)).toEqual([
        "round",
        "move",
        "publish",
        "reopen",
        "move",
      ]);
    });

    it("counts only accepted teams as unsorted", async () => {
      repo.teams.push(
        team("w", null, { reviewStatus: "waitlisted" }),
        team("p", null, { reviewStatus: "pending" }),
      );
      expect((await service.publish(alice, BOARD)).unsorted).toBe(4);
    });

    it("reopens an earlier round too", async () => {
      await service.publish(alice, BOARD);
      await service.startRound(alice, SEASON);
      await service.reopen(alice, BOARD);
      expect(repo.boards.map((b) => b.status)).toEqual(["draft", "draft"]);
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
      expect(repo.board.status).toBe("draft");
      await service.publish(alice, BOARD);
      await expect(service.reopen(bob, BOARD)).rejects.toBeInstanceOf(
        UnauthorizedError,
      );
      expect(repo.board.status).toBe("published");
    });
  });
});
