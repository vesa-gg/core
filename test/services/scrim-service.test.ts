import { DbMock } from "../mocks/db.mock";
import { Actor, DiscordUserRef } from "../../src/types/discord-ref";
import { AuthService, UnauthorizedError } from "../../src/services/auth";
import { AlertSink } from "../../src/types/notifications";
import { OverstatService } from "../../src/services/overstat";
import { ScrimType, Scrim } from "../../src/models/Scrims";
import { OverstatTournamentResponse } from "../../src/models/overstatModels";
import SpyInstance = jest.SpyInstance;
import {
  HuggingFaceService,
  ScrimUpload,
  UploadResult,
} from "../../src/services/hugging-face";
import { ScrimService } from "../../src/services/scrim-service";
import { provideMagickalMock } from "../mocks/magickal-mock";

describe("ScrimService", () => {
  let dbMock: DbMock;
  let service: ScrimService;
  let overstatServiceMock: OverstatService;
  let mockHuggingFaceService: HuggingFaceService;
  let alertServiceMock: jest.Mocked<AlertSink>;
  let authServiceMock: jest.Mocked<AuthService>;
  const admin: Actor = { id: "admin", displayName: "Admin", roleIds: ["r"] };

  let insertPlayersSpy: SpyInstance;
  let huggingFaceUploadSpy: SpyInstance<
    Promise<UploadResult[]>,
    [uploads: ScrimUpload[], deadline?: AbortSignal]
  >;

  beforeEach(() => {
    dbMock = new DbMock();
    overstatServiceMock = provideMagickalMock(OverstatService);
    mockHuggingFaceService = provideMagickalMock(HuggingFaceService);
    alertServiceMock = {
      warn: jest.fn(),
      error: jest.fn(),
    };
    authServiceMock = provideMagickalMock(AuthService);
    service = new ScrimService(
      dbMock,
      overstatServiceMock,
      mockHuggingFaceService,
      alertServiceMock,
      authServiceMock,
    );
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
    huggingFaceUploadSpy = jest
      .spyOn(mockHuggingFaceService, "uploadMany")
      .mockImplementation(async (uploads) =>
        uploads.map(({ overstatId }) => ({ overstatId, url: "url" })),
      );
  });

  const theheuman: DiscordUserRef = { id: "123", displayName: "TheHeuman" };

  describe("authorization", () => {
    beforeEach(() => {
      authServiceMock.requirePermission.mockRejectedValue(
        new UnauthorizedError("scrim_admin"),
      );
    });

    it("Should not create a scrim without scrim_admin", async () => {
      const createSpy = jest.spyOn(dbMock, "createNewScrim");
      await expect(
        service.createScrim(admin, "channel", new Date()),
      ).rejects.toThrow(UnauthorizedError);
      expect(authServiceMock.requirePermission).toHaveBeenCalledWith(
        admin,
        "scrim_admin",
      );
      expect(createSpy).not.toHaveBeenCalled();
    });

    it("Should not compute a scrim without scrim_staff", async () => {
      const getScrimsSpy = jest.spyOn(dbMock, "getScrimsByDiscordChannel");
      await expect(
        service.computeScrim(admin, "channel", ["link"]),
      ).rejects.toThrow(UnauthorizedError);
      expect(authServiceMock.requirePermission).toHaveBeenCalledWith(
        admin,
        "scrim_staff",
      );
      expect(getScrimsSpy).not.toHaveBeenCalled();
    });

    it("Should not close a scrim without scrim_staff", async () => {
      const closeSpy = jest.spyOn(dbMock, "closeScrim");
      await expect(service.closeScrim(admin, "channel")).rejects.toThrow(
        UnauthorizedError,
      );
      expect(authServiceMock.requirePermission).toHaveBeenCalledWith(
        admin,
        "scrim_staff",
      );
      expect(closeSpy).not.toHaveBeenCalled();
    });
  });

  describe("createScrim()", () => {
    it("Should create scrim", async () => {
      const channelId = "a valid id";

      const createNewSpy = jest.spyOn(dbMock, "createNewScrim");
      createNewSpy.mockReturnValue(Promise.resolve("a valid scrim id"));

      const now = new Date();
      await service.createScrim(admin, channelId, now);
      expect(createNewSpy).toHaveBeenCalledWith(
        now,
        channelId,
        null,
        null,
        undefined,
      );
    });
  });

  describe("closeScrim()", () => {
    it("Should delete a scrim", async () => {
      const channelId = "a valid id";
      jest.spyOn(dbMock, "getActiveScrims").mockReturnValue(
        Promise.resolve([
          {
            discordChannel: channelId,
            id: "123",
            dateTimeField: "2020-01-01",
            scrimType: ScrimType.regular,
          },
        ]),
      );
      const closeScrimSpy = jest.spyOn(dbMock, "closeScrim");
      closeScrimSpy.mockReturnValue(
        Promise.resolve(["deleted signup id", "deleted signup id 2"]),
      );

      await service.closeScrim(admin, channelId);
      expect(closeScrimSpy).toHaveBeenCalledWith(channelId);
    });

    it("Should fail to close a scrim because it doesn't exist", async () => {
      const channelId = "a valid id";
      jest
        .spyOn(dbMock, "getActiveScrims")
        .mockReturnValue(Promise.resolve([]));
      const closeScrimSpy = jest.spyOn(dbMock, "closeScrim");

      const causeException = async () => {
        await service.closeScrim(admin, channelId);
      };

      await expect(causeException).rejects.toThrow(
        "No scrim found for that channel",
      );

      expect(closeScrimSpy).not.toHaveBeenCalled();
    });
  });

  describe("computeScrim()", () => {
    const channelId = "a valid id";
    const scrimId = "32451-293p482439p8452397-fjg903q0pf9qh3verqhao";
    const overstatLink = "overstat.gg";
    const overstatId = "867235";
    const time = new Date();
    const tournamentStats: OverstatTournamentResponse = {
      total: 6,
      source: "statscode",
      games: [],
      teams: [],
      analytics: {
        qualityScore: 7.8947900682011936,
      },
    } as unknown as OverstatTournamentResponse;
    let overallStatsForIdSpy: jest.SpyInstance;
    let updateScrimSpy: jest.SpyInstance;
    let getTournamentIdSpy: jest.SpyInstance;
    let createNewScrimSpy: jest.SpyInstance;
    let getScrimsByDiscordChannel: jest.SpyInstance<
      Promise<Scrim[]>,
      [channelId: string],
      string
    >;

    beforeEach(() => {
      overallStatsForIdSpy = jest.spyOn(
        overstatServiceMock,
        "getOverallStatsForId",
      );
      updateScrimSpy = jest.spyOn(dbMock, "updateScrim");
      getTournamentIdSpy = jest.spyOn(overstatServiceMock, "getTournamentId");
      createNewScrimSpy = jest.spyOn(dbMock, "createNewScrim");
      getScrimsByDiscordChannel = jest.spyOn(
        dbMock,
        "getScrimsByDiscordChannel",
      );

      overallStatsForIdSpy.mockClear();
      updateScrimSpy.mockClear();
      getTournamentIdSpy.mockClear();
      getScrimsByDiscordChannel.mockClear();

      getTournamentIdSpy.mockReturnValue(overstatId);
      overallStatsForIdSpy.mockReturnValue(Promise.resolve(tournamentStats));
    });

    it("Should compute a scrim", async () => {
      getScrimsByDiscordChannel.mockReturnValue(
        Promise.resolve([
          {
            active: true,
            id: scrimId,
            discordChannel: channelId,
            dateTime: time,
            scrimType: ScrimType.regular,
          },
        ]),
      );
      const result = await service.computeScrim(admin, channelId, [
        overstatLink,
      ]);
      expect(result).toEqual({ links: [overstatLink], dateTime: time });

      expect(overallStatsForIdSpy).toHaveBeenCalledWith(overstatId);
      expect(overallStatsForIdSpy).toHaveBeenCalledTimes(1);

      expect(updateScrimSpy).toHaveBeenCalledWith(scrimId, {
        overstatId,
        overstatJson: tournamentStats,
      });
      expect(updateScrimSpy).toHaveBeenCalledTimes(1);

      expect(huggingFaceUploadSpy).toHaveBeenCalledWith(
        [{ overstatId, dateTime: time, stats: tournamentStats }],
        expect.any(AbortSignal),
      );

      expect(createNewScrimSpy).not.toHaveBeenCalled();
    });

    it("Should compute multiple lobbies for a single scrim", async () => {
      getScrimsByDiscordChannel.mockReturnValue(
        Promise.resolve([
          {
            active: true,
            id: scrimId,
            discordChannel: channelId,
            dateTime: time,
            scrimType: ScrimType.regular,
          },
        ]),
      );

      const lobby2OverstatLink = "link-different";
      const lobby2OverstatId = "id-different";

      const lobby3OverstatLink = "link-2-different";
      const lobby3OverstatId = "id-2-different";

      // need to mock overstat id
      getTournamentIdSpy.mockImplementation((link) => {
        switch (link) {
          case overstatLink:
            return overstatId;
          case lobby2OverstatLink:
            return lobby2OverstatId;
          case lobby3OverstatLink:
            return lobby3OverstatId;
        }
      });
      const result = await service.computeScrim(admin, channelId, [
        overstatLink,
        lobby2OverstatLink,
        lobby3OverstatLink,
      ]);
      expect(result).toEqual({
        links: [overstatLink, lobby2OverstatLink, lobby3OverstatLink],
        dateTime: time,
      });

      expect(getTournamentIdSpy.mock.calls).toEqual([
        [overstatLink],
        [lobby2OverstatLink],
        [lobby3OverstatLink],
      ]);
      expect(getTournamentIdSpy).toHaveBeenCalledTimes(3);

      expect(overallStatsForIdSpy.mock.calls).toEqual([
        [overstatId],
        [lobby2OverstatId],
        [lobby3OverstatId],
      ]);
      expect(overallStatsForIdSpy).toHaveBeenCalledTimes(3);

      expect(updateScrimSpy).toHaveBeenCalledWith(scrimId, {
        overstatId,
        overstatJson: tournamentStats,
      });
      expect(updateScrimSpy).toHaveBeenCalledTimes(1);

      expect(createNewScrimSpy.mock.calls).toEqual([
        [time, channelId, lobby2OverstatId, tournamentStats, ScrimType.regular],
        [time, channelId, lobby3OverstatId, tournamentStats, ScrimType.regular],
      ]);
      expect(createNewScrimSpy).toHaveBeenCalledTimes(2);
      expect(huggingFaceUploadSpy.mock.calls).toEqual([
        [
          [
            { overstatId, dateTime: time, stats: tournamentStats },
            {
              overstatId: lobby2OverstatId,
              dateTime: time,
              stats: tournamentStats,
            },
            {
              overstatId: lobby3OverstatId,
              dateTime: time,
              stats: tournamentStats,
            },
          ],
          expect.any(AbortSignal),
        ],
      ]);
    });

    describe("hugging face uploads", () => {
      const lobby2OverstatLink = "link-different";
      const lobby2OverstatId = "id-different";
      const lobby3OverstatLink = "link-2-different";
      const lobby3OverstatId = "id-2-different";
      const links = [overstatLink, lobby2OverstatLink, lobby3OverstatLink];

      beforeEach(() => {
        getScrimsByDiscordChannel.mockReturnValue(
          Promise.resolve([
            {
              active: true,
              id: scrimId,
              discordChannel: channelId,
              dateTime: time,
              scrimType: ScrimType.regular,
            },
          ]),
        );
        getTournamentIdSpy.mockImplementation((link) => {
          switch (link) {
            case overstatLink:
              return overstatId;
            case lobby2OverstatLink:
              return lobby2OverstatId;
            case lobby3OverstatLink:
              return lobby3OverstatId;
          }
        });
      });

      // what uploadMany returns when the lobbies in `failures` fail
      const resultsWith =
        (failures: Record<string, unknown>) => async (uploads: ScrimUpload[]) =>
          uploads.map(({ overstatId: id }) =>
            id in failures
              ? { overstatId: id, error: failures[id] }
              : { overstatId: id, url: "url" },
          );

      it("saves every lobby before uploading any", async () => {
        const order: string[] = [];
        updateScrimSpy.mockImplementation(async () => {
          order.push("save");
        });
        createNewScrimSpy.mockImplementation(async () => {
          order.push("save");
          return "new-id";
        });
        huggingFaceUploadSpy.mockImplementation(async (uploads) => {
          order.push(`upload ${uploads.length}`);
          return [];
        });

        await service.computeScrim(admin, channelId, links);

        expect(order).toEqual(["save", "save", "save", "upload 3"]);
      });

      it("gives the uploads a 5 minute limit", async () => {
        const timeout = jest.spyOn(AbortSignal, "timeout");

        await service.computeScrim(admin, channelId, links);

        expect(timeout).toHaveBeenCalledWith(5 * 60_000);
        timeout.mockRestore();
      });

      it("sends one alert listing every failed upload", async () => {
        huggingFaceUploadSpy.mockImplementation(
          resultsWith({
            [overstatId]: new Error(`boom ${overstatId}`),
            [lobby3OverstatId]: new Error(`boom ${lobby3OverstatId}`),
          }),
        );

        await service.computeScrim(admin, channelId, links);

        expect(alertServiceMock.error.mock.calls).toEqual([
          [
            `Failed to upload overstat JSON for 2 lobbies:\n${overstatId}: Error: boom ${overstatId}\n${lobby3OverstatId}: Error: boom ${lobby3OverstatId}`,
          ],
        ]);
      });

      it("names the lobby when only one upload fails", async () => {
        huggingFaceUploadSpy.mockImplementation(
          resultsWith({ [overstatId]: new TypeError("fetch failed") }),
        );

        await service.computeScrim(admin, channelId, links);

        expect(alertServiceMock.error.mock.calls).toEqual([
          [
            `Failed to upload overstat JSON for ${overstatId}: TypeError: fetch failed`,
          ],
        ]);
      });

      it("still uploads the lobbies saved before a later lobby fails", async () => {
        overallStatsForIdSpy.mockImplementation(async (id) => {
          if (id === lobby2OverstatId) {
            throw new Error("overstat down");
          }
          return tournamentStats;
        });

        await expect(
          service.computeScrim(admin, channelId, links),
        ).rejects.toThrow("overstat down");

        expect(updateScrimSpy).toHaveBeenCalledTimes(1);
        expect(huggingFaceUploadSpy.mock.calls).toEqual([
          [
            [{ overstatId, dateTime: time, stats: tournamentStats }],
            expect.any(AbortSignal),
          ],
        ]);
      });

      it("still succeeds when the upload alert can't be sent", async () => {
        huggingFaceUploadSpy.mockImplementation(
          resultsWith({ [overstatId]: new Error("hub down") }),
        );
        alertServiceMock.error.mockRejectedValue(new Error("discord down"));
        const consoleError = jest
          .spyOn(console, "error")
          .mockImplementation(() => undefined);

        const result = await service.computeScrim(admin, channelId, links);

        expect(result.links).toEqual(links);
        expect(consoleError).toHaveBeenCalledTimes(1);
        expect(consoleError.mock.calls[0][0]).toContain(
          "Could not send alert: Error: discord down",
        );
        consoleError.mockRestore();
      });

      it("still succeeds if uploading throws", async () => {
        huggingFaceUploadSpy.mockRejectedValue(new Error("unexpected"));

        const result = await service.computeScrim(admin, channelId, links);

        expect(result.links).toEqual(links);
        expect(alertServiceMock.error.mock.calls).toEqual([
          [
            `Failed to upload overstat JSON for ${overstatId}, ${lobby2OverstatId}, ${lobby3OverstatId}: Error: unexpected`,
          ],
        ]);
      });
    });

    it("Should create a new scrim to compute a lobby for a scrim that has already been computed with a different overstat", async () => {
      getScrimsByDiscordChannel.mockReturnValue(
        Promise.resolve([
          {
            active: true,
            id: scrimId,
            discordChannel: channelId,
            dateTime: time,
            overstatId,
            scrimType: ScrimType.regular,
          },
        ]),
      );

      const newLobbyOverstatLink = overstatLink + "-different";
      const newLobbyOverstatId = overstatId + "-different";

      getTournamentIdSpy.mockImplementation((link) => {
        switch (link) {
          case overstatLink:
            return overstatId;
          case newLobbyOverstatLink:
            return newLobbyOverstatId;
        }
      });

      const result = await service.computeScrim(admin, channelId, [
        newLobbyOverstatLink,
      ]);
      expect(result).toEqual({ links: [newLobbyOverstatLink], dateTime: time });

      // need to spy on db.get
      expect(getTournamentIdSpy).toHaveBeenCalledWith(newLobbyOverstatLink);
      expect(getTournamentIdSpy).toHaveBeenCalledTimes(1);

      expect(overallStatsForIdSpy).toHaveBeenCalledWith(newLobbyOverstatId);
      expect(overallStatsForIdSpy).toHaveBeenCalledTimes(1);

      expect(updateScrimSpy).toHaveBeenCalledTimes(0);

      expect(createNewScrimSpy).toHaveBeenCalledWith(
        time,
        channelId,
        newLobbyOverstatId,
        tournamentStats,
        ScrimType.regular,
      );
    });

    it("Should update a scrim that has already been computed with the same overstat link", async () => {
      getScrimsByDiscordChannel.mockReturnValue(
        Promise.resolve([
          {
            active: true,
            id: scrimId,
            discordChannel: channelId,
            dateTime: time,
            overstatId,
            scrimType: ScrimType.regular,
          },
        ]),
      );

      const result = await service.computeScrim(admin, channelId, [
        overstatLink,
      ]);
      expect(result).toEqual({ links: [overstatLink], dateTime: time });

      expect(overallStatsForIdSpy).toHaveBeenCalledWith(overstatId);

      expect(getTournamentIdSpy).toHaveBeenCalledWith(overstatLink);

      expect(updateScrimSpy).toHaveBeenCalledTimes(1);
      expect(updateScrimSpy).toHaveBeenCalledWith(scrimId, {
        overstatId,
        overstatJson: tournamentStats,
      });

      expect(createNewScrimSpy).not.toHaveBeenCalled();
    });

    it("should throw an error if no scrims are found", async () => {
      getScrimsByDiscordChannel.mockReturnValue(Promise.resolve([]));

      const causeException = async () => {
        await service.computeScrim(admin, channelId, [overstatLink]);
      };

      await expect(causeException).rejects.toThrow(
        "No scrim found for that channel",
      );
      expect(getTournamentIdSpy).not.toHaveBeenCalled();
    });

    /* TODO: Update these tests to use the not yet implemented discord error reporting system
        it("should throw an error if hf upload fails", async () => {
          huggingFaceUploadSpy.mockImplementationOnce(() => {
            throw Error("433 connection timeout");
          });

          const causeException = async () => {
            await service.computeScrim(admin, channelId, [overstatLink]);
          };

          await expect(causeException).rejects.toThrow(
            "Completed computation, but upload to hugging face failed. Error: 433 connection timeout",
          );
          expect(updateScrimSpy).toHaveBeenCalledTimes(1);
        });

        it("should throw an error when multiple hf uploads fails", async () => {
          const lobby2OverstatLink = "link-different";
          const lobby2OverstatId = "id-different";

          const lobby3OverstatLink = "link-2-different";
          const lobby3OverstatId = "id-2-different";

          huggingFaceUploadSpy.mockImplementation((sentOverstatId) => {
            if (sentOverstatId === overstatId) {
              throw Error("433 connection timeout");
            } else if (sentOverstatId === lobby2OverstatId) {
              return Promise.resolve("commit url");
            } else if (sentOverstatId === lobby3OverstatId) {
              throw Error("File too large or something");
            } else {
              fail();
            }
          });

          getTournamentIdSpy.mockImplementation((link) => {
            switch (link) {
              case overstatLink:
                return overstatId;
              case lobby2OverstatLink:
                return lobby2OverstatId;
              case lobby3OverstatLink:
                return lobby3OverstatId;
            }
          });

          const causeException = async () => {
            await service.computeScrim(admin, channelId, [
              overstatLink,
              lobby2OverstatLink,
              lobby3OverstatLink,
            ]);
          };

          await expect(causeException).rejects.toThrow(
            "Scrims computed, but failed to upload stats to hugging face for the following overstat ids:\nid-different: Error: 433 connection timeout\nid-2-different: Error: File too large or something",
          );
          expect(updateScrimSpy).toHaveBeenCalledTimes(1);
          expect(createNewScrimSpy).toHaveBeenCalledTimes(2);
        });
        */
  });
});
