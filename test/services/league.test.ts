import {
  applicationForm,
  validAnswers,
} from "../mocks/league-application-form.mock";
import { LeagueService, SheetsPlayer } from "../../src/services/league";
import {
  LeagueDataRepository,
  RosterChangeData,
  SignupData,
  SignupResult,
  SubRequestData,
  WriteResult,
} from "../../src/repositories/league-data.repository";
import {
  LeaguePlayer,
  PlayerRank,
  Platform,
  VesaDivision,
} from "../../src/models/league-models";
import { seasonRecord } from "../mocks/league-season.mock";
import { DiscordUserRef } from "../../src/types/discord-ref";
import { OverstatService } from "../../src/services/overstat";
import { provideMagickalMock } from "../mocks/magickal-mock";

const mockRepository: jest.Mocked<LeagueDataRepository> = {
  writeSignup: jest.fn(),
  findRequestSeason: jest.fn(),
  writeSubRequest: jest.fn(),
  writeRosterChange: jest.fn(),
  getRosterDiscordIds: jest.fn(),
  getTeamSignup: jest.fn(),
  updateSignup: jest.fn(),
};

const signer: DiscordUserRef = { id: "player1id", displayName: "Player 1" };

describe("League Service", () => {
  let leagueService: LeagueService;
  let overstatServiceMock: jest.Mocked<OverstatService>;

  const player1: SheetsPlayer = {
    name: "Player 1",
    discordId: "player1id",
    elo: undefined,
    rank: PlayerRank.Bronze,
    previous_season_vesa_division: VesaDivision.Division1,
    platform: Platform.pc,
    overstatLink: "https://overstat.gg/1",
  };

  const player2: SheetsPlayer = {
    name: "Player 2",
    discordId: "player2id",
    elo: undefined,
    rank: PlayerRank.Silver,
    previous_season_vesa_division: VesaDivision.Division2,
    platform: Platform.playstation,
    overstatLink: "https://overstat.gg/2",
  };

  const player3: SheetsPlayer = {
    name: "Player 3",
    discordId: "player3id",
    elo: undefined,
    rank: PlayerRank.Gold,
    previous_season_vesa_division: VesaDivision.None,
    platform: Platform.xbox,
    overstatLink: undefined,
  };

  const seasonInfo = {
    signupPrioEndDate: "2025-12-25T00:00:00Z",
    startDate: "2026-01-01T00:00:00Z",
  };

  beforeEach(() => {
    jest.clearAllMocks();
    overstatServiceMock = provideMagickalMock(OverstatService);
    // By default the resolver passes players through unchanged.
    overstatServiceMock.resolvePlayerOverstatLinks.mockImplementation(
      async (players) => players,
    );
    leagueService = new LeagueService(mockRepository, overstatServiceMock);
  });

  describe("signup", () => {
    const signupData: SignupData = {
      teamName: "team name",
      teamNoDays: "Mondays",
      teamCompKnowledge: "2 days a week, 2 years, EEC",
      player1,
      player2,
      player3,
      additionalComments: "Additional comments",
    };

    it("Should delegate to repository.writeSignup with correct args", async () => {
      const repoResult: SignupResult = { rowNumber: 5, seasonInfo };
      mockRepository.writeSignup.mockResolvedValueOnce(repoResult);

      const result = await leagueService.signup(
        signupData.teamName,
        signupData.teamNoDays,
        signupData.teamCompKnowledge,
        signupData.player1,
        signupData.player2,
        signupData.player3,
        signupData.additionalComments,
        signer,
      );

      expect(mockRepository.writeSignup).toHaveBeenCalledWith(signupData);
      expect(result).toEqual({
        ...repoResult,
        timing: "season_started",
        players: [player1, player2, player3],
        playersOnOtherTeams: [],
      });
    });

    it("Should write the players with their resolved overstat links", async () => {
      const resolvedLink = "https://overstat.gg/player/3/overview";
      overstatServiceMock.resolvePlayerOverstatLinks.mockImplementationOnce(
        async (players) =>
          players.map((p) =>
            p.discordId === "player3id"
              ? { ...p, overstatLink: resolvedLink }
              : p,
          ),
      );
      mockRepository.writeSignup.mockResolvedValueOnce({
        rowNumber: 5,
        seasonInfo,
      });

      await leagueService.signup(
        signupData.teamName,
        signupData.teamNoDays,
        signupData.teamCompKnowledge,
        player1,
        player2,
        player3,
        signupData.additionalComments,
        signer,
      );

      expect(
        overstatServiceMock.resolvePlayerOverstatLinks,
      ).toHaveBeenCalledWith([player1, player2, player3]);
      expect(mockRepository.writeSignup).toHaveBeenCalledWith({
        ...signupData,
        player3: { ...player3, overstatLink: resolvedLink },
      });
    });

    it("Should pass the application along with the signer as its submitter", async () => {
      mockRepository.writeSignup.mockResolvedValueOnce({
        rowNumber: 5,
        seasonInfo,
      });
      const application = {
        form: applicationForm(),
        answers: validAnswers(),
      };

      await leagueService.signup(
        signupData.teamName,
        signupData.teamNoDays,
        signupData.teamCompKnowledge,
        player1,
        player2,
        player3,
        signupData.additionalComments,
        signer,
        application,
      );

      expect(mockRepository.writeSignup).toHaveBeenCalledWith({
        ...signupData,
        application,
        submittedByDiscordId: signer.id,
      });
    });

    it("Should reject a signup by someone who isn't on the team", async () => {
      await expect(
        leagueService.signup(
          signupData.teamName,
          signupData.teamNoDays,
          signupData.teamCompKnowledge,
          player1,
          player2,
          player3,
          signupData.additionalComments,
          { id: "outsiderid", displayName: "Outsider" },
        ),
      ).rejects.toThrow("Whoever signs a team up must be one of its players");
      expect(
        overstatServiceMock.resolvePlayerOverstatLinks,
      ).not.toHaveBeenCalled();
    });

    it("Should not write the signup when an overstat link is rejected", async () => {
      overstatServiceMock.resolvePlayerOverstatLinks.mockRejectedValueOnce(
        new Error("Invalid overstat link for Player 2"),
      );
      await expect(
        leagueService.signup(
          signupData.teamName,
          signupData.teamNoDays,
          signupData.teamCompKnowledge,
          player1,
          player2,
          player3,
          signupData.additionalComments,
          signer,
        ),
      ).rejects.toThrow("Invalid overstat link for Player 2");
      expect(mockRepository.writeSignup).not.toHaveBeenCalled();
    });

    describe("timing", () => {
      const signupAt = async (now: string) => {
        jest.useFakeTimers({ now: new Date(now) });
        mockRepository.writeSignup.mockResolvedValueOnce({
          rowNumber: 5,
          seasonInfo,
        });
        const result = await leagueService.signup(
          signupData.teamName,
          signupData.teamNoDays,
          signupData.teamCompKnowledge,
          signupData.player1,
          signupData.player2,
          signupData.player3,
          signupData.additionalComments,
          signer,
        );
        jest.useRealTimers();
        return result?.timing;
      };

      it("Should be on time during the priority window", async () => {
        expect(await signupAt("2025-12-20T00:00:00Z")).toBe("on_time");
      });

      it("Should be after the priority window before the season starts", async () => {
        expect(await signupAt("2025-12-28T00:00:00Z")).toBe(
          "after_prio_window",
        );
      });

      it("Should be season started once the season has begun", async () => {
        expect(await signupAt("2026-01-02T00:00:00Z")).toBe("season_started");
      });
    });

    it("Should return null when repository returns null", async () => {
      mockRepository.writeSignup.mockResolvedValueOnce(null);

      const result = await leagueService.signup(
        signupData.teamName,
        signupData.teamNoDays,
        signupData.teamCompKnowledge,
        signupData.player1,
        signupData.player2,
        signupData.player3,
        signupData.additionalComments,
        signer,
      );

      expect(result).toBeNull();
    });

    it("Should return null when repository returns rowNumber: null", async () => {
      mockRepository.writeSignup.mockResolvedValueOnce({
        rowNumber: null,
        seasonInfo,
      });

      const result = await leagueService.signup(
        signupData.teamName,
        signupData.teamNoDays,
        signupData.teamCompKnowledge,
        signupData.player1,
        signupData.player2,
        signupData.player3,
        signupData.additionalComments,
        signer,
      );

      expect(result).toBeNull();
    });

    it("Should propagate errors thrown by the repository", async () => {
      mockRepository.writeSignup.mockRejectedValueOnce(
        new Error("No season found with active signups."),
      );

      await expect(
        leagueService.signup(
          signupData.teamName,
          signupData.teamNoDays,
          signupData.teamCompKnowledge,
          signupData.player1,
          signupData.player2,
          signupData.player3,
          signupData.additionalComments,
          signer,
        ),
      ).rejects.toThrow("No season found with active signups.");
    });
  });

  const season = seasonRecord();
  /** Two seasons are open and nothing says which one a request is for. */
  const refuseSeason = () =>
    mockRepository.findRequestSeason.mockRejectedValueOnce(
      new Error("Can't tell which season this is for"),
    );

  beforeEach(() => {
    mockRepository.findRequestSeason.mockReset().mockResolvedValue(season);
  });

  describe("subRequest", () => {
    const playerOut: LeaguePlayer = {
      name: "Player Out",
      discordId: "playeroutid",
      overstatLink: "https://overstat.gg/out",
    };

    const playerIn: LeaguePlayer = {
      name: "Player In",
      discordId: "playerinid",
      overstatLink: undefined,
    };

    const commandUser: DiscordUserRef = {
      displayName: "Commander",
      id: "commanderid",
    };

    const subRequestData: SubRequestData = {
      season,
      teamDivision: "Division4",
      teamName: "Dude Cube",
      weekNumber: "Week1",
      playerOut,
      playerIn,
      playerInDivision: "Division5",
      commandUser,
      additionalComments: "Some comments",
    };

    it("Should save nothing, overstat links included, when the season can't be found", async () => {
      refuseSeason();
      await expect(
        leagueService.subRequest(
          subRequestData.teamDivision,
          subRequestData.teamName,
          subRequestData.weekNumber,
          subRequestData.playerOut,
          subRequestData.playerIn,
          subRequestData.playerInDivision,
          subRequestData.commandUser,
          subRequestData.additionalComments,
        ),
      ).rejects.toThrow("Can't tell which season this is for");
      expect(mockRepository.findRequestSeason).toHaveBeenCalledWith(
        "Dude Cube",
      );
      expect(
        overstatServiceMock.resolvePlayerOverstatLinks,
      ).not.toHaveBeenCalled();
      expect(mockRepository.writeSubRequest).not.toHaveBeenCalled();
    });

    it("Should delegate to repository.writeSubRequest and map url to sheetUrl", async () => {
      const repoResult: WriteResult = {
        rowNumber: 3,
        url: "https://docs.google.com/spreadsheets/d/sub_sheet_id",
        tabName: "DIV 4 Log",
      };
      mockRepository.writeSubRequest.mockResolvedValueOnce(repoResult);

      const result = await leagueService.subRequest(
        subRequestData.teamDivision,
        subRequestData.teamName,
        subRequestData.weekNumber,
        subRequestData.playerOut,
        subRequestData.playerIn,
        subRequestData.playerInDivision,
        subRequestData.commandUser,
        subRequestData.additionalComments,
      );

      expect(
        overstatServiceMock.resolvePlayerOverstatLinks,
      ).toHaveBeenCalledWith([playerOut, playerIn], {
        requireLinkFor: [playerOut.discordId],
      });
      expect(mockRepository.writeSubRequest).toHaveBeenCalledWith(
        subRequestData,
      );
      expect(result).toEqual({
        rowNumber: 3,
        sheetUrl: "https://docs.google.com/spreadsheets/d/sub_sheet_id",
        tabName: "DIV 4 Log",
        playerOut,
        playerIn,
      });
    });

    it("Should reject a player subbing in from a higher division", async () => {
      await expect(
        leagueService.subRequest(
          "Division4",
          subRequestData.teamName,
          subRequestData.weekNumber,
          playerOut,
          playerIn,
          "Division2",
          subRequestData.commandUser,
          subRequestData.additionalComments,
        ),
      ).rejects.toThrow(
        "Player In is in Division2, a higher division than the team's (Division4)",
      );
      expect(
        overstatServiceMock.resolvePlayerOverstatLinks,
      ).not.toHaveBeenCalled();
    });

    it.each(["0", "4", "toString", "constructor", "__proto__", "Division9"])(
      "Should reject %p as a division before saving anything",
      async (division) => {
        for (const [team, playerIn] of [
          [division, "None"],
          ["Division4", division],
        ]) {
          await expect(
            leagueService.subRequest(
              team,
              subRequestData.teamName,
              subRequestData.weekNumber,
              playerOut,
              subRequestData.playerIn,
              playerIn,
              subRequestData.commandUser,
              subRequestData.additionalComments,
            ),
          ).rejects.toThrow(`Unknown division: ${division}`);
        }
        expect(
          overstatServiceMock.resolvePlayerOverstatLinks,
        ).not.toHaveBeenCalled();
        expect(mockRepository.writeSubRequest).not.toHaveBeenCalled();
      },
    );

    it("Should reject a sub request for a team with no division", async () => {
      await expect(
        leagueService.subRequest(
          "None",
          subRequestData.teamName,
          subRequestData.weekNumber,
          playerOut,
          subRequestData.playerIn,
          "Division1",
          subRequestData.commandUser,
          subRequestData.additionalComments,
        ),
      ).rejects.toThrow(
        `${subRequestData.teamName} must be in a division, not None`,
      );
      expect(
        overstatServiceMock.resolvePlayerOverstatLinks,
      ).not.toHaveBeenCalled();
      expect(mockRepository.writeSubRequest).not.toHaveBeenCalled();
    });

    it("Should not write the sub request when an overstat link is rejected", async () => {
      overstatServiceMock.resolvePlayerOverstatLinks.mockRejectedValueOnce(
        new Error(
          "Player Out has no overstat linked. Provide their overstat link, or say they don't have one",
        ),
      );
      await expect(
        leagueService.subRequest(
          subRequestData.teamDivision,
          subRequestData.teamName,
          subRequestData.weekNumber,
          { ...playerOut, overstatLink: undefined },
          subRequestData.playerIn,
          subRequestData.playerInDivision,
          subRequestData.commandUser,
          subRequestData.additionalComments,
        ),
      ).rejects.toThrow("Player Out has no overstat linked");
      expect(mockRepository.writeSubRequest).not.toHaveBeenCalled();
    });

    it("Should allow a player with no division to sub in", async () => {
      mockRepository.writeSubRequest.mockResolvedValueOnce({
        rowNumber: 3,
        url: null,
        tabName: null,
      });
      await expect(
        leagueService.subRequest(
          "Division4",
          subRequestData.teamName,
          subRequestData.weekNumber,
          playerOut,
          playerIn,
          "None",
          subRequestData.commandUser,
          subRequestData.additionalComments,
        ),
      ).resolves.toMatchObject({ rowNumber: 3 });
    });

    it("Should pass through null rowNumber from repository", async () => {
      mockRepository.writeSubRequest.mockResolvedValueOnce({
        rowNumber: null,
        url: "https://docs.google.com/spreadsheets/d/sub_sheet_id",
        tabName: "DIV 4 Log",
      });

      const result = await leagueService.subRequest(
        subRequestData.teamDivision,
        subRequestData.teamName,
        subRequestData.weekNumber,
        subRequestData.playerOut,
        subRequestData.playerIn,
        subRequestData.playerInDivision,
        subRequestData.commandUser,
        subRequestData.additionalComments,
      );

      expect(result.rowNumber).toBeNull();
    });

    it("Should propagate errors thrown by the repository", async () => {
      mockRepository.writeSubRequest.mockRejectedValueOnce(
        new Error("Sheets failure"),
      );

      await expect(
        leagueService.subRequest(
          subRequestData.teamDivision,
          subRequestData.teamName,
          subRequestData.weekNumber,
          subRequestData.playerOut,
          subRequestData.playerIn,
          subRequestData.playerInDivision,
          subRequestData.commandUser,
          subRequestData.additionalComments,
        ),
      ).rejects.toThrow("Sheets failure");
    });
  });

  describe("rosterChange", () => {
    const playerOut: LeaguePlayer = {
      name: "Player Out",
      discordId: "playeroutid",
      overstatLink: "https://overstat.gg/out",
    };

    const playerIn: LeaguePlayer = {
      name: "Player In",
      discordId: "playerinid",
      overstatLink: undefined,
    };

    const commandUser: DiscordUserRef = {
      displayName: "Commander",
      id: "commanderid",
    };

    const rosterChangeData: RosterChangeData = {
      season,
      teamDivision: "Division4",
      teamName: "Dude Cube",
      playerOut,
      playerIn,
      commandUser,
      additionalComments: "Some comments",
    };

    it.each(["0", "4", "toString", "constructor", "__proto__", "Division9"])(
      "Should reject %p as the team's division before saving anything",
      async (division) => {
        await expect(
          leagueService.rosterChange(
            division,
            rosterChangeData.teamName,
            playerOut,
            rosterChangeData.playerIn,
            rosterChangeData.commandUser,
            rosterChangeData.additionalComments,
          ),
        ).rejects.toThrow(`Unknown division: ${division}`);
        expect(
          overstatServiceMock.resolvePlayerOverstatLinks,
        ).not.toHaveBeenCalled();
        expect(mockRepository.writeRosterChange).not.toHaveBeenCalled();
      },
    );

    it("Should not write the roster change when an overstat link is rejected", async () => {
      overstatServiceMock.resolvePlayerOverstatLinks.mockRejectedValueOnce(
        new Error(
          "Player Out has no overstat linked. Provide their overstat link, or say they don't have one",
        ),
      );
      await expect(
        leagueService.rosterChange(
          rosterChangeData.teamDivision,
          rosterChangeData.teamName,
          { ...playerOut, overstatLink: undefined },
          rosterChangeData.playerIn,
          rosterChangeData.commandUser,
          rosterChangeData.additionalComments,
        ),
      ).rejects.toThrow("Player Out has no overstat linked");
      expect(mockRepository.writeRosterChange).not.toHaveBeenCalled();
    });

    it("Should reject a roster change for a team with no division", async () => {
      await expect(
        leagueService.rosterChange(
          "None",
          rosterChangeData.teamName,
          playerOut,
          rosterChangeData.playerIn,
          rosterChangeData.commandUser,
          rosterChangeData.additionalComments,
        ),
      ).rejects.toThrow(
        `${rosterChangeData.teamName} must be in a division, not None`,
      );
      expect(
        overstatServiceMock.resolvePlayerOverstatLinks,
      ).not.toHaveBeenCalled();
      expect(mockRepository.writeRosterChange).not.toHaveBeenCalled();
    });

    it("Should save nothing, overstat links included, when the season can't be found", async () => {
      refuseSeason();
      await expect(
        leagueService.rosterChange(
          rosterChangeData.teamDivision,
          rosterChangeData.teamName,
          rosterChangeData.playerOut,
          rosterChangeData.playerIn,
          rosterChangeData.commandUser,
          rosterChangeData.additionalComments,
        ),
      ).rejects.toThrow("Can't tell which season this is for");
      expect(mockRepository.findRequestSeason).toHaveBeenCalledWith(
        "Dude Cube",
      );
      expect(
        overstatServiceMock.resolvePlayerOverstatLinks,
      ).not.toHaveBeenCalled();
      expect(mockRepository.writeRosterChange).not.toHaveBeenCalled();
    });

    it("Should delegate to repository.writeRosterChange and map url to sheetUrl", async () => {
      const repoResult: WriteResult = {
        rowNumber: 7,
        url: "https://docs.google.com/spreadsheets/d/roster_sheet_id",
        tabName: "roster_tab_name",
      };
      mockRepository.writeRosterChange.mockResolvedValueOnce(repoResult);

      const result = await leagueService.rosterChange(
        rosterChangeData.teamDivision,
        rosterChangeData.teamName,
        rosterChangeData.playerOut,
        rosterChangeData.playerIn,
        rosterChangeData.commandUser,
        rosterChangeData.additionalComments,
      );

      expect(
        overstatServiceMock.resolvePlayerOverstatLinks,
      ).toHaveBeenCalledWith([playerOut, playerIn], {
        requireLinkFor: [playerOut.discordId],
      });
      expect(mockRepository.writeRosterChange).toHaveBeenCalledWith(
        rosterChangeData,
      );
      expect(result).toEqual({
        rowNumber: 7,
        sheetUrl: "https://docs.google.com/spreadsheets/d/roster_sheet_id",
        tabName: "roster_tab_name",
        playerOut,
        playerIn,
      });
    });

    it("Should pass through null rowNumber from repository", async () => {
      mockRepository.writeRosterChange.mockResolvedValueOnce({
        rowNumber: null,
        url: "https://docs.google.com/spreadsheets/d/roster_sheet_id",
        tabName: "roster_tab_name",
      });

      const result = await leagueService.rosterChange(
        rosterChangeData.teamDivision,
        rosterChangeData.teamName,
        rosterChangeData.playerOut,
        rosterChangeData.playerIn,
        rosterChangeData.commandUser,
        rosterChangeData.additionalComments,
      );

      expect(result.rowNumber).toBeNull();
    });

    it("Should propagate errors thrown by the repository", async () => {
      mockRepository.writeRosterChange.mockRejectedValueOnce(
        new Error("Sheets failure"),
      );

      await expect(
        leagueService.rosterChange(
          rosterChangeData.teamDivision,
          rosterChangeData.teamName,
          rosterChangeData.playerOut,
          rosterChangeData.playerIn,
          rosterChangeData.commandUser,
          rosterChangeData.additionalComments,
        ),
      ).rejects.toThrow("Sheets failure");
    });
  });

  describe("getRosterDiscordIds", () => {
    it("Should delegate to repository.getRosterDiscordIds and return the map", async () => {
      const rosterMap = new Map([
        ["player1id", [{ id: "a", name: "Team Alpha" }]],
        ["player2id", [{ id: "b", name: "Team Beta" }]],
      ]);
      mockRepository.getRosterDiscordIds.mockResolvedValueOnce(rosterMap);

      const result = await leagueService.getRosterDiscordIds();

      expect(mockRepository.getRosterDiscordIds).toHaveBeenCalledTimes(1);
      expect(result).toBe(rosterMap);
    });

    it("Should return empty map when repository returns empty map", async () => {
      mockRepository.getRosterDiscordIds.mockResolvedValueOnce(new Map());

      const result = await leagueService.getRosterDiscordIds();

      expect(result.size).toBe(0);
    });
  });
});
