import {
  LobbyBoardLogEntry,
  LobbyBoardState,
  LobbyBoardTeam,
  LobbyClaim,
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
): LobbyBoardTeam => ({
  teamId,
  teamName: `Team ${teamId}`,
  teamStatus: eligible ? "pending" : "dropped",
  reviewStatus: "accepted",
  affinityScore: null,
  eligible,
  combinedElo,
  eloKnown: 3,
  players: [],
  submittedAt: "2026-12-01T00:00:00Z",
});

/** The board in memory, with the same rules the real tables and trigger have. */
class FakeRepo extends LobbyBoardRepository {
  season: LobbyBoardSeason | null = {
    id: SEASON,
    name: "S16",
    applicationFormId: "form-1",
  };
  teams: LobbyBoardTeam[] = [];
  board: Omit<LobbyBoardState, "placements" | "claims"> | null = null;
  placements = new Map<string, PlacementWrite & { placedByName: string }>();
  claims = new Map<string, LobbyClaim>();
  log: (LobbyBoardLogEntry & { seasonId: string })[] = [];
  viewers = new Map<string, Date>();
  failNextWrite: Error | null = null;

  constructor() {
    super(new DbMock());
  }

  override async getSeason(seasonId: string) {
    return this.season?.id === seasonId ? this.season : null;
  }

  override async getTeams(_seasonId: string, _requiresAcceptance: boolean) {
    return this.teams;
  }

  override async getTeam(teamId: string) {
    const found = this.teams.find((t) => t.teamId === teamId);
    return found
      ? { teamId, seasonId: SEASON, teamName: found.teamName }
      : null;
  }

  override async ensureBoard(seasonId: string, lobbyCount: number) {
    this.board ??= {
      seasonId,
      lobbyCount,
      status: "draft",
      publishedAt: null,
      publishedByName: null,
      updatedAt: "2026-12-16T00:00:00Z",
    };
  }

  override async getBoard(_seasonId: string): Promise<LobbyBoardState | null> {
    if (!this.board) return null;
    return {
      ...this.board,
      placements: [...this.placements.values()].map((p) => ({
        ...p,
        updatedAt: "2026-12-16T00:00:00Z",
      })),
      claims: [...this.claims.values()],
    };
  }

  override async getLog(_seasonId: string, limit: number) {
    return [...this.log].reverse().slice(0, limit);
  }

  override async getLogEntry(id: string) {
    return this.log.find((entry) => entry.id === id) ?? null;
  }

  override async isUndone(logId: string) {
    return this.log.some((entry) => entry.undoesId === logId);
  }

  override async claimTeam(
    _seasonId: string,
    teamId: string,
    actor: BoardActor,
    now: Date,
    expiresAt: Date,
  ) {
    const held = this.claims.get(teamId);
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
    this.claims.set(teamId, claim);
    return claim;
  }

  override async releaseClaim(teamId: string, discordId: string) {
    if (this.claims.get(teamId)?.claimedByDiscordId === discordId) {
      this.claims.delete(teamId);
      return true;
    }
    return false;
  }

  override async writeMove(
    seasonId: string,
    actor: BoardActor,
    _now: Date,
    change: {
      upserts: PlacementWrite[];
      removeTeamId: string | null;
      releaseTeamId: string;
    },
    log: LogWrite,
  ) {
    this.checkWritable();
    if (change.removeTeamId) this.placements.delete(change.removeTeamId);
    for (const p of change.upserts) {
      this.placements.set(p.teamId, { ...p, placedByName: actor.name });
    }
    await this.releaseClaim(change.releaseTeamId, actor.discordId);
    return this.addLog(seasonId, actor, log);
  }

  override async replacePlacements(
    seasonId: string,
    actor: BoardActor,
    _now: Date,
    placements: PlacementWrite[],
    lobbyCount: number,
    log: LogWrite,
  ) {
    this.checkWritable();
    this.placements.clear();
    for (const p of placements)
      this.placements.set(p.teamId, { ...p, placedByName: actor.name });
    this.board!.lobbyCount = lobbyCount;
    return this.addLog(seasonId, actor, log);
  }

  override async setLobbyCount(
    seasonId: string,
    actor: BoardActor,
    _now: Date,
    lobbyCount: number,
    log: LogWrite,
  ) {
    this.board!.lobbyCount = lobbyCount;
    this.addLog(seasonId, actor, log);
  }

  override async setStatus(
    seasonId: string,
    actor: BoardActor,
    _now: Date,
    from: "draft" | "published",
    to: "draft" | "published",
    log: LogWrite,
  ) {
    if (this.board?.status !== from) return false;
    this.board.status = to;
    this.board.publishedByName = to === "published" ? actor.name : null;
    this.claims.clear();
    this.addLog(seasonId, actor, log);
    return true;
  }

  override async grantViewer(userId: string, expiresAt: Date) {
    this.viewers.set(userId, expiresAt);
  }

  where(teamId: string) {
    return this.placements.get(teamId) ?? null;
  }

  lobby(lobby: number) {
    return [...this.placements.values()]
      .filter((p) => p.lobby === lobby)
      .sort((a, b) => a.rank - b.rank)
      .map((p) => p.teamId);
  }

  private checkWritable() {
    if (this.failNextWrite) {
      const err = this.failNextWrite;
      this.failNextWrite = null;
      throw err;
    }
    if (this.board?.status === "published") {
      throw new Error("Lobbies are published: reopen the board to change them");
    }
  }

  private addLog(seasonId: string, actor: BoardActor, log: LogWrite) {
    const id = `log-${this.log.length + 1}`;
    this.log.push({
      id,
      seasonId,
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
  ) =>
    service.moveTeam(actor, { seasonId: SEASON, teamId, lobby, afterTeamId });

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

    it("makes the board on first load with a lobby per 20 eligible teams", async () => {
      repo.board = null;
      repo.teams = Array.from({ length: 41 }, (_, i) =>
        team(`t${i}`, 1000 + i),
      );
      const view = await service.getBoard(alice, SEASON);
      expect(view.lobbyCount).toBe(3);
      expect(view.status).toBe("draft");
      expect(view.seasonName).toBe("S16");
      expect(view.requiresAcceptance).toBe(true);
      expect(view.teams).toHaveLength(41);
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
      expect((await service.claimTeam(bob, SEASON, "a")).held).toBe(true);
      await expect(move(alice, "a", 1)).rejects.toThrow(
        "Bob is moving this team",
      );
      clock = new Date(clock.getTime() + 31_000);
      await expect(move(alice, "a", 1)).resolves.toMatchObject({ moved: true });
    });

    it("releases the mover's own claim", async () => {
      await service.claimTeam(alice, SEASON, "a");
      await move(alice, "a", 1);
      expect(repo.claims.has("a")).toBe(false);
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
      await service.claimTeam(alice, SEASON, "a");
      const second = await service.claimTeam(bob, SEASON, "a");
      expect(second.held).toBe(false);
      expect(second.claim.claimedByName).toBe("Alice");
    });

    it("lets the holder renew it", async () => {
      await service.claimTeam(alice, SEASON, "a");
      clock = new Date(clock.getTime() + 20_000);
      const renewed = await service.claimTeam(alice, SEASON, "a");
      expect(renewed.held).toBe(true);
      expect(renewed.claim.expiresAt).toBe("2026-12-16T05:00:50.000Z");
    });

    it("only releases the actor's own claim", async () => {
      await service.claimTeam(alice, SEASON, "a");
      expect(await service.releaseTeam(bob, SEASON, "a")).toEqual({
        released: false,
      });
      expect(repo.claims.has("a")).toBe(true);
      expect(await service.releaseTeam(alice, SEASON, "a")).toEqual({
        released: true,
      });
      expect(repo.claims.has("a")).toBe(false);
    });
  });

  describe("undo", () => {
    it("puts a move back", async () => {
      await move(alice, "a", 1);
      const { logId } = await move(alice, "a", null);
      await service.undo(bob, SEASON, logId!);
      expect(repo.where("a")).toMatchObject({ lobby: 1, rank: RANK_STEP });
      expect(repo.log.at(-1)).toMatchObject({
        action: "undo",
        undoesId: logId,
        actorName: "Bob",
      });
    });

    it("takes a newly placed team back off the board", async () => {
      const { logId } = await move(alice, "a", 1);
      await service.undo(alice, SEASON, logId!);
      expect(repo.where("a")).toBeNull();
    });

    it("refuses when the team has moved since", async () => {
      await service.setLobbyCount(alice, SEASON, 2);
      const { logId } = await move(alice, "a", 1);
      await move(bob, "a", 2);
      await expect(service.undo(alice, SEASON, logId!)).rejects.toThrow(
        "Team a has moved since",
      );
    });

    it("undoes an entry only once", async () => {
      const { logId } = await move(alice, "a", 1);
      await service.undo(alice, SEASON, logId!);
      await expect(service.undo(alice, SEASON, logId!)).rejects.toThrow(
        "already undone",
      );
    });

    it("refuses board-wide changes", async () => {
      await service.setLobbyCount(alice, SEASON, 2);
      await expect(
        service.undo(alice, SEASON, repo.log.at(-1)!.id),
      ).rejects.toBeInstanceOf(LobbyBoardValidationError);
    });
  });

  describe("setLobbyCount", () => {
    it("adds lobbies and logs it", async () => {
      expect(await service.setLobbyCount(alice, SEASON, 3)).toEqual({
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
      await service.setLobbyCount(alice, SEASON, 3);
      await move(alice, "a", 3);
      await expect(service.setLobbyCount(alice, SEASON, 2)).rejects.toThrow(
        "Move the teams out of lobby 3 first",
      );
    });

    it("writes nothing when the count is unchanged", async () => {
      const logged = repo.log.length;
      expect(await service.setLobbyCount(alice, SEASON, 1)).toEqual({
        changed: false,
        from: 1,
        lobbyCount: 1,
      });
      expect(repo.log).toHaveLength(logged);
    });

    it("refuses silly counts", async () => {
      await expect(
        service.setLobbyCount(alice, SEASON, 0),
      ).rejects.toBeInstanceOf(LobbyBoardValidationError);
      await expect(
        service.setLobbyCount(alice, SEASON, 1.5),
      ).rejects.toBeInstanceOf(LobbyBoardValidationError);
    });
  });

  describe("seedByElo", () => {
    it("replaces the draft with eligible teams by ELO", async () => {
      repo.teams.push(team("gone", 99999, false));
      await move(alice, "d", 1);
      expect(await service.seedByElo(alice, SEASON, { lobbySize: 2 })).toEqual({
        placed: 4,
        replaced: 1,
        lobbyCount: 2,
        lobbySize: 2,
      });
      expect(repo.board!.lobbyCount).toBe(2);
      expect(repo.lobby(1)).toEqual(["a", "b"]);
      expect(repo.lobby(2)).toEqual(["c", "d"]);
      expect(repo.where("gone")).toBeNull();
      expect(repo.log.at(-1)).toMatchObject({
        action: "seed",
        details: { lobbySize: 2, placed: 4, replaced: 1, lobbyCount: 2 },
      });
    });

    it("waits while someone else holds a team", async () => {
      await service.claimTeam(bob, SEASON, "a");
      await expect(service.seedByElo(alice, SEASON)).rejects.toThrow(
        "Bob is moving a team",
      );
    });

    it("refuses a silly lobby size", async () => {
      await expect(
        service.seedByElo(alice, SEASON, { lobbySize: 1 }),
      ).rejects.toBeInstanceOf(LobbyBoardValidationError);
    });
  });

  describe("publish and reopen", () => {
    it("freezes the board, then reopens it", async () => {
      await move(alice, "a", 1);
      expect(await service.publish(alice, SEASON)).toEqual({ unsorted: 3 });
      expect(repo.board!.status).toBe("published");
      await expect(move(bob, "b", 1)).rejects.toThrow("Lobbies are published");
      await expect(service.claimTeam(bob, SEASON, "b")).rejects.toBeInstanceOf(
        LobbyBoardStateError,
      );
      await expect(
        service.setLobbyCount(bob, SEASON, 2),
      ).rejects.toBeInstanceOf(LobbyBoardStateError);

      await service.reopen(alice, SEASON);
      expect(repo.board!.status).toBe("draft");
      await expect(move(bob, "b", 1)).resolves.toMatchObject({ moved: true });
      expect(repo.log.map((entry) => entry.action)).toEqual([
        "move",
        "publish",
        "reopen",
        "move",
      ]);
    });

    it("drops every claim on publish", async () => {
      await service.claimTeam(bob, SEASON, "a");
      await service.publish(alice, SEASON);
      expect(repo.claims.size).toBe(0);
    });

    it("refuses to publish twice or reopen a draft", async () => {
      await service.publish(alice, SEASON);
      await expect(service.publish(alice, SEASON)).rejects.toBeInstanceOf(
        LobbyBoardStateError,
      );
      await service.reopen(alice, SEASON);
      await expect(service.reopen(alice, SEASON)).rejects.toThrow(
        "aren't published",
      );
    });

    it("is Head of League only; other league admins only sort", async () => {
      await expect(service.publish(bob, SEASON)).rejects.toBeInstanceOf(
        UnauthorizedError,
      );
      expect(repo.board!.status).toBe("draft");
      await service.publish(alice, SEASON);
      await expect(service.reopen(bob, SEASON)).rejects.toBeInstanceOf(
        UnauthorizedError,
      );
      expect(repo.board!.status).toBe("published");
    });
  });
});
