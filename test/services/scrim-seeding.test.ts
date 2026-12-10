import { ScrimSeedingService } from "../../src/services/scrim-seeding";
import { DbMock } from "../mocks/db.mock";
import { AuthService, UnauthorizedError } from "../../src/services/auth";
import { PrioService } from "../../src/services/prio";
import { ScrimSignup, ScrimType } from "../../src/models/Scrims";
import { ScrimSignupsWithPlayers } from "../../src/db/table.interfaces";
import { Actor } from "../../src/types/discord-ref";
import { provideMagickalMock } from "../mocks/magickal-mock";

describe("ScrimSeedingService", () => {
  const admin: Actor = { id: "admin", displayName: "Admin", roleIds: ["r"] };
  const lobbySize = 2;
  let dbMock: DbMock;
  let authServiceMock: jest.Mocked<AuthService>;
  let prioServiceMock: jest.Mocked<PrioService>;
  let service: ScrimSeedingService;

  // One signup row; elo per player, null for none. Overstat id = `${team}${n}`.
  const row = (
    team: string,
    date: string,
    elos: (number | null)[],
  ): ScrimSignupsWithPlayers => {
    const player = (n: number) => ({
      id: `${team}-${n}`,
      discord: `d-${team}-${n}`,
      name: `${team} ${n}`,
      overstat: `${team}${n}`,
      elo: elos[n - 1],
    });
    const [p1, p2, p3] = [player(1), player(2), player(3)];
    return {
      scrim_id: "scrim-1",
      date_time: date,
      team_name: team,
      signup_player_id: p1.id,
      signup_player_discord_id: p1.discord,
      signup_player_display_name: p1.name,
      player_one_id: p1.id,
      player_one_discord_id: p1.discord,
      player_one_display_name: p1.name,
      player_one_overstat_id: p1.overstat,
      player_one_elo: p1.elo,
      player_two_id: p2.id,
      player_two_discord_id: p2.discord,
      player_two_display_name: p2.name,
      player_two_overstat_id: p2.overstat,
      player_two_elo: p2.elo,
      player_three_id: p3.id,
      player_three_discord_id: p3.discord,
      player_three_display_name: p3.name,
      player_three_overstat_id: p3.overstat,
      player_three_elo: p3.elo,
    } as unknown as ScrimSignupsWithPlayers;
  };

  const rows = [
    row("A", "2026-12-01T00:00:00Z", [1500, 1500, 1500]),
    row("B", "2026-12-01T00:01:00Z", [1800, 1800, 1800]),
    row("C", "2026-12-01T00:02:00Z", [1400, 1400, 1400]),
    row("D", "2026-12-01T00:03:00Z", [1700, null, 1700]),
    row("E", "2026-12-01T00:04:00Z", [1600, 1600, 1600]),
  ];

  const mmrFile = (data: object) =>
    ({ text: () => Promise.resolve(JSON.stringify(data)) }) as unknown as Blob;

  beforeEach(() => {
    dbMock = new DbMock();
    authServiceMock = provideMagickalMock(AuthService);
    prioServiceMock = provideMagickalMock(PrioService);
    service = new ScrimSeedingService(
      dbMock,
      authServiceMock,
      prioServiceMock,
      lobbySize,
    );
    jest.spyOn(authServiceMock, "requirePermission").mockResolvedValue();
    jest.spyOn(dbMock, "getActiveScrims").mockResolvedValue([
      {
        id: "scrim-2",
        discordChannel: "chan-2",
        dateTimeField: "2026-12-12T01:00:00Z",
        scrimType: ScrimType.regular,
      },
      {
        id: "scrim-1",
        discordChannel: "chan-1",
        dateTimeField: "2026-12-11T01:00:00Z",
        scrimType: ScrimType.regular,
      },
    ]);
    jest
      .spyOn(dbMock, "getScrimSignupsWithPlayers")
      .mockImplementation((scrimId: string) =>
        Promise.resolve(scrimId === "scrim-1" ? rows : rows.slice(0, 1)),
      );
    jest
      .spyOn(prioServiceMock, "getTeamPrioForScrim")
      .mockImplementation((_scrim, teams: ScrimSignup[]) => {
        // C has low prio: it goes to the wait list.
        const c = teams.find((t) => t.teamName === "C");
        if (c) {
          c.prio = { amount: -1, reasons: "late" };
        }
        return Promise.resolve(teams);
      });
    jest.spyOn(dbMock, "downloadFileByName").mockResolvedValue(
      mmrFile({
        status: "success",
        data: [
          { nucleusHash: "A1", weighted_overall_contribution: 0.5 },
          { nucleusHash: "A2", weighted_overall_contribution: 0.7 },
          { nucleusHash: "A3", weighted_overall_contribution: 0.6 },
        ],
      }),
    );
  });

  describe("listActiveScrims()", () => {
    it("Should refuse a non-admin before reading scrims", async () => {
      authServiceMock.requirePermission.mockRejectedValue(
        new UnauthorizedError("scrim_admin"),
      );
      await expect(service.listActiveScrims(admin)).rejects.toThrow(
        UnauthorizedError,
      );
      expect(dbMock.getActiveScrims).not.toHaveBeenCalled();
    });

    it("Should list active scrims soonest first with signup counts", async () => {
      expect(await service.listActiveScrims(admin)).toEqual([
        {
          id: "scrim-1",
          discordChannel: "chan-1",
          dateTime: "2026-12-11T01:00:00.000Z",
          scrimType: ScrimType.regular,
          signupCount: 5,
        },
        {
          id: "scrim-2",
          discordChannel: "chan-2",
          dateTime: "2026-12-12T01:00:00.000Z",
          scrimType: ScrimType.regular,
          signupCount: 1,
        },
      ]);
    });
  });

  describe("getScrimSeeding()", () => {
    it("Should refuse a non-admin before reading signups", async () => {
      authServiceMock.requirePermission.mockRejectedValue(
        new UnauthorizedError("scrim_admin"),
      );
      await expect(service.getScrimSeeding(admin, "scrim-1")).rejects.toThrow(
        UnauthorizedError,
      );
      expect(authServiceMock.requirePermission).toHaveBeenCalledWith(
        admin,
        "scrim_admin",
      );
      expect(dbMock.getScrimSignupsWithPlayers).not.toHaveBeenCalled();
    });

    it("Should throw for a scrim that isn't active", async () => {
      await expect(service.getScrimSeeding(admin, "nope")).rejects.toThrow(
        "No active scrim",
      );
    });

    it("Should apply prio, then seed the main list by ELO with unrated teams first", async () => {
      const seeding = await service.getScrimSeeding(admin, "scrim-1", ["pass"]);

      expect(prioServiceMock.getTeamPrioForScrim).toHaveBeenCalledWith(
        expect.objectContaining({ id: "scrim-1", discordChannel: "chan-1" }),
        expect.any(Array),
        ["pass"],
      );
      expect(seeding).toMatchObject({
        scrim: { id: "scrim-1", discordChannel: "chan-1" },
        lobbySize: 2,
        lobbyCount: 2,
        seededBy: "elo",
      });
      expect(seeding.mmrError).toBeUndefined();
      expect(
        seeding.teams.map((t) => [t.teamName, t.lobby, t.missingElo, t.elo]),
      ).toEqual([
        ["D", 1, true, 1700],
        ["B", 1, false, 1800],
        ["E", 2, false, 1600],
        ["A", 2, false, 1500],
      ]);
      expect(seeding.waitList.map((t) => [t.teamName, t.lobby])).toEqual([
        ["C", null],
      ]);
      expect(seeding.teams[0].players.map((p) => p.elo)).toEqual([
        1700,
        undefined,
        1700,
      ]);
    });

    it("Should attach MMR per player and flag teams missing any", async () => {
      const seeding = await service.getScrimSeeding(admin, "scrim-1");
      const a = seeding.teams.find((t) => t.teamName === "A")!;
      expect(a.players.map((p) => p.mmr)).toEqual([0.5, 0.7, 0.6]);
      expect(a.missingMmr).toBe(false);
      expect(a.mmr).toBeCloseTo(0.6);
      const b = seeding.teams.find((t) => t.teamName === "B")!;
      expect(b).toMatchObject({ missingMmr: true, mmr: 0 });
    });

    it("Should still seed by ELO when MMR can't be loaded", async () => {
      jest
        .spyOn(dbMock, "downloadFileByName")
        .mockRejectedValue(new Error('File not found: "apm-mmr.json"'));
      const seeding = await service.getScrimSeeding(admin, "scrim-1");
      expect(seeding.mmrError).toContain("File not found");
      expect(seeding.teams.every((t) => t.missingMmr)).toBe(true);
      expect(seeding.teams.map((t) => t.teamName)).toEqual([
        "D",
        "B",
        "E",
        "A",
      ]);
    });

    it("Should put every main-list team in lobby 1 below two full lobbies", async () => {
      jest
        .spyOn(dbMock, "getScrimSignupsWithPlayers")
        .mockResolvedValue(rows.slice(0, 2));
      const seeding = await service.getScrimSeeding(admin, "scrim-1");
      expect(seeding.lobbyCount).toBe(1);
      expect(seeding.teams.map((t) => [t.teamName, t.lobby])).toEqual([
        ["A", 1],
        ["B", 1],
      ]);
    });
  });
});
