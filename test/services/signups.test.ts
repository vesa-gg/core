import { SignupService } from "../../src/services/signups";
import { DbMock } from "../mocks/db.mock";
import { Player } from "../../src/models/Player";
import { Actor, DiscordUserRef } from "../../src/types/discord-ref";
import { AlertSink, ScrimNotifier } from "../../src/types/notifications";
import { ScrimType, ScrimSignup } from "../../src/models/Scrims";
import { PrioService } from "../../src/services/prio";
import { ScrimSignupsWithPlayers } from "../../src/db/table.interfaces";
import SpyInstance = jest.SpyInstance;
import { AuthService, UnauthorizedError } from "../../src/services/auth";
import { BanService } from "../../src/services/ban";
import { ScrimService } from "../../src/services/scrim-service";
import { StaticValueService } from "../../src/services/static-values";
import { provideMagickalMock } from "../mocks/magickal-mock";

describe("Signups", () => {
  let dbMock: DbMock;
  let signups: SignupService;
  let prioServiceMock: PrioService;
  let authServiceMock: AuthService;
  let mockBanService: BanService;
  let scrimServiceMock: ScrimService;
  let staticValueServiceMock: StaticValueService;
  let scrimNotifierMock: jest.Mocked<ScrimNotifier>;
  let alertServiceMock: jest.Mocked<AlertSink>;
  const correctDiscordChannelId = "a forum post";
  const correctScrimId = "32451";
  const lobbySize = 3;

  const adminRoleIds = ["admin-role"];
  const nonAdminRoleIds: string[] = [];
  // Builds the Actor addTeam expects from a plain DiscordUserRef fixture and
  // one of the role id sets above, so call sites below don't need to spell
  // out the object literal each time.
  const asActor = (user: DiscordUserRef, roleIds: string[]): Actor => ({
    ...user,
    roleIds,
  });

  // The admin issuing bans in the ban tests below.
  const banAdmin: Actor = {
    id: "admin",
    displayName: "Admin",
    roleIds: adminRoleIds,
  };

  let insertPlayersSpy: SpyInstance;

  beforeEach(() => {
    dbMock = new DbMock();
    prioServiceMock = provideMagickalMock(PrioService);
    mockBanService = provideMagickalMock(BanService);
    authServiceMock = provideMagickalMock(AuthService);
    scrimServiceMock = provideMagickalMock(ScrimService);
    staticValueServiceMock = provideMagickalMock(StaticValueService);
    scrimNotifierMock = {
      updateSignupPostDescription: jest.fn(),
      sendScoresComputedMessage: jest.fn(),
    };
    alertServiceMock = {
      warn: jest.fn(),
      error: jest.fn(),
    };
    jest
      .spyOn(staticValueServiceMock, "requireOverstatForSignup")
      .mockResolvedValue(true);
    signups = new SignupService(
      dbMock,
      prioServiceMock,
      authServiceMock,
      scrimNotifierMock,
      mockBanService,
      scrimServiceMock,
      alertServiceMock,
      staticValueServiceMock,
      lobbySize,
    );
    jest
      .spyOn(mockBanService, "teamHasBan")
      .mockResolvedValue({ hasBan: false, reason: "" });
    insertPlayersSpy = jest.spyOn(dbMock, "insertPlayers");
    insertPlayersSpy.mockReturnValue(
      Promise.resolve([
        {
          id: "111",
          discordId: "123",
          displayName: "TheHeuman",
        },
        {
          id: "111",
          discordId: "123",
          displayName: "TheHeuman",
          overstatId: "123",
        },
        { id: "444", discordId: "456", displayName: "Zboy", overstatId: "456" },
        {
          id: "777",
          discordId: "789",
          displayName: "Supreme",
          overstatId: "789",
        },
      ]),
    );
    jest
      .spyOn(authServiceMock, "can")
      .mockImplementation((actor: { roleIds: string[] }) =>
        Promise.resolve(actor.roleIds.includes("admin-role")),
      );

    jest.spyOn(scrimServiceMock, "getScrim").mockReturnValue(
      Promise.resolve({
        id: correctScrimId,
        dateTime: new Date("2026-01-01T20:00:00"),
        discordChannel: correctDiscordChannelId,
        active: false,
        scrimType: ScrimType.regular,
      }),
    );
  });

  const theheuman: DiscordUserRef = { id: "123", displayName: "TheHeuman" };
  const zboy: DiscordUserRef = { id: "456", displayName: "Zboy" };
  const supreme: DiscordUserRef = { id: "789", displayName: "Supreme" };
  const revy: DiscordUserRef = { id: "4368", displayName: "revy2hands" };
  const cTreazy: DiscordUserRef = { id: "452386", displayName: "treazy" };
  const mikey: DiscordUserRef = { id: "32576", displayName: "//baev" };

  describe("addTeam()", () => {
    let getScrimSignupsWithPlayersSpy: SpyInstance<
      Promise<ScrimSignupsWithPlayers[]>
    >;

    beforeEach(() => {
      getScrimSignupsWithPlayersSpy = jest.spyOn(
        dbMock,
        "getScrimSignupsWithPlayers",
      );
    });

    it("Should add a team", async () => {
      jest.useFakeTimers();
      const now = new Date();
      jest.setSystemTime(now);
      const expectedSignup = {
        teamName: "Fineapples",
        scrimId: "32451",
        signupId: "4685",
        discordChannelId: correctDiscordChannelId,
      };

      jest
        .spyOn(dbMock, "addScrimSignup")
        .mockImplementation(
          (
            teamName: string,
            scrimId: string,
            userId: string,
            playerId: string,
            playerIdTwo: string,
            playerIdThree: string,
          ) => {
            expect(teamName).toEqual(expectedSignup.teamName);
            expect(scrimId).toEqual(expectedSignup.scrimId);
            expect(userId).toEqual("111");
            expect(playerId).toEqual("111");
            expect(playerIdTwo).toEqual("444");
            expect(playerIdThree).toEqual("777");
            return Promise.resolve(expectedSignup.signupId);
          },
        );

      const actualScrimSignup = await signups.addTeam(
        expectedSignup.discordChannelId,
        expectedSignup.teamName,
        asActor(theheuman, adminRoleIds),
        [theheuman, zboy, supreme],
      );
      const expectedReturnSignup: ScrimSignup = {
        date: now,
        teamName: expectedSignup.teamName,
        signupId: expectedSignup.signupId,
        players: [
          {
            id: "111",
            discordId: theheuman.id,
            displayName: theheuman.displayName,
            overstatId: theheuman.id,
          },
          {
            id: "444",
            discordId: zboy.id,
            displayName: zboy.displayName,
            overstatId: zboy.id,
          },
          {
            id: "777",
            discordId: supreme.id,
            displayName: supreme.displayName,
            overstatId: supreme.id,
          },
        ],
        signupPlayer: {
          id: "111",
          discordId: theheuman.id,
          displayName: theheuman.displayName,
        },
      };
      expect(actualScrimSignup).toEqual(expectedReturnSignup);
      expect(insertPlayersSpy).toHaveBeenCalledWith([
        { discordId: "123", displayName: "TheHeuman" },
        { discordId: "123", displayName: "TheHeuman" },
        { discordId: "456", displayName: "Zboy" },
        { discordId: "789", displayName: "Supreme" },
      ]);
      expect.assertions(8);
    });

    it("Should not add a team because there is no scrim for that channel", async () => {
      jest
        .spyOn(scrimServiceMock, "getScrim")
        .mockReturnValueOnce(Promise.resolve(null));
      const causeException = async () => {
        await signups.addTeam("", "", asActor(theheuman, adminRoleIds), []);
      };

      await expect(causeException).rejects.toThrow(
        "No scrim found for that channel",
      );
    });

    it("Should not add a team because duplicate team name", async () => {
      const expectedSignup = {
        scrimId: correctScrimId,
        signupId: "4685",
        discordChannelId: correctDiscordChannelId,
      };

      getScrimSignupsWithPlayersSpy.mockReturnValueOnce(
        Promise.resolve([
          {
            scrim_id: "",
            date_time: "2026-01-01T20:00:00",
            team_name: "Fineapples",
            signup_player_id: "111",
            signup_player_discord_id: theheuman.id,
            signup_player_display_name: theheuman.displayName,
            player_one_id: "111",
            player_one_discord_id: theheuman.id,
            player_one_display_name: theheuman.displayName,
            player_one_overstat_id: "111",
            player_one_elo: 0,
            player_two_id: "222",
            player_two_discord_id: revy.id,
            player_two_display_name: revy.displayName,
            player_two_overstat_id: "222",
            player_two_elo: 0,
            player_three_id: "333",
            player_three_discord_id: cTreazy.id,
            player_three_display_name: cTreazy.displayName,
            player_three_overstat_id: "333",
            player_three_elo: 0,
          },
        ]),
      );

      const causeException = async () => {
        await signups.addTeam(
          expectedSignup.discordChannelId,
          "Fineapples",
          asActor(theheuman, adminRoleIds),
          [zboy, supreme, mikey],
        );
      };

      await expect(causeException).rejects.toThrow("Duplicate team name");
    });

    it("Should not add a team because duplicate player", async () => {
      const expectedSignup = {
        scrimId: correctScrimId,
        signupId: "4685",
        discordChannelId: correctDiscordChannelId,
      };

      getScrimSignupsWithPlayersSpy.mockReturnValueOnce(
        Promise.resolve([
          {
            scrim_id: "",
            date_time: "2026-01-01T20:00:00",
            team_name: "Fineapples",
            signup_player_id: "111",
            signup_player_discord_id: theheuman.id,
            signup_player_display_name: theheuman.displayName,
            player_one_id: "111",
            player_one_discord_id: theheuman.id,
            player_one_display_name: theheuman.displayName,
            player_one_overstat_id: "111",
            player_one_elo: 0,
            player_two_id: "222",
            player_two_discord_id: revy.id,
            player_two_display_name: revy.displayName,
            player_two_overstat_id: "222",
            player_two_elo: 0,
            player_three_id: "333",
            player_three_discord_id: cTreazy.id,
            player_three_display_name: cTreazy.displayName,
            player_three_overstat_id: "333",
            player_three_elo: 0,
          },
        ]),
      );

      const causeException = async () => {
        await signups.addTeam(
          expectedSignup.discordChannelId,
          "Dude Cube",
          asActor(theheuman, adminRoleIds),
          [theheuman, supreme, mikey],
        );
      };

      await expect(causeException).rejects.toThrow(
        "Player already signed up on different team: TheHeuman <@123> on team Fineapples",
      );
    });

    it("Should not add a team because there aren't three players", async () => {
      const expectedSignup = {
        scrimId: "32451",
        signupId: "4685",
        discordChannelId: "a forum post",
      };

      const causeException = async () => {
        await signups.addTeam(
          expectedSignup.discordChannelId,
          "",
          asActor(theheuman, adminRoleIds),
          [],
        );
      };

      await expect(causeException).rejects.toThrow(
        "Exactly three players must be provided",
      );
    });

    it("Should not add a team because there are 2 of the same player on a team", async () => {
      const causeException = async () => {
        await signups.addTeam(
          "scrim 1",
          "Fineapples",
          asActor(supreme, nonAdminRoleIds),
          [supreme, supreme, mikey],
        );
      };

      await expect(causeException).rejects.toThrow("");
    });

    describe("Missing overstat id", () => {
      beforeEach(() => {
        insertPlayersSpy.mockReturnValueOnce(
          Promise.resolve([
            {
              id: "111",
              discordId: "123",
              displayName: "TheHeuman",
              overstatId: "123",
            },
            {
              id: "111",
              discordId: "123",
              displayName: "TheHeuman",
            },
            {
              id: "444",
              discordId: "456",
              displayName: "Zboy",
              overstatId: "456",
            },
            {
              id: "777",
              discordId: "789",
              displayName: "Supreme",
              overstatId: "789",
            },
          ]),
        );
      });

      it("Should add a team because signup member is an admin overriding missing overstat id", async () => {
        const actualSignup = await signups.addTeam(
          correctDiscordChannelId,
          "Dude Cube",
          asActor(theheuman, adminRoleIds),
          [theheuman, supreme, mikey],
        );

        expect(actualSignup).toBeDefined();
      });

      it("Should add a team because overstat is not required (set by db feature flag)", async () => {
        jest
          .spyOn(staticValueServiceMock, "requireOverstatForSignup")
          .mockResolvedValueOnce(false);

        const actualSignup = await signups.addTeam(
          correctDiscordChannelId,
          "Dude Cube",
          asActor(supreme, nonAdminRoleIds),
          [theheuman, supreme, mikey],
        );

        expect(actualSignup).toBeDefined();
      });

      it("Should not add a team because a player doesn't have an overstat id", async () => {
        const causeException = async () => {
          await signups.addTeam(
            correctDiscordChannelId,
            "Dude Cube",
            asActor(supreme, nonAdminRoleIds),
            [theheuman, supreme, mikey],
          );
        };

        await expect(causeException).rejects.toThrow(
          "No overstat linked for TheHeuman",
        );
      });

      it("Should not add a team because a player is scrim banned", async () => {
        const causeException = async () => {
          await signups.addTeam(
            correctDiscordChannelId,
            "Dude Cube",
            asActor(supreme, nonAdminRoleIds),
            [theheuman, supreme, mikey],
          );
        };

        jest.spyOn(mockBanService, "teamHasBan").mockReturnValue(
          Promise.resolve({
            hasBan: true,
            reason: "Supreme: A valid reason for scrim ban",
          }),
        );

        await expect(causeException).rejects.toThrow(
          "One or more players are scrim banned. Supreme: A valid reason for scrim ban",
        );
      });
    });
  });

  describe("getSignups()", () => {
    it("Should sort teams correctly by prio and signup date", async () => {
      // both positive and negative prio
      // two teams tied for prio with different dates
      const highPrioTeam: ScrimSignupsWithPlayers = {
        date_time: "2024-10-28T20:10:35.706+00:00",
        team_name: "High Prio",
      } as ScrimSignupsWithPlayers;
      const lowPrioTeam: ScrimSignupsWithPlayers = {
        date_time: "2024-10-10T20:10:35.706+00:00",
        team_name: "Low Prio",
      } as ScrimSignupsWithPlayers;
      const mediumPrioTeam1: ScrimSignupsWithPlayers = {
        date_time: "2024-10-13T20:10:35.706+00:00",
        team_name: "Medium Prio 1",
      } as ScrimSignupsWithPlayers;
      const mediumPrioTeam2: ScrimSignupsWithPlayers = {
        date_time: "2024-10-14T20:10:35.706+00:00",
        team_name: "Medium Prio 2",
      } as ScrimSignupsWithPlayers;

      jest
        .spyOn(prioServiceMock, "getTeamPrioForScrim")
        .mockImplementation((_, teams: ScrimSignup[]) => {
          for (const team of teams) {
            switch (team.teamName) {
              case highPrioTeam.team_name:
                team.prio = {
                  amount: 1,
                  reasons: "Player 1 has league prio",
                };
                break;
              case mediumPrioTeam1.team_name:
                team.prio = {
                  amount: 0,
                  reasons: "",
                };
                break;
              case mediumPrioTeam2.team_name:
                team.prio = {
                  amount: 0,
                  reasons: "",
                };
                break;
              case lowPrioTeam.team_name:
                team.prio = {
                  amount: -5,
                  reasons: "Player 1 is an enemy of the people",
                };
                break;
            }
          }
          return Promise.resolve(teams);
        });
      jest
        .spyOn(dbMock, "getScrimSignupsWithPlayers")
        .mockReturnValue(
          Promise.resolve([
            lowPrioTeam,
            mediumPrioTeam2,
            highPrioTeam,
            mediumPrioTeam1,
          ]),
        );

      const generateUndefinedPlayer = (): Player => {
        return {
          discordId: undefined,
          displayName: undefined,
          elo: undefined,
          id: undefined,
          overstatId: undefined,
        } as unknown as Player;
      };
      const generateScrimSignupWithPlayers = (
        team: ScrimSignupsWithPlayers,
        prio: {
          amount: number;
          reasons: string;
        },
      ): ScrimSignup => {
        return {
          teamName: team.team_name,
          players: [
            generateUndefinedPlayer(),
            generateUndefinedPlayer(),
            generateUndefinedPlayer(),
          ],
          signupId: "for now we dont get the id",
          signupPlayer: generateUndefinedPlayer(),
          date: new Date(team.date_time),
          prio,
        };
      };
      const expectedMainTeams: ScrimSignup[] = [
        generateScrimSignupWithPlayers(highPrioTeam, {
          amount: 1,
          reasons: "Player 1 has league prio",
        }),
        generateScrimSignupWithPlayers(mediumPrioTeam1, {
          amount: 0,
          reasons: "",
        }),
        generateScrimSignupWithPlayers(mediumPrioTeam2, {
          amount: 0,
          reasons: "",
        }),
      ];
      const expectedWaitTeams: ScrimSignup[] = [
        generateScrimSignupWithPlayers(lowPrioTeam, {
          amount: -5,
          reasons: "Player 1 is an enemy of the people",
        }),
      ];
      const teamsSignedUp = await signups.getSignups(correctDiscordChannelId);
      expect(teamsSignedUp).toEqual({
        mainList: expectedMainTeams,
        waitList: expectedWaitTeams,
      });
    });

    it("Should sort teams by signup date only when prio type is off", async () => {
      jest.spyOn(scrimServiceMock, "getScrim").mockReturnValueOnce(
        Promise.resolve({
          id: correctScrimId,
          dateTime: new Date("2026-01-01T20:00:00"),
          discordChannel: correctDiscordChannelId,
          active: false,
          scrimType: ScrimType.tournament,
        }),
      );

      const highPrioTeam: ScrimSignupsWithPlayers = {
        date_time: "2024-10-28T20:10:35.706+00:00",
        team_name: "High Prio",
      } as ScrimSignupsWithPlayers;
      const lowPrioTeam: ScrimSignupsWithPlayers = {
        date_time: "2024-10-10T20:10:35.706+00:00",
        team_name: "Low Prio",
      } as ScrimSignupsWithPlayers;
      const mediumPrioTeam: ScrimSignupsWithPlayers = {
        date_time: "2024-10-13T20:10:35.706+00:00",
        team_name: "Medium Prio",
      } as ScrimSignupsWithPlayers;

      jest
        .spyOn(prioServiceMock, "getTeamPrioForScrim")
        .mockImplementation((_, teams: ScrimSignup[]) =>
          Promise.resolve(teams),
        );
      jest
        .spyOn(dbMock, "getScrimSignupsWithPlayers")
        .mockReturnValue(
          Promise.resolve([highPrioTeam, mediumPrioTeam, lowPrioTeam]),
        );

      const { mainList, waitList } = await signups.getSignups(
        correctDiscordChannelId,
      );
      const allTeams = [...mainList, ...waitList];
      expect(allTeams.map((t) => t.teamName)).toEqual([
        "Low Prio",
        "Medium Prio",
        "High Prio",
      ]);
    });

    it("Should throw error when no scrim", async () => {
      jest
        .spyOn(scrimServiceMock, "getScrim")
        .mockReturnValueOnce(Promise.resolve(null));
      const causeException = async () => {
        await signups.getSignups("");
      };

      await expect(causeException).rejects.toThrow(
        "No scrim found for that channel",
      );
    });
  });
  describe("removeSignupsWithBannedPlayers()", () => {
    const startDate = new Date("2026-12-07T15:00:00-05:00");
    const endDate = new Date("2026-12-10T23:59:59-05:00");
    const affectedSignup = (scrimId: string, teamName: string) => ({
      scrimId,
      discordChannel: correctDiscordChannelId,
      scrimDate: new Date("2026-12-08T01:00:00Z"),
      teamName,
      bannedPlayers: [zboy],
    });

    it("Should remove each affected signup and update the signup count once per scrim", async () => {
      const findSpy = jest
        .spyOn(mockBanService, "findSignupsWithBannedPlayers")
        .mockResolvedValue([
          affectedSignup(correctScrimId, "Team A"),
          affectedSignup(correctScrimId, "Team B"),
        ]);
      const removeSpy = jest
        .spyOn(dbMock, "removeScrimSignup")
        .mockResolvedValue("removed");
      jest.spyOn(dbMock, "getScrimSignupsWithPlayers").mockResolvedValue([]);

      const result = await signups.removeSignupsWithBannedPlayers(
        banAdmin,
        [zboy],
        startDate,
        endDate,
      );

      expect(findSpy).toHaveBeenCalledWith(
        banAdmin,
        [zboy],
        startDate,
        endDate,
      );
      expect(removeSpy.mock.calls).toEqual([
        ["Team A", correctScrimId],
        ["Team B", correctScrimId],
      ]);
      expect(result.removed.map((s) => s.teamName)).toEqual([
        "Team A",
        "Team B",
      ]);
      expect(result.failed).toEqual([]);
      expect(
        scrimNotifierMock.updateSignupPostDescription,
      ).toHaveBeenCalledTimes(1);
    });

    it("Should keep going and report a signup it could not remove", async () => {
      jest
        .spyOn(mockBanService, "findSignupsWithBannedPlayers")
        .mockResolvedValue([
          affectedSignup(correctScrimId, "Team A"),
          affectedSignup(correctScrimId, "Team B"),
        ]);
      jest
        .spyOn(dbMock, "removeScrimSignup")
        .mockRejectedValueOnce(new Error("db down"))
        .mockResolvedValueOnce("removed");
      jest.spyOn(dbMock, "getScrimSignupsWithPlayers").mockResolvedValue([]);

      const result = await signups.removeSignupsWithBannedPlayers(
        banAdmin,
        [zboy],
        startDate,
        endDate,
      );

      expect(result.removed.map((s) => s.teamName)).toEqual(["Team B"]);
      expect(result.failed).toEqual([
        {
          signup: affectedSignup(correctScrimId, "Team A"),
          error: "Error: db down",
        },
      ]);
    });

    it("Should still report removed signups when the signup count update fails", async () => {
      jest
        .spyOn(mockBanService, "findSignupsWithBannedPlayers")
        .mockResolvedValue([affectedSignup(correctScrimId, "Team A")]);
      jest.spyOn(dbMock, "removeScrimSignup").mockResolvedValue("removed");
      jest
        .spyOn(scrimServiceMock, "getScrim")
        .mockRejectedValue(new Error("cache down"));

      const result = await signups.removeSignupsWithBannedPlayers(
        banAdmin,
        [zboy],
        startDate,
        endDate,
      );

      expect(result.removed.map((s) => s.teamName)).toEqual(["Team A"]);
      expect(result.failed).toEqual([]);
      expect(alertServiceMock.warn).toHaveBeenCalledWith(
        expect.stringContaining("cache down"),
      );
    });

    it("Should do nothing when no signups have a banned player", async () => {
      jest
        .spyOn(mockBanService, "findSignupsWithBannedPlayers")
        .mockResolvedValue([]);
      const removeSpy = jest.spyOn(dbMock, "removeScrimSignup");

      const result = await signups.removeSignupsWithBannedPlayers(
        banAdmin,
        [zboy],
        startDate,
        endDate,
      );

      expect(removeSpy).not.toHaveBeenCalled();
      expect(result).toEqual({ removed: [], failed: [] });
      expect(
        scrimNotifierMock.updateSignupPostDescription,
      ).not.toHaveBeenCalled();
    });
  });

  describe("banPlayers()", () => {
    it("Should refuse a non-admin before adding bans or touching signups", async () => {
      jest
        .spyOn(authServiceMock, "requirePermission")
        .mockRejectedValue(new UnauthorizedError("scrim_admin"));
      const addBansSpy = jest.spyOn(mockBanService, "addBans");
      const removeSpy = jest.spyOn(dbMock, "removeScrimSignup");

      await expect(
        signups.banPlayers(banAdmin, [zboy], {
          lastDay: new Date(),
          reason: "r",
        }),
      ).rejects.toThrow(UnauthorizedError);
      await expect(
        signups.removeSignupsWithBannedPlayers(
          banAdmin,
          [zboy],
          new Date(),
          new Date(),
        ),
      ).rejects.toThrow(UnauthorizedError);
      expect(authServiceMock.requirePermission).toHaveBeenCalledWith(
        banAdmin,
        "scrim_admin",
      );
      expect(addBansSpy).not.toHaveBeenCalled();
      expect(removeSpy).not.toHaveBeenCalled();
    });

    const startDate = new Date("2026-12-07T15:00:00-05:00");
    const endDate = new Date("2026-12-10T23:59:59-05:00");
    const ban = {
      lastDay: new Date("2026-12-10T00:00:00-05:00"),
      startDate,
      reason: "being mean",
    };
    const affected = {
      scrimId: correctScrimId,
      discordChannel: correctDiscordChannelId,
      scrimDate: new Date("2026-12-08T01:00:00Z"),
      teamName: "Team A",
      bannedPlayers: [zboy],
    };

    it("Should add the bans, then remove signups in the ban window", async () => {
      const addBansSpy = jest
        .spyOn(mockBanService, "addBans")
        .mockResolvedValue(["ban-1"]);
      const findSpy = jest
        .spyOn(mockBanService, "findSignupsWithBannedPlayers")
        .mockResolvedValue([affected]);
      jest.spyOn(dbMock, "removeScrimSignup").mockResolvedValue("removed");
      jest.spyOn(dbMock, "getScrimSignupsWithPlayers").mockResolvedValue([]);

      const result = await signups.banPlayers(banAdmin, [zboy], ban);

      expect(addBansSpy).toHaveBeenCalledWith(
        banAdmin,
        [zboy],
        startDate,
        endDate,
        "being mean",
      );
      expect(findSpy).toHaveBeenCalledWith(
        banAdmin,
        [zboy],
        startDate,
        endDate,
      );
      expect(result).toEqual({
        startDate,
        endDate,
        banIds: ["ban-1"],
        removed: [affected],
        failed: [],
        signupCheckFailed: false,
      });
    });

    it("Should start the ban now when no start date is given", async () => {
      const now = new Date("2026-12-07T21:30:00-05:00");
      jest.useFakeTimers({ now });
      const addBansSpy = jest
        .spyOn(mockBanService, "addBans")
        .mockResolvedValue(["ban-1"]);
      jest
        .spyOn(mockBanService, "findSignupsWithBannedPlayers")
        .mockResolvedValue([]);

      const result = await signups.banPlayers(banAdmin, [zboy], {
        lastDay: ban.lastDay,
        reason: ban.reason,
      });
      jest.useRealTimers();

      expect(addBansSpy).toHaveBeenCalledWith(
        banAdmin,
        [zboy],
        now,
        endDate,
        ban.reason,
      );
      expect(result.startDate).toEqual(now);
      expect(result.endDate).toEqual(endDate);
    });

    it("Should reject a last day before the start date without banning", async () => {
      const addBansSpy = jest.spyOn(mockBanService, "addBans");
      await expect(
        signups.banPlayers(banAdmin, [zboy], {
          lastDay: new Date("2026-12-08T00:00:00-05:00"),
          startDate: new Date("2026-12-10T00:00:00-05:00"),
          reason: "r",
        }),
      ).rejects.toThrow("is before start date");
      expect(addBansSpy).not.toHaveBeenCalled();
    });

    it("Should throw and leave signups alone when the bans can't be added", async () => {
      jest
        .spyOn(mockBanService, "addBans")
        .mockRejectedValue(new Error("db down"));
      const findSpy = jest.spyOn(
        mockBanService,
        "findSignupsWithBannedPlayers",
      );

      await expect(signups.banPlayers(banAdmin, [zboy], ban)).rejects.toThrow(
        "db down",
      );
      expect(findSpy).not.toHaveBeenCalled();
    });

    it("Should still return the ban ids and alert when signups can't be checked", async () => {
      jest.spyOn(mockBanService, "addBans").mockResolvedValue(["ban-1"]);
      jest
        .spyOn(mockBanService, "findSignupsWithBannedPlayers")
        .mockRejectedValue(new Error("lookup failed"));

      const result = await signups.banPlayers(banAdmin, [zboy], ban);

      expect(result).toEqual({
        startDate,
        endDate,
        banIds: ["ban-1"],
        removed: [],
        failed: [],
        signupCheckFailed: true,
      });
      expect(alertServiceMock.warn).toHaveBeenCalledWith(
        expect.stringContaining("lookup failed"),
      );
    });
  });
  describe("seedLobbiesByMmr()", () => {
    const team = (name: string, overstatIds: (string | undefined)[]) =>
      ({
        teamName: name,
        players: overstatIds.map((overstatId, i) => ({
          id: `${name}-${i}`,
          discordId: `${name}-${i}`,
          displayName: `${name} ${i}`,
          overstatId,
        })),
      }) as ScrimSignup;
    const mmrMap = new Map<string, number>([
      ["a1", 1],
      ["a2", 2],
      ["a3", 3],
      ["b1", 5],
      ["b2", 5],
      ["b3", 5],
      ["c1", 1],
      ["c2", 1],
      ["c3", 1],
      ["d1", 4],
      ["d2", 4],
      ["d3", 4],
      ["e1", 3],
      ["e2", 3],
      ["e3", 3],
      ["f1", 9],
      ["f2", 9],
    ]);
    const teams = [
      team("A", ["a1", "a2", "a3"]),
      team("B", ["b1", "b2", "b3"]),
      team("C", ["c1", "c2", "c3"]),
      team("D", ["d1", "d2", "d3"]),
      team("E", ["e1", "e2", "e3"]),
      team("F", ["f1", "f2", undefined]),
    ];

    it("Should not seed when there are fewer than two full lobbies", () => {
      expect(signups.seedLobbiesByMmr(teams.slice(0, 5), mmrMap)).toBeNull();
    });

    it("Should put missing-MMR teams first, then sort by average MMR into lobbies", () => {
      const seeded = signups.seedLobbiesByMmr(teams, mmrMap)!;

      expect(
        seeded.map(({ team, lobby, missingMmr, teamMmr }) => [
          team.teamName,
          lobby,
          missingMmr,
          teamMmr,
        ]),
      ).toEqual([
        ["F", 1, true, 9],
        ["B", 1, false, 5],
        ["D", 1, false, 4],
        ["E", 2, false, 3],
        ["A", 2, false, 2],
        ["C", 2, false, 1],
      ]);
      expect(seeded[0].playerMmrs).toEqual([9, 9, undefined]);
    });

    it("Should count a team with no known MMR as missing with 0 MMR", () => {
      const seeded = signups.seedLobbiesByMmr(
        [...teams.slice(0, 5), team("G", ["g1", "g2", "g3"])],
        mmrMap,
      )!;
      expect(seeded[0]).toMatchObject({ missingMmr: true, teamMmr: 0 });
    });

    it("Should seed the same way through seedLobbies with rating field names", () => {
      const seeded = signups.seedLobbies(teams, mmrMap)!;
      expect(
        seeded.map(({ team, lobby, missingRating, teamRating }) => [
          team.teamName,
          lobby,
          missingRating,
          teamRating,
        ]),
      ).toEqual(
        signups
          .seedLobbiesByMmr(teams, mmrMap)!
          .map(({ team, lobby, missingMmr, teamMmr }) => [
            team.teamName,
            lobby,
            missingMmr,
            teamMmr,
          ]),
      );
      expect(seeded[0].playerRatings).toEqual([9, 9, undefined]);
      expect(signups.seedLobbies(teams.slice(0, 5), mmrMap)).toBeNull();
    });
  });

  describe("getLobbySeeding()", () => {
    const team = (name: string, overstatIds: string[]) =>
      ({
        teamName: name,
        players: overstatIds.map((overstatId, i) => ({
          id: `${name}-${i}`,
          discordId: `${name}-${i}`,
          displayName: `${name} ${i}`,
          overstatId,
        })),
      }) as ScrimSignup;
    const eloMap = new Map<string, number>([
      ["a1", 1400],
      ["a2", 1500],
      ["a3", 1600],
      ["b1", 1800],
      ["b2", 1800],
      ["b3", 1800],
      ["c1", 1300],
      ["c2", 1300],
      ["c3", 1300],
      ["d1", 1700],
      ["d2", 1700],
      ["d3", 1700],
      ["e1", 1550],
      ["e2", 1550],
      ["e3", 1550],
    ]);
    // Prio-then-signup order, as getSignups returns it.
    const mainList = [
      team("A", ["a1", "a2", "a3"]),
      team("B", ["b1", "b2", "b3"]),
      team("C", ["c1", "c2", "c3"]),
      team("D", ["d1", "d2", "d3"]),
      team("E", ["e1", "e2", "e3"]),
      team("F", ["f1", "f2", "f3"]),
    ];
    const waitList = [team("W", ["a1", "b1", "c1"])];

    it("Should refuse a non-admin before reading signups", async () => {
      jest
        .spyOn(authServiceMock, "requirePermission")
        .mockRejectedValue(new UnauthorizedError("scrim_admin"));
      const getSignupsSpy = jest.spyOn(signups, "getSignups");

      await expect(
        signups.getLobbySeeding(banAdmin, correctDiscordChannelId, eloMap),
      ).rejects.toThrow(UnauthorizedError);
      expect(authServiceMock.requirePermission).toHaveBeenCalledWith(
        banAdmin,
        "scrim_admin",
      );
      expect(getSignupsSpy).not.toHaveBeenCalled();
    });

    it("Should seed only the main list, leaving the wait list as is", async () => {
      jest.spyOn(authServiceMock, "requirePermission").mockResolvedValue();
      const getSignupsSpy = jest
        .spyOn(signups, "getSignups")
        .mockResolvedValue({ mainList, waitList });

      const result = await signups.getLobbySeeding(
        banAdmin,
        correctDiscordChannelId,
        eloMap,
        ["pass-holder"],
      );

      expect(getSignupsSpy).toHaveBeenCalledWith(correctDiscordChannelId, [
        "pass-holder",
      ]);
      expect(result.lobbySize).toBe(lobbySize);
      expect(result.mainList).toBe(mainList);
      expect(result.waitList).toBe(waitList);
      expect(
        result.seeded!.map(({ team, lobby, missingRating, teamRating }) => [
          team.teamName,
          lobby,
          missingRating,
          teamRating,
        ]),
      ).toEqual([
        ["F", 1, true, 0],
        ["B", 1, false, 1800],
        ["D", 1, false, 1700],
        ["E", 2, false, 1550],
        ["A", 2, false, 1500],
        ["C", 2, false, 1300],
      ]);
    });

    it("Should return null seeding with fewer than two full lobbies", async () => {
      jest.spyOn(authServiceMock, "requirePermission").mockResolvedValue();
      jest
        .spyOn(signups, "getSignups")
        .mockResolvedValue({ mainList: mainList.slice(0, 3), waitList: [] });

      const result = await signups.getLobbySeeding(
        banAdmin,
        correctDiscordChannelId,
        eloMap,
      );

      expect(result.seeded).toBeNull();
      expect(result.mainList).toHaveLength(3);
    });
  });
});
