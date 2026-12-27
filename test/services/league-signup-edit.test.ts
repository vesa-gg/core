import {
  LeagueTeamRoster,
  PlayersOnOtherTeamsError,
} from "../../src/models/league-teams";
import {
  applicationForm,
  validAnswers,
} from "../mocks/league-application-form.mock";
import { LeagueService, SheetsPlayer } from "../../src/services/league";
import {
  LeagueApplicationAccessError,
  LeagueApplicationStateError,
} from "../../src/services/league-application";
import { LeagueApplicationValidationError } from "../../src/models/league-application";
import {
  LeagueDataRepository,
  SignupEditRequest,
  SignupEditRequestStore,
  StoredTeamSignup,
} from "../../src/repositories/league-data.repository";
import {
  PlayerRank,
  Platform,
  VesaDivision,
} from "../../src/models/league-models";
import { Actor, DiscordUserRef } from "../../src/types/discord-ref";
import { signupSnapshot } from "../../src/models/league-signup-history";
import { AuthService } from "../../src/services/auth";
import { OverstatService } from "../../src/services/overstat";
import { provideMagickalMock } from "../mocks/magickal-mock";

const player = (n: number): SheetsPlayer => ({
  name: `Player ${n}`,
  discordId: `player${n}id`,
  elo: undefined,
  rank: PlayerRank.Gold,
  previous_season_vesa_division: VesaDivision.None,
  platform: Platform.pc,
});

const editor: DiscordUserRef = { id: "player1id", displayName: "Player 1" };
const NOW = new Date("2026-12-14T00:00:00Z");
/** After the priority deadline, before the season starts. */
const AFTER_PRIO = new Date("2027-01-05T00:00:00Z");
/** After the season starts. */
const STARTED = new Date("2027-01-20T00:00:00Z");
const admin: Actor = { id: "admin1", displayName: "Admin", roleIds: ["r"] };
const LOADED = "2026-12-13T10:00:00.123456+00:00";

const stored = (
  overrides: Partial<StoredTeamSignup> = {},
): StoredTeamSignup => ({
  teamId: "team-uuid",
  seasonId: "season-uuid",
  teamName: "Night Owls",
  teamNoDays: "Sundays",
  teamCompKnowledge: "Lots",
  additionalComments: "",
  status: "pending",
  signupEndDate: "2027-01-10T00:00:00Z",
  signupPrioEndDate: "2027-01-03T00:00:00Z",
  startDate: "2027-01-17T00:00:00Z",
  players: [player(1), player(2), player(3)],
  application: {
    form: applicationForm(),
    answers: validAnswers(),
    updatedAt: LOADED,
    reviewStatus: "pending",
  },
  ...overrides,
});

describe("LeagueService signup edits", () => {
  let repository: jest.Mocked<LeagueDataRepository>;
  let overstat: jest.Mocked<OverstatService>;
  let requests: jest.Mocked<SignupEditRequestStore>;
  let auth: { can: jest.Mock };
  let service: LeagueService;

  const edit = (overrides: Record<string, unknown> = {}) => ({
    teamName: "Night Owls",
    teamNoDays: "Sundays and Mondays",
    teamCompKnowledge: "Lots",
    players: [player(1), player(2), player(3)] as [
      SheetsPlayer,
      SheetsPlayer,
      SheetsPlayer,
    ],
    additionalComments: "",
    ...overrides,
  });

  beforeEach(() => {
    repository = {
      writeSignup: jest.fn(),
      findRequestSeason: jest.fn(),
      writeSubRequest: jest.fn(),
      writeRosterChange: jest.fn(),
      getRosterDiscordIds: jest.fn(),
      getTeamSignup: jest.fn().mockResolvedValue(stored()),
      updateSignup: jest.fn().mockResolvedValue({ updatedAt: "new-stamp" }),
    };
    overstat = provideMagickalMock(OverstatService);
    overstat.resolvePlayerOverstatLinks.mockImplementation(async (p) => p);
    requests = {
      listTeamRosters: jest.fn().mockResolvedValue([]),
      createSignupEditRequest: jest.fn().mockResolvedValue("req-1"),
      getSignupEditRequest: jest.fn(),
      listTeamSignupEditRequests: jest.fn().mockResolvedValue([]),
      getPendingSignupEditRequest: jest.fn().mockResolvedValue(null),
      listSignupHistory: jest.fn().mockResolvedValue([]),
      listSignupEditRequests: jest.fn().mockResolvedValue([]),
      setSignupEditRequestStatus: jest.fn().mockResolvedValue(true),
    };
    auth = { can: jest.fn().mockResolvedValue(true) };
    service = new LeagueService(repository, overstat, {
      editRequests: requests,
      authService: auth as unknown as AuthService,
    });
  });

  describe("getTeamSignup", () => {
    it("returns the team for one of its players, editable before the priority deadline", async () => {
      const view = await service.getTeamSignup(editor, "team-uuid", NOW);
      expect(view.teamName).toBe("Night Owls");
      expect(view.editable).toBe(true);
      expect(view.editMode).toBe("edit");
    });

    it("is editable before the deadline even once reviewed", async () => {
      repository.getTeamSignup.mockResolvedValueOnce(
        stored({
          application: { ...stored().application!, reviewStatus: "accepted" },
        }),
      );
      const view = await service.getTeamSignup(editor, "team-uuid", NOW);
      expect(view.editMode).toBe("edit");
    });

    it("switches to requests after the priority deadline, with the team's open and past requests", async () => {
      const pending = { id: "req-2", status: "pending" } as SignupEditRequest;
      const denied = { id: "req-1", status: "denied" } as SignupEditRequest;
      const replaced = { id: "req-0", status: "replaced" } as SignupEditRequest;
      requests.listTeamSignupEditRequests.mockResolvedValueOnce([
        pending,
        denied,
        replaced,
      ]);
      const view = await service.getTeamSignup(editor, "team-uuid", AFTER_PRIO);
      expect(view.editable).toBe(false);
      expect(view.editMode).toBe("request");
      expect(view.pendingEditRequest).toBe(pending);
      expect(view.pastEditRequests).toEqual([denied]);
    });

    it("warns when an edit would send a reviewed application back to pending", async () => {
      const accepted = stored({
        application: { ...stored().application!, reviewStatus: "accepted" },
      });
      repository.getTeamSignup.mockResolvedValue(accepted);
      expect(
        (await service.getTeamSignup(editor, "team-uuid", NOW))
          .editResetsReview,
      ).toBe(true);
      expect(
        (await service.getTeamSignup(editor, "team-uuid", AFTER_PRIO))
          .editResetsReview,
      ).toBe(false);
      repository.getTeamSignup.mockResolvedValue(stored());
      expect(
        (await service.getTeamSignup(editor, "team-uuid", NOW))
          .editResetsReview,
      ).toBe(false);
    });

    it("stays open for requests after the season starts while one is pending", async () => {
      requests.listTeamSignupEditRequests.mockResolvedValueOnce([
        { id: "req-1", status: "pending" } as SignupEditRequest,
      ]);
      const view = await service.getTeamSignup(editor, "team-uuid", STARTED);
      expect(view.editMode).toBe("request");
    });

    it("is closed once the season starts, saying why", async () => {
      const view = await service.getTeamSignup(editor, "team-uuid", STARTED);
      expect(view.editMode).toBe("closed");
      expect(view.closedReason).toMatch(/season has started/);
    });

    it("refuses anyone not on the team, and unknown teams, the same way", async () => {
      const outsider = { id: "someone", displayName: "Someone" };
      await expect(
        service.getTeamSignup(outsider, "team-uuid", NOW),
      ).rejects.toThrow(LeagueApplicationAccessError);
      repository.getTeamSignup.mockResolvedValueOnce(null);
      await expect(service.getTeamSignup(editor, "nope", NOW)).rejects.toThrow(
        LeagueApplicationAccessError,
      );
    });
  });

  describe("editSignup", () => {
    it("saves every field, keeping the saved answers when none are sent", async () => {
      const result = await service.editSignup(
        "team-uuid",
        edit(),
        editor,
        LOADED,
        NOW,
      );
      expect(result).toEqual({
        status: "saved",
        updatedAt: "new-stamp",
        playersOnOtherTeams: [],
        players: edit().players,
      });
      expect(repository.updateSignup).toHaveBeenCalledWith(
        expect.objectContaining({
          previous: stored(),
          teamNoDays: "Sundays and Mondays",
          player1: player(1),
          answers: validAnswers(),
          loadedUpdatedAt: LOADED,
          resetReview: false,
          history: {
            source: "team_edit",
            changedBy: editor,
            before: signupSnapshot({ ...stored(), answers: validAnswers() }),
            after: expect.objectContaining({
              teamNoDays: "Sundays and Mondays",
            }),
            changedFields: ["teamNoDays"],
            reviewStatusBefore: "pending",
            reviewStatusAfter: "pending",
          },
        }),
      );
      expect(requests.createSignupEditRequest).not.toHaveBeenCalled();
    });

    it("refuses a save that changes nothing", async () => {
      await expect(
        service.editSignup(
          "team-uuid",
          edit({ teamNoDays: "Sundays" }),
          editor,
          LOADED,
          NOW,
        ),
      ).rejects.toThrow(/Nothing changed/);
      expect(repository.updateSignup).not.toHaveBeenCalled();
    });

    it("lets an editor take themselves off the team", async () => {
      await service.editSignup(
        "team-uuid",
        edit({ players: [player(4), player(2), player(3)] }),
        editor,
        LOADED,
        NOW,
      );
      expect(repository.updateSignup).toHaveBeenCalledWith(
        expect.objectContaining({ player1: player(4) }),
      );
    });

    it("saves an edit to a reviewed signup before the deadline, sending it back to pending", async () => {
      repository.getTeamSignup.mockResolvedValueOnce(
        stored({
          application: { ...stored().application!, reviewStatus: "accepted" },
        }),
      );
      await service.editSignup("team-uuid", edit(), editor, LOADED, NOW);
      expect(repository.updateSignup).toHaveBeenCalledWith(
        expect.objectContaining({
          resetReview: true,
          history: expect.objectContaining({
            reviewStatusBefore: "accepted",
            reviewStatusAfter: "pending",
          }),
        }),
      );
    });

    it("can swap a player", async () => {
      await service.editSignup(
        "team-uuid",
        edit({ players: [player(1), player(2), player(4)] }),
        editor,
        LOADED,
        NOW,
      );
      expect(repository.updateSignup).toHaveBeenCalledWith(
        expect.objectContaining({ player3: player(4) }),
      );
    });

    it("checks new answers against the team's form", async () => {
      await expect(
        service.editSignup(
          "team-uuid",
          edit({ answers: {} }),
          editor,
          LOADED,
          NOW,
        ),
      ).rejects.toThrow(LeagueApplicationValidationError);
      expect(repository.updateSignup).not.toHaveBeenCalled();
    });

    it("resolves overstat links like a signup", async () => {
      await service.editSignup("team-uuid", edit(), editor, LOADED, NOW);
      expect(overstat.resolvePlayerOverstatLinks).toHaveBeenCalledWith(
        edit().players,
      );
    });

    it.each([
      [
        "a player not on the team",
        { id: "someone", displayName: "x" },
        edit(),
        LeagueApplicationAccessError,
      ],
      [
        "the same player twice",
        editor,
        edit({ players: [player(1), player(2), player(2)] }),
        Error,
      ],
    ])("refuses %s", async (_name, who, body, errorType) => {
      await expect(
        service.editSignup("team-uuid", body, who, LOADED, NOW),
      ).rejects.toThrow(errorType);
      expect(repository.updateSignup).not.toHaveBeenCalled();
    });

    it.each([
      ["the team dropped", stored({ status: "dropped" })],
      ["the team has no application", stored({ application: null })],
      [
        "the season has started",
        stored({
          signupPrioEndDate: "2026-11-01T00:00:00Z",
          startDate: "2026-12-01T00:00:00Z",
        }),
      ],
    ])("refuses when %s", async (_name, team) => {
      repository.getTeamSignup.mockResolvedValueOnce(team);
      await expect(
        service.editSignup("team-uuid", edit(), editor, LOADED, NOW),
      ).rejects.toThrow(LeagueApplicationStateError);
      expect(repository.updateSignup).not.toHaveBeenCalled();
    });

    it("refuses an edit from an older copy", async () => {
      await expect(
        service.editSignup("team-uuid", edit(), editor, "older", NOW),
      ).rejects.toThrow(LeagueApplicationStateError);
      expect(repository.updateSignup).not.toHaveBeenCalled();
    });

    it("refuses when someone saved between the read and the write", async () => {
      repository.updateSignup.mockResolvedValueOnce({ updatedAt: null });
      await expect(
        service.editSignup("team-uuid", edit(), editor, LOADED, NOW),
      ).rejects.toThrow(LeagueApplicationStateError);
    });
  });
  describe("after the priority deadline", () => {
    it("stores the edit as a request instead of saving it, checked the same way", async () => {
      const result = await service.editSignup(
        "team-uuid",
        edit({ players: [player(1), player(2), player(4)] }),
        editor,
        LOADED,
        AFTER_PRIO,
      );
      expect(result).toEqual({
        status: "requested",
        requestId: "req-1",
        playersOnOtherTeams: [],
        players: [player(1), player(2), player(4)],
      });
      expect(repository.updateSignup).not.toHaveBeenCalled();
      expect(requests.createSignupEditRequest).toHaveBeenCalledWith({
        teamId: "team-uuid",
        requestedBy: editor,
        baseUpdatedAt: LOADED,
        previous: signupSnapshot({ ...stored(), answers: validAnswers() }),
        proposed: expect.objectContaining({
          teamNoDays: "Sundays and Mondays",
          players: [player(1), player(2), player(4)],
          answers: validAnswers(),
        }),
      });
      expect(overstat.resolvePlayerOverstatLinks).toHaveBeenCalled();
    });

    it("refuses a request that breaks a signup rule", async () => {
      await expect(
        service.editSignup(
          "team-uuid",
          edit({ answers: {} }),
          editor,
          LOADED,
          AFTER_PRIO,
        ),
      ).rejects.toThrow(LeagueApplicationValidationError);
      expect(requests.createSignupEditRequest).not.toHaveBeenCalled();
    });

    it("after the season starts, only replaces a pending request", async () => {
      await expect(
        service.editSignup("team-uuid", edit(), editor, LOADED, STARTED),
      ).rejects.toThrow(/season has started/);
      requests.getPendingSignupEditRequest.mockResolvedValueOnce({
        id: "req-1",
        status: "pending",
      } as SignupEditRequest);
      await expect(
        service.editSignup("team-uuid", edit(), editor, LOADED, STARTED),
      ).resolves.toMatchObject({ status: "requested" });
    });

    it("needs a request store", async () => {
      const bare = new LeagueService(repository, overstat);
      await expect(
        bare.editSignup("team-uuid", edit(), editor, LOADED, AFTER_PRIO),
      ).rejects.toThrow(/editRequests/);
    });
  });

  describe("players on two teams", () => {
    const hawks = (...n: number[]): LeagueTeamRoster => ({
      teamId: "hawks",
      teamName: "Hawks",
      reviewStatus: "accepted",
      players: n.map((i) => ({
        discordId: player(i).discordId,
        name: player(i).name,
      })),
    });
    const withFour = { players: [player(1), player(2), player(4)] };
    const flag = [
      {
        player: { discordId: "player4id", name: "Player 4" },
        teamName: "Hawks",
      },
    ];

    it.each([
      ["edit", NOW],
      ["request", AFTER_PRIO],
    ])(
      "warns the team before an %s, and goes ahead once confirmed",
      async (_, now) => {
        requests.listTeamRosters.mockResolvedValue([hawks(4, 5, 6)]);
        await expect(
          service.editSignup("team-uuid", edit(withFour), editor, LOADED, now),
        ).rejects.toThrow(PlayersOnOtherTeamsError);
        expect(repository.updateSignup).not.toHaveBeenCalled();
        expect(requests.createSignupEditRequest).not.toHaveBeenCalled();

        await expect(
          service.editSignup(
            "team-uuid",
            edit({ ...withFour, confirmPlayersOnOtherTeams: true }),
            editor,
            LOADED,
            now,
          ),
          // The other team's review status isn't theirs to see.
        ).resolves.toMatchObject({ playersOnOtherTeams: flag });
      },
    );

    it("refuses a change that copies another active team, even confirmed", async () => {
      requests.listTeamRosters.mockResolvedValue([hawks(4, 2, 1)]);
      for (const now of [NOW, AFTER_PRIO]) {
        await expect(
          service.editSignup(
            "team-uuid",
            edit({ ...withFour, confirmPlayersOnOtherTeams: true }),
            editor,
            LOADED,
            now,
          ),
        ).rejects.toThrow("Hawks already has the same three players");
      }
      expect(requests.createSignupEditRequest).not.toHaveBeenCalled();
      expect(repository.updateSignup).not.toHaveBeenCalled();
    });

    it("shows the team which of its players are on another team", async () => {
      requests.listTeamRosters.mockResolvedValue([hawks(3, 5, 6)]);
      const view = await service.getTeamSignup(editor, "team-uuid", NOW);
      expect(view.playersOnOtherTeams).toEqual([
        {
          player: { discordId: "player3id", name: "Player 3" },
          teamName: "Hawks",
        },
      ]);
    });
  });

  describe("deciding requests", () => {
    const request = (
      overrides: Partial<SignupEditRequest> = {},
    ): SignupEditRequest => ({
      id: "req-1",
      teamId: "team-uuid",
      teamName: "Night Owls",
      seasonId: "season-uuid",
      requestedBy: { discordId: "player1id", name: "Player 1" },
      requestedAt: "2027-01-04T00:00:00Z",
      previous: signupSnapshot({ ...stored(), answers: validAnswers() }),
      proposed: {
        teamName: "Night Owls",
        teamNoDays: "Fridays",
        teamCompKnowledge: "Lots",
        players: [player(1), player(2), player(4)],
        additionalComments: "",
        answers: validAnswers(),
      },
      baseUpdatedAt: LOADED,
      status: "pending",
      decidedBy: null,
      decidedAt: null,
      decisionNote: null,
      ...overrides,
    });

    beforeEach(() => {
      requests.getSignupEditRequest.mockResolvedValue(request());
    });

    it("approving applies the change and approves the request together, without touching the review", async () => {
      await expect(
        service.approveSignupEditRequest(admin, "req-1", "ok"),
      ).resolves.toEqual({
        requestId: "req-1",
        updatedAt: "new-stamp",
        changedFields: ["teamNoDays", "player3"],
      });
      expect(auth.can).toHaveBeenCalledWith(admin, "manage_signups_league");
      expect(requests.setSignupEditRequestStatus).not.toHaveBeenCalled();
      expect(repository.updateSignup).toHaveBeenCalledWith(
        expect.objectContaining({
          approveRequest: { requestId: "req-1", note: "ok" },
          previous: stored(),
          teamNoDays: "Fridays",
          player3: player(4),
          loadedUpdatedAt: LOADED,
        }),
      );
      const data = repository.updateSignup.mock.calls[0][0];
      expect(data.resetReview).toBeUndefined();
      expect(data.history).toMatchObject({
        source: "approved_request",
        changedBy: { id: "player1id", displayName: "Player 1" },
        requestId: "req-1",
        approvedBy: admin,
        changedFields: ["teamNoDays", "player3"],
        reviewStatusBefore: "pending",
        reviewStatusAfter: "pending",
      });
    });

    it("can still decide a request after the season starts", async () => {
      await expect(
        service.approveSignupEditRequest(admin, "req-1"),
      ).resolves.toMatchObject({ requestId: "req-1", updatedAt: "new-stamp" });
    });

    it("refuses anyone without manage_signups_league", async () => {
      auth.can.mockResolvedValue(false);
      await expect(
        service.approveSignupEditRequest(admin, "req-1"),
      ).rejects.toThrow(LeagueApplicationAccessError);
      await expect(
        service.denySignupEditRequest(admin, "req-1"),
      ).rejects.toThrow(LeagueApplicationAccessError);
      await expect(
        service.listSignupEditRequests(admin, "season-uuid"),
      ).rejects.toThrow(LeagueApplicationAccessError);
      expect(repository.updateSignup).not.toHaveBeenCalled();
    });

    it("won't apply a request over a change made since", async () => {
      requests.getSignupEditRequest.mockResolvedValue(
        request({ baseUpdatedAt: "older" }),
      );
      await expect(
        service.approveSignupEditRequest(admin, "req-1"),
      ).rejects.toThrow(/changed after this request/);
      expect(requests.setSignupEditRequestStatus).not.toHaveBeenCalled();
      expect(repository.updateSignup).not.toHaveBeenCalled();
    });

    it("flags a pending request's players who are on another active team", async () => {
      requests.listSignupEditRequests.mockResolvedValue([
        request(),
        request({ id: "req-0", status: "denied" }),
      ]);
      const teamOf = (
        teamId: string,
        reviewStatus: LeagueTeamRoster["reviewStatus"],
      ): LeagueTeamRoster => ({
        teamId,
        teamName: teamId,
        reviewStatus,
        players: [{ discordId: "player4id", name: "Player 4" }],
      });
      requests.listTeamRosters.mockResolvedValue([
        teamOf("hawks", "waitlisted"),
        teamOf("jays", "rejected"),
        teamOf("team-uuid", "pending"),
      ]);
      const listed = await service.listSignupEditRequests(
        admin,
        "season-uuid",
        "all",
      );
      expect(listed.map((r) => r.playersOnOtherTeams)).toEqual([
        [
          {
            player: { discordId: "player4id", name: "Player 4" },
            team: {
              teamId: "hawks",
              teamName: "hawks",
              reviewStatus: "waitlisted",
            },
          },
        ],
        [],
      ]);
    });

    it("leaves the request pending when applying it fails, with the error", async () => {
      repository.updateSignup.mockRejectedValueOnce(
        new Error("Ace is already on Hawks this season."),
      );
      await expect(
        service.approveSignupEditRequest(admin, "req-1"),
      ).rejects.toThrow("Ace is already on Hawks");
      expect(requests.setSignupEditRequestStatus).not.toHaveBeenCalled();
    });

    it("says why when the request or signup changed between the check and the save", async () => {
      repository.updateSignup.mockResolvedValue({ updatedAt: null });
      requests.getSignupEditRequest
        .mockResolvedValueOnce(request())
        .mockResolvedValueOnce(request({ status: "withdrawn" }));
      await expect(
        service.approveSignupEditRequest(admin, "req-1"),
      ).rejects.toThrow(/already been decided/);
      requests.getSignupEditRequest.mockResolvedValue(request());
      await expect(
        service.approveSignupEditRequest(admin, "req-1"),
      ).rejects.toThrow(LeagueApplicationStateError);
    });

    it("refuses a request that was already decided", async () => {
      requests.getSignupEditRequest.mockResolvedValue(
        request({ status: "denied" }),
      );
      await expect(
        service.approveSignupEditRequest(admin, "req-1"),
      ).rejects.toThrow(LeagueApplicationStateError);
      requests.getSignupEditRequest.mockResolvedValue(request());
      requests.setSignupEditRequestStatus.mockResolvedValueOnce(false);
      await expect(
        service.denySignupEditRequest(admin, "req-1"),
      ).rejects.toThrow(/already been decided/);
    });

    it("denying records who and why, and changes nothing else", async () => {
      await expect(
        service.denySignupEditRequest(admin, "req-1", "Too late"),
      ).resolves.toEqual({ requestId: "req-1", status: "denied" });
      expect(requests.setSignupEditRequestStatus).toHaveBeenCalledWith(
        "req-1",
        "pending",
        "denied",
        { decidedBy: admin, note: "Too late" },
      );
      expect(repository.updateSignup).not.toHaveBeenCalled();
    });

    it("lists requests with the signup as it is now, flagging stale ones", async () => {
      requests.listSignupEditRequests.mockResolvedValue([
        request(),
        request({ id: "req-2", baseUpdatedAt: "older" }),
      ]);
      const listed = await service.listSignupEditRequests(admin, "season-uuid");
      expect(requests.listSignupEditRequests).toHaveBeenCalledWith(
        "season-uuid",
        "pending",
      );
      expect(listed.map((r) => [r.id, r.stale])).toEqual([
        ["req-1", false],
        ["req-2", true],
      ]);
      expect(listed[0].current).toEqual(stored());
    });

    it('lists requests of every status with "all"', async () => {
      await service.listSignupEditRequests(admin, "season-uuid", "all");
      expect(requests.listSignupEditRequests).toHaveBeenCalledWith(
        "season-uuid",
        undefined,
      );
    });

    it("lets one of the team's players withdraw its open request", async () => {
      requests.getPendingSignupEditRequest.mockResolvedValueOnce(request());
      await expect(
        service.withdrawSignupEditRequest(editor, "team-uuid"),
      ).resolves.toEqual({ requestId: "req-1", status: "withdrawn" });
      expect(requests.setSignupEditRequestStatus).toHaveBeenCalledWith(
        "req-1",
        "pending",
        "withdrawn",
        { decidedBy: editor, note: null },
      );
      await expect(
        service.withdrawSignupEditRequest(
          { id: "someone", displayName: "x" },
          "team-uuid",
        ),
      ).rejects.toThrow(LeagueApplicationAccessError);
    });
  });
});
