import {
  LeagueTeamRoster,
  PlayersOnOtherTeamsError,
} from "../../src/models/league-teams";
import { LeagueDbRepository } from "../../src/repositories/league-db.repository";
import {
  RosterChangeData,
  SignupData,
  SubRequestData,
} from "../../src/repositories/league-data.repository";
import {
  PlayerRank,
  Platform,
  SheetsPlayer,
  VesaDivision,
} from "../../src/models/league-models";
import { DiscordUserRef } from "../../src/types/discord-ref";
import { DbMock } from "../mocks/db.mock";
import { seasonRecord } from "../mocks/league-season.mock";
import { signupSnapshot } from "../../src/models/league-signup-history";
import { Player } from "../../src/models/Player";
import { LeagueTeamPlayerInsert } from "../../src/db/table.interfaces";
import { OverstatService } from "../../src/services/overstat";
import { provideMagickalMock } from "../mocks/magickal-mock";
import SpyInstance = jest.SpyInstance;
import {
  applicationForm,
  validAnswers,
} from "../mocks/league-application-form.mock";

describe("LeagueDbRepository", () => {
  let mockDb: DbMock;
  let repo: LeagueDbRepository;
  let getActiveLeagueSeasonSpy: SpyInstance;
  let insertPlayersSpy: SpyInstance;
  let insertLeagueSignupSpy: SpyInstance;
  let getLeagueTeamIdByNameSpy: SpyInstance;
  let insertLeagueSubRequestSpy: SpyInstance;
  let insertLeagueRosterChangeSpy: SpyInstance;
  let getLeagueTeamRostersSpy: SpyInstance;

  const activeSeason = {
    id: "season-uuid",
    signupPrioEndDate: "2025-12-25T00:00:00Z",
    signupEndDate: "2025-12-31T00:00:00Z",
    startDate: "2026-01-01T00:00:00Z",
    applicationFormId: null as string | null,
    signupSheet: {
      spreadsheetId: "sheet_id",
      tabName: "tab",
      rangeStart: "A1",
    },
    subSheet: {
      spreadsheetId: "sub_id",
      tabName: "sub_tab",
      rangeStart: "A1",
    },
    rosterChangeSheet: {
      spreadsheetId: "roster_id",
      tabName: "roster_tab",
      rangeStart: "A1",
    },
    rosterSheet: null,
  };

  const dbPlayer1: Player = {
    id: "p1-uuid",
    discordId: "player1id",
    displayName: "Player 1",
    overstatId: "111",
  };
  const dbPlayer2: Player = {
    id: "p2-uuid",
    discordId: "player2id",
    displayName: "Player 2",
    overstatId: "222",
  };
  const dbPlayer3: Player = {
    id: "p3-uuid",
    discordId: "player3id",
    displayName: "Player 3",
  };

  const player1: SheetsPlayer = {
    name: "Player 1",
    discordId: "player1id",
    elo: undefined,
    rank: PlayerRank.Bronze,
    previous_season_vesa_division: VesaDivision.Division1,
    platform: Platform.pc,
    overstatLink: "https://overstat.gg/player/111/overview",
  };
  const player2: SheetsPlayer = {
    name: "Player 2",
    discordId: "player2id",
    elo: undefined,
    rank: PlayerRank.Silver,
    previous_season_vesa_division: VesaDivision.Division2,
    platform: Platform.playstation,
    overstatLink: "https://overstat.gg/player/222/overview",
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

  const signupData: SignupData = {
    teamName: "Team Alpha",
    teamNoDays: "Mondays",
    teamCompKnowledge: "2 days a week, 2 years, EEC",
    player1,
    player2,
    player3,
    additionalComments: "Some comments",
  };

  beforeEach(() => {
    mockDb = new DbMock();
    const overstatService = provideMagickalMock(OverstatService);
    jest
      .spyOn(overstatService, "validateLinkUrl")
      .mockImplementation((link) => {
        const match = link.match(/\/player\/([0-9]+)\//);
        if (!match) throw new Error("Not a valid overstat link");
        return match[1];
      });
    repo = new LeagueDbRepository(mockDb, overstatService);

    getActiveLeagueSeasonSpy = jest
      .spyOn(mockDb, "getActiveLeagueSeason")
      .mockResolvedValue(activeSeason);

    insertPlayersSpy = jest
      .spyOn(mockDb, "insertPlayers")
      .mockResolvedValue([dbPlayer1, dbPlayer2, dbPlayer3]);

    insertLeagueSignupSpy = jest
      .spyOn(mockDb, "insertLeagueSignup")
      .mockResolvedValue("team-uuid");

    getLeagueTeamIdByNameSpy = jest
      .spyOn(mockDb, "getLeagueTeamIdByName")
      .mockResolvedValue(null);

    insertLeagueSubRequestSpy = jest
      .spyOn(mockDb, "insertLeagueSubRequest")
      .mockResolvedValue("sub-uuid");

    insertLeagueRosterChangeSpy = jest
      .spyOn(mockDb, "insertLeagueRosterChange")
      .mockResolvedValue("rc-uuid");

    getLeagueTeamRostersSpy = jest
      .spyOn(mockDb, "getLeagueTeamRosters")
      .mockResolvedValue([]);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe("writeSignup", () => {
    it("Should call insertPlayers with all three players and extracted overstat IDs", async () => {
      await repo.writeSignup(signupData);

      expect(insertPlayersSpy).toHaveBeenCalledTimes(1);
      expect(insertPlayersSpy).toHaveBeenCalledWith([
        {
          discordId: "player1id",
          displayName: "Player 1",
          overstatId: "111",
          elo: undefined,
        },
        {
          discordId: "player2id",
          displayName: "Player 2",
          overstatId: "222",
          elo: undefined,
        },
        {
          discordId: "player3id",
          displayName: "Player 3",
          overstatId: undefined,
          elo: undefined,
        },
      ]);
    });

    it("Should call insertLeagueSignup with correct team and player data", async () => {
      await repo.writeSignup(signupData);

      const expectedPlayers: LeagueTeamPlayerInsert[] = [
        {
          playerId: "p1-uuid",
          slot: 1,
          apexRank: "Bronze",
          platform: "pc",
          prevSeasonDivision: "Division1",
          prevSeasonTeamName: null,
          elo: null,
        },
        {
          playerId: "p2-uuid",
          slot: 2,
          apexRank: "Silver",
          platform: "playstation",
          prevSeasonDivision: "Division2",
          prevSeasonTeamName: null,
          elo: null,
        },
        {
          playerId: "p3-uuid",
          slot: 3,
          apexRank: "Gold",
          platform: "xbox",
          prevSeasonDivision: "None",
          prevSeasonTeamName: null,
          elo: null,
        },
      ];

      expect(insertLeagueSignupSpy).toHaveBeenCalledWith(
        "season-uuid",
        {
          teamName: "Team Alpha",
          daysUnableToPlay: "Mondays",
          compKnowledge: "2 days a week, 2 years, EEC",
          additionalComments: "Some comments",
        },
        expectedPlayers,
        undefined,
      );
    });

    const roster = (
      teamName: string,
      ids: string[],
      reviewStatus: LeagueTeamRoster["reviewStatus"] = "pending",
    ): LeagueTeamRoster => ({
      teamId: `${teamName}-uuid`,
      teamName,
      reviewStatus,
      players: ids.map((discordId) => ({ discordId, name: `${discordId}!` })),
    });

    it("Should number the signup after the active teams already in", async () => {
      getLeagueTeamRostersSpy.mockResolvedValue([
        roster("A", ["a1", "a2", "a3"]),
        roster("B", ["b1", "b2", "b3"], null),
        roster("C", ["c1", "c2", "c3"], "rejected"),
      ]);

      const result = await repo.writeSignup(signupData);

      expect(result?.rowNumber).toBe(3);
      // So the website can link straight to the team's application.
      expect(result?.teamId).toBe("team-uuid");
      expect(result?.playersOnOtherTeams).toEqual([]);
    });

    it("Should refuse the same three players as another active team, confirmed or not", async () => {
      getLeagueTeamRostersSpy.mockResolvedValue([
        roster("Hawks", ["player3id", "player1id", "player2id"], "accepted"),
      ]);
      await expect(
        repo.writeSignup({ ...signupData, confirmPlayersOnOtherTeams: true }),
      ).rejects.toThrow(
        "Hawks already has the same three players this season. If that team is yours, it's already signed up.",
      );
      expect(insertLeagueSignupSpy).not.toHaveBeenCalled();
    });

    it("Should save a player who's on another active team only once confirmed", async () => {
      getLeagueTeamRostersSpy.mockResolvedValue([
        roster("Hawks", ["player1id", "x", "y"], "waitlisted"),
      ]);
      const error = await repo.writeSignup(signupData).catch((e) => e);
      expect(error).toBeInstanceOf(PlayersOnOtherTeamsError);
      expect(error.message).toBe("player1id! is already on Hawks this season.");
      expect(insertLeagueSignupSpy).not.toHaveBeenCalled();

      const saved = await repo.writeSignup({
        ...signupData,
        confirmPlayersOnOtherTeams: true,
      });
      expect(insertLeagueSignupSpy).toHaveBeenCalledTimes(1);
      expect(saved?.playersOnOtherTeams).toEqual([
        {
          player: { discordId: "player1id", name: "player1id!" },
          team: {
            teamId: "Hawks-uuid",
            teamName: "Hawks",
            reviewStatus: "waitlisted",
          },
        },
      ]);
    });

    it("Should let a rejected team's players sign up again", async () => {
      getLeagueTeamRostersSpy.mockResolvedValue([
        roster("Hawks", ["player1id", "player2id", "player3id"], "rejected"),
      ]);
      await expect(repo.writeSignup(signupData)).resolves.toMatchObject({
        teamId: "team-uuid",
      });
    });

    it("Should return correct seasonInfo", async () => {
      const result = await repo.writeSignup(signupData);

      expect(result?.seasonInfo).toEqual({
        signupPrioEndDate: "2025-12-25T00:00:00Z",
        startDate: "2026-01-01T00:00:00Z",
      });
    });

    it("Should pass null for additionalComments when empty string", async () => {
      const dataWithNoComments: SignupData = {
        ...signupData,
        additionalComments: "",
      };

      await repo.writeSignup(dataWithNoComments);

      const teamArg = insertLeagueSignupSpy.mock.calls[0][1];
      expect(teamArg.additionalComments).toBeNull();
    });

    describe("with a league application", () => {
      beforeEach(() => {
        getActiveLeagueSeasonSpy.mockResolvedValue({
          ...activeSeason,
          applicationFormId: "form-uuid",
        });
      });

      it("Should store the application against the new team, submitted by that player", async () => {
        await repo.writeSignup({
          ...signupData,
          player2: { ...player2, previous_season_team_name: " Old Team " },
          application: { form: applicationForm(), answers: validAnswers() },
          submittedByDiscordId: "player2id",
        });

        expect(
          insertLeagueSignupSpy.mock.calls[0][2][1].prevSeasonTeamName,
        ).toBe("Old Team");
        // Saved with the team in one request (DB.insertLeagueSignup).
        expect(insertLeagueSignupSpy.mock.calls[0][3]).toEqual({
          formId: "form-uuid",
          formUpdatedAt: applicationForm().updatedAt,
          answers: validAnswers(),
          submittedByPlayerId: "p2-uuid",
        });
      });

      it("Should explain a form edited after the answers were checked", async () => {
        insertLeagueSignupSpy.mockRejectedValueOnce(
          new Error(
            'Foreign key violation. insert or update on table "league_team_applications" violates foreign key constraint "league_team_applications_form_version_fkey"',
          ),
        );
        await expect(
          repo.writeSignup({
            ...signupData,
            application: { form: applicationForm(), answers: validAnswers() },
            submittedByDiscordId: "player1id",
          }),
        ).rejects.toThrow("questions changed while you were filling them in");
      });

      it("Should refuse a signup without one when the season has a form", async () => {
        await expect(repo.writeSignup(signupData)).rejects.toThrow(
          "needs a league application",
        );
        expect(insertLeagueSignupSpy).not.toHaveBeenCalled();
      });

      it("Should refuse an application on another form", async () => {
        await expect(
          repo.writeSignup({
            ...signupData,
            application: {
              form: applicationForm({ id: "old-form" }),
              answers: validAnswers(),
            },
            submittedByDiscordId: "player1id",
          }),
        ).rejects.toThrow("different form");
      });

      it("Should refuse a submitter who isn't one of the three players", async () => {
        await expect(
          repo.writeSignup({
            ...signupData,
            application: { form: applicationForm(), answers: validAnswers() },
            submittedByDiscordId: "someone-else",
          }),
        ).rejects.toThrow("one of the team's three players");
        expect(insertLeagueSignupSpy).not.toHaveBeenCalled();
      });
    });

    it("Should throw if no active season", async () => {
      getActiveLeagueSeasonSpy.mockResolvedValueOnce(null);

      await expect(repo.writeSignup(signupData)).rejects.toThrow(
        "No season found with active signups.",
      );
    });
  });

  describe("writeSubRequest", () => {
    const playerOut = {
      name: "Player Out",
      discordId: "playeroutid",
      overstatLink: "https://overstat.gg/player/999/overview",
    };
    const playerIn = {
      name: "Player In",
      discordId: "playerinid",
      overstatLink: undefined,
    };
    const commandUser: DiscordUserRef = {
      id: "commanderid",
      displayName: "Commander",
    };

    const subRequestData: SubRequestData = {
      season: seasonRecord(),
      teamDivision: "Division4",
      teamName: "Dude Cube",
      weekNumber: "Week1",
      playerOut,
      playerIn,
      playerInDivision: "Division2",
      commandUser,
      additionalComments: "Some comments",
    };

    const dbPlayerOut: Player = {
      id: "out-uuid",
      discordId: "playeroutid",
      displayName: "Player Out",
    };
    const dbPlayerIn: Player = {
      id: "in-uuid",
      discordId: "playerinid",
      displayName: "Player In",
    };
    const dbCommandUser: Player = {
      id: "cmd-uuid",
      discordId: "commanderid",
      displayName: "Commander",
    };

    beforeEach(() => {
      insertPlayersSpy
        .mockReset()
        .mockResolvedValue([dbPlayerOut, dbPlayerIn, dbCommandUser]);
    });

    it("Should call insertPlayers with playerOut, playerIn, and commandUser", async () => {
      await repo.writeSubRequest(subRequestData);

      expect(insertPlayersSpy).toHaveBeenCalledTimes(1);
      expect(insertPlayersSpy).toHaveBeenCalledWith([
        {
          discordId: "playeroutid",
          displayName: "Player Out",
          overstatId: "999",
        },
        {
          discordId: "playerinid",
          displayName: "Player In",
          overstatId: undefined,
        },
        { discordId: "commanderid", displayName: "Commander" },
      ]);
    });

    it("Should call getLeagueTeamIdByName to resolve team_id", async () => {
      await repo.writeSubRequest(subRequestData);

      expect(getLeagueTeamIdByNameSpy).toHaveBeenCalledWith(
        "season-uuid",
        "Dude Cube",
      );
    });

    it("Should call insertLeagueSubRequest with resolved team_id when team exists", async () => {
      getLeagueTeamIdByNameSpy.mockResolvedValueOnce("known-team-uuid");

      await repo.writeSubRequest(subRequestData);

      expect(insertLeagueSubRequestSpy).toHaveBeenCalledWith({
        seasonId: "season-uuid",
        teamId: "known-team-uuid",
        teamName: "Dude Cube",
        division: "Division4",
        weekNumber: "Week1",
        playerOutId: "out-uuid",
        playerInId: "in-uuid",
        playerInDivision: "Division2",
        requestedById: "cmd-uuid",
        additionalComments: "Some comments",
      });
    });

    it("Should call insertLeagueSubRequest with team_id null when team is not found", async () => {
      getLeagueTeamIdByNameSpy.mockResolvedValueOnce(null);

      await repo.writeSubRequest(subRequestData);

      const insertArg = insertLeagueSubRequestSpy.mock.calls[0][0];
      expect(insertArg.teamId).toBeNull();
      expect(insertArg.teamName).toBe("Dude Cube");
    });

    it("Should return rowNumber null and null url/tabName", async () => {
      const result = await repo.writeSubRequest(subRequestData);

      expect(result).toEqual({ rowNumber: null, url: null, tabName: null });
    });
  });

  describe("writeRosterChange", () => {
    const playerOut = {
      name: "Player Out",
      discordId: "playeroutid",
      overstatLink: "https://overstat.gg/player/999/overview",
    };
    const playerIn = {
      name: "Player In",
      discordId: "playerinid",
      overstatLink: undefined,
    };
    const commandUser: DiscordUserRef = {
      id: "commanderid",
      displayName: "Commander",
    };

    const rosterChangeData: RosterChangeData = {
      season: seasonRecord(),
      teamDivision: "Division4",
      teamName: "Dude Cube",
      playerOut,
      playerIn,
      commandUser,
      additionalComments: "Some comments",
    };

    const dbPlayerOut: Player = {
      id: "out-uuid",
      discordId: "playeroutid",
      displayName: "Player Out",
    };
    const dbPlayerIn: Player = {
      id: "in-uuid",
      discordId: "playerinid",
      displayName: "Player In",
    };
    const dbCommandUser: Player = {
      id: "cmd-uuid",
      discordId: "commanderid",
      displayName: "Commander",
    };

    beforeEach(() => {
      insertPlayersSpy
        .mockReset()
        .mockResolvedValue([dbPlayerOut, dbPlayerIn, dbCommandUser]);
    });

    it("Should call insertLeagueRosterChange with correct fields", async () => {
      getLeagueTeamIdByNameSpy.mockResolvedValueOnce("known-team-uuid");

      await repo.writeRosterChange(rosterChangeData);

      expect(insertLeagueRosterChangeSpy).toHaveBeenCalledWith({
        seasonId: "season-uuid",
        teamId: "known-team-uuid",
        teamName: "Dude Cube",
        division: "Division4",
        playerOutId: "out-uuid",
        playerInId: "in-uuid",
        requestedById: "cmd-uuid",
        additionalComments: "Some comments",
      });
    });

    it("Should call insertLeagueRosterChange with team_id null when team is not found", async () => {
      getLeagueTeamIdByNameSpy.mockResolvedValueOnce(null);

      await repo.writeRosterChange(rosterChangeData);

      const insertArg = insertLeagueRosterChangeSpy.mock.calls[0][0];
      expect(insertArg.teamId).toBeNull();
    });

    it("Should return rowNumber null and null url/tabName", async () => {
      const result = await repo.writeRosterChange(rosterChangeData);

      expect(result).toEqual({ rowNumber: null, url: null, tabName: null });
    });
  });

  describe("getRosterDiscordIds", () => {
    it("Should list every active team a player is on, leaving out rejected ones", async () => {
      const team = (
        teamId: string,
        reviewStatus: LeagueTeamRoster["reviewStatus"],
        ids: string[],
      ): LeagueTeamRoster => ({
        teamId,
        teamName: "Same Name",
        reviewStatus,
        players: ids.map((discordId) => ({ discordId, name: null })),
      });
      getLeagueTeamRostersSpy.mockResolvedValueOnce([
        team("t1", "accepted", ["a", "b"]),
        team("t2", null, ["b"]),
        team("t3", "rejected", ["a", "c"]),
      ]);

      const result = await repo.getRosterDiscordIds();

      expect(getLeagueTeamRostersSpy).toHaveBeenCalledWith("season-uuid");
      expect([...result]).toEqual([
        ["a", [{ id: "t1", name: "Same Name" }]],
        [
          "b",
          [
            { id: "t1", name: "Same Name" },
            { id: "t2", name: "Same Name" },
          ],
        ],
      ]);
    });

    it("Should return empty map when no active season", async () => {
      getActiveLeagueSeasonSpy.mockResolvedValueOnce(null);

      const result = await repo.getRosterDiscordIds();

      expect(result.size).toBe(0);
      expect(getLeagueTeamRostersSpy).not.toHaveBeenCalled();
    });
  });

  describe("signup edit requests", () => {
    it("stores a proposal's rank, platform and division by name, and reads them back", async () => {
      jest
        .spyOn(mockDb, "insertPlayerIfNotExists")
        .mockResolvedValue(dbPlayer1);
      const insertSpy = jest
        .spyOn(mockDb, "insertLeagueSignupEditRequest")
        .mockResolvedValue("req-1");
      const proposed = {
        teamName: "Team Alpha",
        teamNoDays: "Mondays",
        teamCompKnowledge: "Lots",
        players: [player1, player2, player3] as [
          SheetsPlayer,
          SheetsPlayer,
          SheetsPlayer,
        ],
        additionalComments: "",
        answers: validAnswers(),
      };
      await repo.createSignupEditRequest({
        teamId: "team-uuid",
        requestedBy: { id: "player1id", displayName: "Player 1" },
        previous: signupSnapshot(proposed),
        proposed,
        baseUpdatedAt: "loaded",
      });
      const stored = insertSpy.mock.calls[0][0].proposed as {
        players: Record<string, unknown>[];
      };
      expect(
        stored.players.map((p) => [
          p.rank,
          p.platform,
          p.previous_season_vesa_division,
        ]),
      ).toEqual([
        ["Bronze", "pc", "Division1"],
        ["Silver", "playstation", "Division2"],
        ["Gold", "xbox", "None"],
      ]);

      jest.spyOn(mockDb, "getLeagueSignupEditRequests").mockResolvedValue([
        {
          id: "req-1",
          teamId: "team-uuid",
          teamName: "Team Alpha",
          seasonId: "season-uuid",
          requestedByPlayerId: "p1-uuid",
          requestedByDiscordId: "player1id",
          requestedByName: "Player 1",
          requestedAt: "2026-01-01T00:00:00Z",
          previous: {},
          proposed: JSON.parse(JSON.stringify(stored)),
          baseUpdatedAt: "loaded",
          status: "pending",
          decidedByPlayerId: null,
          decidedByName: null,
          decidedAt: null,
          decisionNote: null,
        },
      ]);
      const request = await repo.getSignupEditRequest("req-1");
      expect(request?.proposed).toEqual(proposed);
    });
  });
});
