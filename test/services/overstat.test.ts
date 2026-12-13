import { OverstatService } from "../../src/services/overstat";
import { mockOverstatResponse } from "../mocks/overstat-response.mock";
import { Actor, DiscordUserRef } from "../../src/types/discord-ref";
import { AuthService, UnauthorizedError } from "../../src/services/auth";
import { provideMagickalMock } from "../mocks/magickal-mock";
import { Player } from "../../src/models/Player";
import { LeaguePlayer } from "../../src/models/league-models";
import { DbMock } from "../mocks/db.mock";

describe("Overstat", () => {
  let overstatService: OverstatService;
  let dbMock: DbMock;
  let authServiceMock: jest.Mocked<AuthService>;
  const admin: Actor = { id: "admin", displayName: "Admin", roleIds: ["r"] };
  const overstatLink =
    "https://overstat.gg/tournament/vesa/9994.The_Void_Scrim_Lobby_1_8pm_11_/standings/overall/scoreboard";

  beforeEach(() => {
    dbMock = new DbMock();
    authServiceMock = provideMagickalMock(AuthService);
    overstatService = new OverstatService(dbMock, authServiceMock);
    global.fetch = jest.fn();
  });

  describe("get overstat data", () => {
    it("Should get data", async () => {
      // Set up mock fetch to resolve with the mock data
      (global.fetch as jest.Mock).mockResolvedValue({
        ok: true,
        text: async () => mockOverstatResponse,
      });
      const { stats } =
        await overstatService.getOverallStatsForLink(overstatLink);
      expect(stats.analytics).toBeDefined();
      expect(global.fetch).toHaveBeenCalledWith(
        "https://overstat.gg/api/stats/9994/overall",
      );
    });

    describe("errors", () => {
      it("Should throw can't split error", async () => {
        const causeException = async () => {
          await overstatService.getOverallStatsForLink(
            "https://overstat.gg/_7zpee",
          );
        };
        await expect(causeException).rejects.toThrow(
          "URL Malformated, make sure you are using the fully built url and not the shortcode",
        );
      });

      it("Should throw no tournament code error", async () => {
        const causeException = async () => {
          await overstatService.getOverallStatsForLink(
            "https://overstat.gg/tournament/vesa/.The_Void_Scrim_Lobby_1_8pm_11_/standings/overall/scoreboard",
          );
        };
        await expect(causeException).rejects.toThrow(
          "URL Malformated no tournament id found, make sure you are using the fully built url and not the shortcode",
        );
      });
    });
  });

  describe("getLobbyName()", () => {
    it("Should return the lobby name with underscores replaced by spaces", () => {
      const result = overstatService.getLobbyName(overstatLink);
      expect(result).toEqual("The Void Scrim Lobby 1 8pm 11 ");
    });

    it("Should return the lobby name from a VESA scrim link with the date stripped", () => {
      const result = overstatService.getLobbyName(
        "https://overstat.gg/tournament/141/19989.VESA_Scrim_Lobby_1_4_18_2026/standings/overall/scoreboard",
      );
      expect(result).toEqual("VESA Scrim Lobby 1");
    });
  });

  it("Should link a players overstat", async () => {
    const insertPlayerSpy = jest.spyOn(dbMock, "insertPlayerIfNotExists");
    insertPlayerSpy.mockReturnValue(Promise.resolve({ id: "db id" } as Player));
    const discordUser: DiscordUserRef = {
      id: "discord id",
      displayName: "TheHeuman",
    };
    await overstatService.linkOverstat(
      { ...discordUser, roleIds: [] },
      "https://overstat.gg/player/357606/overview",
    );
    expect(insertPlayerSpy).toHaveBeenCalledWith(
      "discord id",
      "TheHeuman",
      "357606",
    );
  });

  describe("Fail to link a players overstat", () => {
    const discordUser: DiscordUserRef = {
      id: "discord id",
      displayName: "TheHeuman",
    };

    it("Should fail because its not an valid link", async () => {
      const insertPlayerSpy = jest.spyOn(dbMock, "insertPlayerIfNotExists");
      insertPlayerSpy.mockReturnValue(
        Promise.resolve({ id: "db id" } as Player),
      );

      const causeException = async () => {
        await overstatService.linkOverstat(
          { ...discordUser, roleIds: [] },
          "F5 | StabJackal",
        );
      };
      await expect(causeException).rejects.toThrow("Invalid URL");
      expect(insertPlayerSpy).not.toHaveBeenCalled();
    });

    it("Should fail because its not an overstat link", async () => {
      const insertPlayerSpy = jest.spyOn(dbMock, "insertPlayerIfNotExists");
      insertPlayerSpy.mockReturnValue(
        Promise.resolve({ id: "db id" } as Player),
      );

      const causeException = async () => {
        await overstatService.linkOverstat(
          { ...discordUser, roleIds: [] },
          "https://google.com/player/357606/overview",
        );
      };
      await expect(causeException).rejects.toThrow("Not an overstat link");
      expect(insertPlayerSpy).not.toHaveBeenCalled();
    });

    it("Should fail because its not a player link", async () => {
      const insertPlayerSpy = jest.spyOn(dbMock, "insertPlayerIfNotExists");
      insertPlayerSpy.mockReturnValue(
        Promise.resolve({ id: "db id" } as Player),
      );

      const causeException = async () => {
        await overstatService.linkOverstat(
          { ...discordUser, roleIds: [] },
          "https://overstat.gg/account/overview",
        );
      };
      await expect(causeException).rejects.toThrow(
        "Not a link to a player overview",
      );
      expect(insertPlayerSpy).not.toHaveBeenCalled();
    });

    it("Should fail because theres no player id", async () => {
      const insertPlayerSpy = jest.spyOn(dbMock, "insertPlayerIfNotExists");
      insertPlayerSpy.mockReturnValue(
        Promise.resolve({ id: "db id" } as Player),
      );

      const causeException = async () => {
        await overstatService.linkOverstat(
          { ...discordUser, roleIds: [] },
          "https://overstat.gg/player/TheHeuman/overview",
        );
      };
      await expect(causeException).rejects.toThrow(
        "No player ID found in link.",
      );
      expect(insertPlayerSpy).not.toHaveBeenCalled();
    });
  });

  it("Should get a players overstat", async () => {
    const getPlayerSpy = jest.spyOn(dbMock, "getPlayerFromDiscordId");
    getPlayerSpy.mockReturnValue(
      Promise.resolve({
        id: "db id",
        displayName: "TheHeuman",
        overstatId: "357606",
        discordId: "discord id",
      }),
    );
    const overstatLink = await overstatService.getPlayerOverstat({
      id: "discord id",
      displayName: "TheHeuman",
    });
    expect(getPlayerSpy).toHaveBeenCalledWith("discord id");
    expect(overstatLink).toEqual("https://overstat.gg/player/357606/overview");
  });

  describe("getPlayerFromOverstatLink()", () => {
    const playerLink = "https://overstat.gg/player/357606/overview";

    it("Should look the player up by overstat id for an admin", async () => {
      const lookupSpy = jest
        .spyOn(dbMock, "getPlayerFromOverstatId")
        .mockResolvedValue(undefined);
      await overstatService.getPlayerFromOverstatLink(admin, playerLink);
      expect(authServiceMock.requirePermission).toHaveBeenCalledWith(
        admin,
        "manage_player_links",
      );
      expect(lookupSpy).toHaveBeenCalledWith("357606");
    });

    it("Should refuse a non-admin without looking anyone up", async () => {
      authServiceMock.requirePermission.mockRejectedValue(
        new UnauthorizedError("manage_player_links"),
      );
      const lookupSpy = jest.spyOn(dbMock, "getPlayerFromOverstatId");
      await expect(
        overstatService.getPlayerFromOverstatLink(admin, playerLink),
      ).rejects.toThrow(UnauthorizedError);
      expect(lookupSpy).not.toHaveBeenCalled();
    });
  });

  describe("linkOverstat() / getOverstatLink()", () => {
    const playerLink = "https://overstat.gg/player/357606/overview";
    const member: Actor = {
      id: "member id",
      displayName: "Member",
      roleIds: [],
    };
    const other: DiscordUserRef = { id: "other id", displayName: "Other" };

    beforeEach(() => {
      jest
        .spyOn(dbMock, "insertPlayerIfNotExists")
        .mockResolvedValue({ id: "db id" } as Player);
      jest.spyOn(dbMock, "getPlayerFromDiscordId").mockResolvedValue({
        id: "db id",
        displayName: "x",
        overstatId: "357606",
        discordId: "x",
      });
    });

    it("Should let a member link and get their own overstat without a permission check", async () => {
      const insertSpy = jest.spyOn(dbMock, "insertPlayerIfNotExists");
      const linked = await overstatService.linkOverstat(member, playerLink);
      expect(linked).toEqual({ id: "member id", displayName: "Member" });
      expect(insertSpy).toHaveBeenCalledWith("member id", "Member", "357606");

      const fetched = await overstatService.getOverstatLink(member, {
        id: "member id",
        displayName: "Member",
      });
      expect(fetched).toEqual({
        player: { id: "member id", displayName: "Member" },
        link: playerLink,
      });
      expect(authServiceMock.requirePermission).not.toHaveBeenCalled();
    });

    it("Should let an admin link and get someone else's overstat", async () => {
      const insertSpy = jest.spyOn(dbMock, "insertPlayerIfNotExists");
      expect(
        await overstatService.linkOverstat(admin, playerLink, other),
      ).toEqual(other);
      expect(insertSpy).toHaveBeenCalledWith("other id", "Other", "357606");
      expect(await overstatService.getOverstatLink(admin, other)).toEqual({
        player: other,
        link: playerLink,
      });
      expect(authServiceMock.requirePermission).toHaveBeenCalledWith(
        admin,
        "manage_player_links",
      );
    });

    it("Should refuse a member acting on someone else before touching data", async () => {
      authServiceMock.requirePermission.mockRejectedValue(
        new UnauthorizedError("manage_player_links"),
      );
      const insertSpy = jest.spyOn(dbMock, "insertPlayerIfNotExists");
      const getSpy = jest.spyOn(dbMock, "getPlayerFromDiscordId");
      await expect(
        overstatService.linkOverstat(member, playerLink, other),
      ).rejects.toThrow(UnauthorizedError);
      await expect(
        overstatService.getOverstatLink(member, other),
      ).rejects.toThrow(UnauthorizedError);
      expect(insertSpy).not.toHaveBeenCalled();
      expect(getSpy).not.toHaveBeenCalled();
    });
  });

  describe("resolvePlayerOverstatLinks()", () => {
    const url = (id: string) => `https://overstat.gg/player/${id}/overview`;
    const captain: LeaguePlayer = {
      name: "Captain",
      discordId: "captain",
      overstatLink: url("111"),
    };
    const linked: LeaguePlayer = {
      name: "Linked",
      discordId: "linked",
      overstatLink: "none",
    };
    const newbie: LeaguePlayer = {
      name: "Newbie",
      discordId: "newbie",
      overstatLink: undefined,
    };
    // captain: stored 111; linked: stored 222; newbie and anyone else: no row.
    const stored: Record<string, Player | undefined> = {
      captain: {
        id: "c",
        discordId: "captain",
        displayName: "Captain",
        overstatId: "111",
      },
      linked: {
        id: "l",
        discordId: "linked",
        displayName: "Linked",
        overstatId: "222",
      },
    };
    let insertSpy: jest.SpyInstance;

    beforeEach(() => {
      jest
        .spyOn(dbMock, "getPlayerFromDiscordId")
        .mockImplementation(async (discordId: string) => stored[discordId]);
      insertSpy = jest
        .spyOn(dbMock, "insertPlayerIfNotExists")
        .mockResolvedValue({ id: "db id" } as Player);
    });

    it("Should use stored links for none or missing input and keep matching links", async () => {
      const result = await overstatService.resolvePlayerOverstatLinks([
        captain,
        linked,
        newbie,
      ]);
      expect(result.map((p) => p.overstatLink)).toEqual([
        url("111"),
        url("222"),
        undefined,
      ]);
      expect(insertSpy).not.toHaveBeenCalled();
    });

    it("Should save a first link for a player with none, as the canonical url", async () => {
      const result = await overstatService.resolvePlayerOverstatLinks([
        {
          ...newbie,
          overstatLink: "https://overstat.gg/player/333.Newbie/overview",
        },
      ]);
      expect(result[0].overstatLink).toEqual(url("333"));
      expect(insertSpy).toHaveBeenCalledWith("newbie", "Newbie", "333");
    });

    it("Should treat None and empty input like no link", async () => {
      const result = await overstatService.resolvePlayerOverstatLinks([
        { ...linked, overstatLink: "None" },
        { ...newbie, overstatLink: "  " },
      ]);
      expect(result.map((p) => p.overstatLink)).toEqual([
        url("222"),
        undefined,
      ]);
    });

    it("Should reject a link that doesn't match the stored one and save nothing", async () => {
      await expect(
        overstatService.resolvePlayerOverstatLinks([
          { ...newbie, overstatLink: url("333") },
          { ...captain, overstatLink: url("999") },
        ]),
      ).rejects.toThrow(
        "Overstat provided for Captain does not match the overstat already linked to them",
      );
      expect(insertSpy).not.toHaveBeenCalled();
    });

    it("Should reject an invalid link, naming the player, and save nothing", async () => {
      await expect(
        overstatService.resolvePlayerOverstatLinks([
          { ...newbie, overstatLink: url("333") },
          { ...linked, overstatLink: "https://example.com/player/1" },
        ]),
      ).rejects.toThrow(
        "Invalid overstat link for Linked: Not an overstat link",
      );
      expect(insertSpy).not.toHaveBeenCalled();
    });

    it("Should reject different links for a player named twice and save nothing", async () => {
      await expect(
        overstatService.resolvePlayerOverstatLinks([
          { ...newbie, overstatLink: url("333") },
          { ...newbie, overstatLink: url("444") },
        ]),
      ).rejects.toThrow("Different overstat links were provided for Newbie");
      expect(insertSpy).not.toHaveBeenCalled();
    });

    it("Should save a player named twice once, and give every mention their link", async () => {
      const result = await overstatService.resolvePlayerOverstatLinks([
        { ...newbie, overstatLink: "none" },
        { ...newbie, overstatLink: url("333") },
        { ...newbie, overstatLink: url("333") },
      ]);
      expect(result.map((p) => p.overstatLink)).toEqual([
        url("333"),
        url("333"),
        url("333"),
      ]);
      expect(insertSpy).toHaveBeenCalledTimes(1);
      expect(insertSpy).toHaveBeenCalledWith("newbie", "Newbie", "333");
    });

    describe("requireLinkFor", () => {
      it("Should reject a required player with no link given or stored, and save nothing", async () => {
        await expect(
          overstatService.resolvePlayerOverstatLinks(
            [newbie, { ...captain, discordId: "other", name: "Other" }],
            { requireLinkFor: ["newbie"] },
          ),
        ).rejects.toThrow(
          "Newbie has no overstat linked. Provide their overstat link, or say they don't have one",
        );
        expect(insertSpy).not.toHaveBeenCalled();
      });

      it("Should accept a required player whose link is stored", async () => {
        const result = await overstatService.resolvePlayerOverstatLinks(
          [{ ...linked, overstatLink: undefined }],
          { requireLinkFor: ["linked"] },
        );
        expect(result[0].overstatLink).toEqual(url("222"));
      });

      it("Should accept a required player whose link is given", async () => {
        const result = await overstatService.resolvePlayerOverstatLinks(
          [{ ...newbie, overstatLink: url("444") }],
          { requireLinkFor: ["newbie"] },
        );
        expect(result[0].overstatLink).toEqual(url("444"));
      });

      it("Should accept a required player the request says has none", async () => {
        const result = await overstatService.resolvePlayerOverstatLinks(
          [{ ...newbie, overstatLink: "None" }],
          { requireLinkFor: ["newbie"] },
        );
        expect(result[0].overstatLink).toBeUndefined();
      });
    });

    it("Should throw when a lookup fails instead of treating it as no link", async () => {
      jest
        .spyOn(dbMock, "getPlayerFromDiscordId")
        .mockRejectedValue(new Error("db down"));
      await expect(
        overstatService.resolvePlayerOverstatLinks([
          { ...newbie, overstatLink: url("333") },
        ]),
      ).rejects.toThrow("db down");
      expect(insertSpy).not.toHaveBeenCalled();
    });
  });
});
