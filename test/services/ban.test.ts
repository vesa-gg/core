import { BanService } from "../../src/services/ban";
import { DbMock } from "../mocks/db.mock";
import { ScrimSignupsWithPlayers } from "../../src/db/table.interfaces";
import { ScrimType } from "../../src/models/Scrims";
import { Actor, DiscordUserRef } from "../../src/types/discord-ref";
import { AuthService, UnauthorizedError } from "../../src/services/auth";
import { provideMagickalMock } from "../mocks/magickal-mock";

describe("BanService", () => {
  let banService: BanService;
  let dbMock: DbMock;
  let authServiceMock: jest.Mocked<AuthService>;

  const admin: Actor = { id: "admin", displayName: "Admin", roleIds: ["r"] };

  const bannedUser: DiscordUserRef = { id: "banned", displayName: "Banned" };

  const signup = (
    scrimId: string,
    teamName: string,
    discordIds: [string, string, string],
  ): ScrimSignupsWithPlayers =>
    ({
      scrim_id: scrimId,
      team_name: teamName,
      player_one_discord_id: discordIds[0],
      player_two_discord_id: discordIds[1],
      player_three_discord_id: discordIds[2],
    }) as ScrimSignupsWithPlayers;

  beforeEach(() => {
    dbMock = new DbMock();
    authServiceMock = provideMagickalMock(AuthService);
    banService = new BanService(dbMock, authServiceMock);
  });

  describe("addBans()", () => {
    it("Should reject an end date before the start date without writing", async () => {
      const addBansSpy = jest.spyOn(dbMock, "addBans");
      const insertSpy = jest.spyOn(dbMock, "insertPlayers");
      await expect(
        banService.addBans(
          admin,
          [bannedUser],
          new Date("2026-12-10T00:00:00Z"),
          new Date("2026-12-09T00:00:00Z"),
          "r",
        ),
      ).rejects.toThrow("is before start date");
      expect(insertSpy).not.toHaveBeenCalled();
      expect(addBansSpy).not.toHaveBeenCalled();
    });
  });

  describe("authorization", () => {
    beforeEach(() => {
      authServiceMock.requirePermission.mockRejectedValue(
        new UnauthorizedError("scrim_admin"),
      );
    });

    it("Should not add bans for a non-admin", async () => {
      const addBansSpy = jest.spyOn(dbMock, "addBans");
      await expect(
        banService.addBans(admin, [bannedUser], new Date(), new Date(), "r"),
      ).rejects.toThrow(UnauthorizedError);
      expect(authServiceMock.requirePermission).toHaveBeenCalledWith(
        admin,
        "scrim_admin",
      );
      expect(addBansSpy).not.toHaveBeenCalled();
    });

    it("Should not expunge bans for a non-admin", async () => {
      const expungeSpy = jest.spyOn(dbMock, "expungeBans");
      await expect(banService.expungeBans(admin, ["id"])).rejects.toThrow(
        UnauthorizedError,
      );
      expect(expungeSpy).not.toHaveBeenCalled();
    });

    it("Should not look up signups for a non-admin", async () => {
      const scrimsSpy = jest.spyOn(dbMock, "getActiveScrims");
      await expect(
        banService.findSignupsWithBannedPlayers(
          admin,
          [bannedUser],
          new Date(),
          new Date(),
        ),
      ).rejects.toThrow(UnauthorizedError);
      expect(scrimsSpy).not.toHaveBeenCalled();
    });
  });

  describe("findSignupsWithBannedPlayers()", () => {
    const startDate = new Date("2026-12-07T15:00:00-05:00");
    const endDate = new Date("2026-12-10T23:59:59-05:00");

    beforeEach(() => {
      jest.spyOn(dbMock, "getActiveScrims").mockResolvedValue([
        {
          id: "before-ban",
          discordChannel: "channel-before",
          dateTimeField: "2026-12-07T01:00:00+00:00",
          scrimType: ScrimType.regular,
        },
        {
          id: "in-ban",
          discordChannel: "channel-in",
          dateTimeField: "2026-12-08T01:00:00+00:00",
          scrimType: ScrimType.regular,
        },
        {
          id: "last-day",
          discordChannel: "channel-last",
          dateTimeField: "2026-12-11T01:00:00+00:00",
          scrimType: ScrimType.regular,
        },
        {
          id: "after-ban",
          discordChannel: "channel-after",
          dateTimeField: "2026-12-12T01:00:00+00:00",
          scrimType: ScrimType.regular,
        },
      ]);
    });

    it("Should find signups in the ban window that include a banned player", async () => {
      const signupsSpy = jest
        .spyOn(dbMock, "getScrimSignupsWithPlayers")
        .mockImplementation(async (scrimId: string) => [
          signup(scrimId, "Clean team", ["a", "b", "c"]),
          signup(scrimId, "Dirty team", ["d", "banned", "e"]),
        ]);

      const result = await banService.findSignupsWithBannedPlayers(
        admin,
        [bannedUser],
        startDate,
        endDate,
      );

      expect(signupsSpy.mock.calls.map(([id]) => id)).toEqual([
        "in-ban",
        "last-day",
      ]);
      expect(result).toEqual([
        {
          scrimId: "in-ban",
          discordChannel: "channel-in",
          scrimDate: new Date("2026-12-08T01:00:00+00:00"),
          teamName: "Dirty team",
          bannedPlayers: [bannedUser],
        },
        {
          scrimId: "last-day",
          discordChannel: "channel-last",
          scrimDate: new Date("2026-12-11T01:00:00+00:00"),
          teamName: "Dirty team",
          bannedPlayers: [bannedUser],
        },
      ]);
    });

    it("Should list every banned player on a team", async () => {
      const otherBanned: DiscordUserRef = { id: "other", displayName: "Other" };
      jest
        .spyOn(dbMock, "getScrimSignupsWithPlayers")
        .mockImplementation(async (scrimId: string) =>
          scrimId === "in-ban"
            ? [signup(scrimId, "Two bans", ["other", "x", "banned"])]
            : [],
        );

      const result = await banService.findSignupsWithBannedPlayers(
        admin,
        [bannedUser, otherBanned],
        startDate,
        endDate,
      );

      expect(result).toHaveLength(1);
      expect(result[0].bannedPlayers).toEqual([otherBanned, bannedUser]);
    });

    it("Should not flag the signup player when they are not on the roster", async () => {
      jest
        .spyOn(dbMock, "getScrimSignupsWithPlayers")
        .mockImplementation(async (scrimId: string) => [
          {
            ...signup(scrimId, "Signed up by banned", ["a", "b", "c"]),
            signup_player_discord_id: "banned",
          },
        ]);

      const result = await banService.findSignupsWithBannedPlayers(
        admin,
        [bannedUser],
        startDate,
        endDate,
      );

      expect(result).toEqual([]);
    });
  });
});
