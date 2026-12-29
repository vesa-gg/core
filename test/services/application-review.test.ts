import {
  LeagueApplicationAccessError,
  LeagueApplicationService,
  LeagueApplicationStateError,
} from "../../src/services/league-application";
import { AuthService, PermissionSubject } from "../../src/services/auth";
import {
  LeagueApplicationRepository,
  StoredLeagueApplication,
} from "../../src/repositories/league-application.repository";
import {
  LeagueApplicationReview,
  LeagueApplicationValidationError,
  ReviewBoardRow,
} from "../../src/models/league-application";
import {
  LeagueTeamRoster,
  PlayersOnOtherTeamsError,
} from "../../src/models/league-teams";
import {
  SignupHistoryEntry,
  signupSnapshot,
} from "../../src/models/league-signup-history";
import {
  PlayerRank,
  Platform,
  VesaDivision,
} from "../../src/models/league-models";
import { SignupEditProposal } from "../../src/repositories/league-data.repository";
import { Player } from "../../src/models/Player";
import { DbMock } from "../mocks/db.mock";
import { validAnswers } from "../mocks/league-application-form.mock";

const reviewer = { id: "alex", displayName: "Alex", roleIds: ["r"] };
const loaded = {
  updatedAt: "2026-12-05T00:00:00Z",
  reviewedAt: "2026-12-05T00:00:00Z",
  revisitAfterPlacements: false,
};

const stored = (
  overrides: Partial<StoredLeagueApplication> = {},
): StoredLeagueApplication => ({
  teamId: "owls",
  formId: "form-uuid",
  answers: validAnswers(),
  submittedAt: "2026-12-01T00:00:00Z",
  updatedAt: loaded.updatedAt,
  reviewStatus: "pending",
  submittedByPlayerId: "p1",
  vesaAffinityScore: 7,
  reviewNotes: "Strong team",
  revisitAfterPlacements: false,
  reviewedByPlayerId: "p9",
  reviewedAt: loaded.reviewedAt,
  seasonId: "season-uuid",
  signupEndDate: "2026-12-20T00:00:00Z",
  signupPrioEndDate: "2026-12-15T00:00:00Z",
  teamName: "Night Owls",
  teamStatus: "pending",
  playerDiscordIds: ["d1", "d2", "d3"],
  teamNoDays: "",
  teamCompKnowledge: "Two years of scrims",
  additionalComments: "",
  players: [],
  returningPlayers: 0,
  averagePreviousDivision: null,
  formUpdatedAt: "2026-11-30T00:00:00Z",
  revisitChangedByPlayerId: null,
  ...overrides,
});

const review = (
  overrides: Partial<LeagueApplicationReview> = {},
): LeagueApplicationReview => ({
  reviewStatus: "accepted",
  vesaAffinityScore: 7,
  reviewNotes: "Strong team",
  revisitAfterPlacements: false,
  ...overrides,
});

const hawks = (...ids: string[]): LeagueTeamRoster => ({
  teamId: "hawks",
  teamName: "Hawks",
  reviewStatus: "accepted",
  players: ids.map((discordId) => ({ discordId, name: discordId })),
});

describe("Application review", () => {
  let repo: LeagueApplicationRepository;
  let service: LeagueApplicationService;
  let can: jest.SpyInstance;
  let setReview: jest.SpyInstance;
  let application: jest.SpyInstance;
  let history: jest.SpyInstance;

  beforeEach(() => {
    const db = new DbMock();
    const auth = new AuthService(db);
    repo = new LeagueApplicationRepository(db);
    service = new LeagueApplicationService(db, auth, repo);
    can = jest
      .spyOn(auth, "can")
      .mockImplementation(
        async (_subject, permission) =>
          permission === "league_application_reviewer",
      );
    application = jest
      .spyOn(repo, "getApplication")
      .mockResolvedValue(stored());
    history = jest.spyOn(repo, "listSignupHistory").mockResolvedValue([]);
    jest.spyOn(repo, "listTeamRosters").mockResolvedValue([]);
    setReview = jest.spyOn(repo, "setReview").mockResolvedValue({
      reviewedAt: "2026-12-10T00:00:00Z",
      updatedAt: "2026-12-10T00:00:00Z",
    });
    jest
      .spyOn(db, "insertPlayerIfNotExists")
      .mockResolvedValue({ id: "alex-player" } as Player);
  });

  afterEach(() => jest.restoreAllMocks());

  const save = (
    changes: Partial<LeagueApplicationReview> = {},
    options?: { confirmPlayersOnOtherTeams?: boolean },
    from = loaded,
  ) =>
    service.reviewApplication(reviewer, "owls", review(changes), from, options);

  describe("saving a review", () => {
    it.each([1, 1.5, 10, null])("takes a score of %s", async (score) => {
      await save({ vesaAffinityScore: score });
      expect(setReview.mock.calls[0][1].vesaAffinityScore).toBe(score);
    });

    it.each([0, 0.5, 10.5, 7.25, NaN, Infinity, "7" as never])(
      "refuses a score of %s",
      async (score) => {
        await expect(save({ vesaAffinityScore: score })).rejects.toThrow(
          LeagueApplicationValidationError,
        );
        expect(setReview).not.toHaveBeenCalled();
      },
    );

    it("refuses a review when another reviewer changed the placements flag", async () => {
      application.mockResolvedValue(stored({ revisitAfterPlacements: true }));
      await expect(save()).rejects.toThrow("changed since you opened it");
      expect(setReview).not.toHaveBeenCalled();
    });

    it("says who last changed the placements flag", async () => {
      application.mockResolvedValue(stored({ revisitChangedByPlayerId: "p9" }));
      expect(await save()).toMatchObject({ revisitChangedByPlayerId: "p9" });
      expect(
        await save({ reviewStatus: "pending", revisitAfterPlacements: true }),
      ).toMatchObject({ revisitChangedByPlayerId: "alex-player" });
    });

    it("refuses one that changes nothing", async () => {
      for (const reviewNotes of ["Strong team", " Strong team\n"]) {
        await expect(
          save({ reviewStatus: "pending", reviewNotes }),
        ).rejects.toThrow("Nothing changed");
      }
      expect(setReview).not.toHaveBeenCalled();
    });

    it("lets a reviewer confirm the review as it is once the signup has changed", async () => {
      history.mockResolvedValue([
        {
          teamId: "owls",
          changedAt: "2026-12-06T00:00:00Z",
          before: { teamNoDays: "Sundays" },
          after: { teamNoDays: "Mondays" },
          changedFields: ["teamNoDays"],
          reviewStatusBefore: "pending",
        } as SignupHistoryEntry,
      ]);
      await save({ reviewStatus: "pending" });
      expect(setReview).toHaveBeenCalledTimes(1);
    });

    it("saves blank notes as none", async () => {
      await save({ reviewNotes: "  " });
      expect(setReview.mock.calls[0][1].reviewNotes).toBeNull();
    });

    it("keeps the placements flag only on a pending application", async () => {
      await save({ reviewStatus: "pending", revisitAfterPlacements: true });
      expect(setReview.mock.calls[0][1].revisitAfterPlacements).toBe(true);
      await save({ reviewStatus: "waitlisted", revisitAfterPlacements: true });
      expect(setReview.mock.calls[1][1].revisitAfterPlacements).toBe(false);
    });

    it("has no deadline: it saves after signups close", async () => {
      application.mockResolvedValue(
        stored({ signupEndDate: "2020-01-01T00:00:00Z" }),
      );
      await save();
      expect(setReview).toHaveBeenCalledTimes(1);
    });
  });

  describe("taking back a rejection", () => {
    beforeEach(() =>
      application.mockResolvedValue(stored({ reviewStatus: "rejected" })),
    );

    it("warns when a player has joined another team, and saves once confirmed", async () => {
      jest
        .spyOn(repo, "listTeamRosters")
        .mockResolvedValue([hawks("d2", "x", "y")]);
      const error = await save({ reviewStatus: "pending" }).catch((e) => e);
      expect(error).toBeInstanceOf(PlayersOnOtherTeamsError);
      expect(error.players).toEqual([
        {
          player: { discordId: "d2", name: "d2" },
          team: {
            teamId: "hawks",
            teamName: "Hawks",
            reviewStatus: "accepted",
          },
        },
      ]);
      expect(setReview).not.toHaveBeenCalled();

      await save(
        { reviewStatus: "pending" },
        { confirmPlayersOnOtherTeams: true },
      );
      expect(setReview).toHaveBeenCalledTimes(1);
    });

    it("refuses when all three are together on another active team, even confirmed", async () => {
      jest
        .spyOn(repo, "listTeamRosters")
        .mockResolvedValue([hawks("d3", "d1", "d2")]);
      await expect(
        save({}, { confirmPlayersOnOtherTeams: true }),
      ).rejects.toThrow(
        "Hawks already has the same three players this season.",
      );
      expect(setReview).not.toHaveBeenCalled();
    });

    it("doesn't check while it stays rejected, or was never rejected", async () => {
      const rosters = jest
        .spyOn(repo, "listTeamRosters")
        .mockResolvedValue([hawks("d3", "d1", "d2")]);
      await save({ reviewStatus: "rejected", reviewNotes: "Still no" });
      application.mockResolvedValue(stored());
      await save();
      expect(rosters).not.toHaveBeenCalled();
      expect(setReview).toHaveBeenCalledTimes(2);
    });
  });

  describe("the placements flag on its own", () => {
    it("is set by any reviewer on a pending application", async () => {
      const setFlag = jest
        .spyOn(repo, "setRevisitFlag")
        .mockResolvedValue(true);
      await expect(
        service.setRevisitAfterPlacements(reviewer, "owls", true),
      ).resolves.toEqual({ teamId: "owls", revisitAfterPlacements: true });
      expect(setFlag).toHaveBeenCalledWith("owls", true, "alex-player");
    });

    it("is refused once decided, once dropped, or when someone got there first", async () => {
      const setFlag = jest
        .spyOn(repo, "setRevisitFlag")
        .mockResolvedValue(false);
      const set = () =>
        service.setRevisitAfterPlacements(reviewer, "owls", true);
      application.mockResolvedValueOnce(stored({ reviewStatus: "accepted" }));
      await expect(set()).rejects.toThrow("Only a pending application");
      application.mockResolvedValueOnce(stored({ teamStatus: "dropped" }));
      await expect(set()).rejects.toThrow("dropped out");
      expect(setFlag).not.toHaveBeenCalled();
      await expect(set()).rejects.toThrow("changed since you opened it");
    });
  });

  describe("comments", () => {
    it("trims and saves a comment", async () => {
      const add = jest.spyOn(repo, "addComment").mockResolvedValue({} as never);
      await service.addComment(reviewer, "owls", "  Seen them play \n");
      expect(add).toHaveBeenCalledWith("owls", "alex-player", "Seen them play");
      await service.addComment(reviewer, "owls", "x".repeat(2000));
      expect(add).toHaveBeenCalledTimes(2);
    });

    it("refuses an empty or too long one, or one on a dropped team", async () => {
      const add = jest.spyOn(repo, "addComment");
      for (const body of [" \n", "x".repeat(2001)]) {
        await expect(
          service.addComment(reviewer, "owls", body),
        ).rejects.toThrow(LeagueApplicationValidationError);
      }
      application.mockResolvedValue(stored({ teamStatus: "dropped" }));
      await expect(service.addComment(reviewer, "owls", "Hi")).rejects.toThrow(
        LeagueApplicationStateError,
      );
      expect(add).not.toHaveBeenCalled();
    });

    it("only deletes the reviewer's own", async () => {
      const remove = jest.spyOn(repo, "deleteComment").mockResolvedValue(null);
      await expect(service.deleteComment(reviewer, "c1")).rejects.toThrow(
        "isn't yours",
      );
      expect(remove).toHaveBeenCalledWith("c1", "alex-player");
    });
  });

  describe("opening an application", () => {
    const row = { teamId: "owls", timing: "on_time" } as ReviewBoardRow;
    const player = (n: number) => ({
      name: `Player ${n}`,
      discordId: `d${n}`,
      elo: undefined,
      rank: PlayerRank.Gold,
      previous_season_vesa_division: VesaDivision.None,
      platform: Platform.pc,
    });
    const signup: SignupEditProposal = {
      teamName: "Night Owls",
      teamNoDays: "Sundays",
      teamCompKnowledge: "Lots",
      additionalComments: "",
      players: [player(1), player(2), player(3)],
      answers: validAnswers(),
    };

    beforeEach(() => {
      jest.spyOn(repo, "getReviewBoard").mockResolvedValue([row]);
      jest.spyOn(repo, "getOpenSignupRequest").mockResolvedValue(null);
    });

    it("shows what the team's open change request would change", async () => {
      jest.spyOn(repo, "getOpenSignupRequest").mockResolvedValue({
        id: "req-1",
        teamId: "owls",
        teamName: "Night Owls",
        seasonId: "season-uuid",
        requestedBy: { discordId: "d1", name: "Player 1" },
        requestedAt: "2026-12-16T00:00:00Z",
        previous: signupSnapshot(signup),
        proposed: {
          ...signup,
          players: [player(1), player(2), player(4)],
        },
        baseUpdatedAt: loaded.updatedAt,
        status: "pending",
        decidedBy: null,
        decidedAt: null,
        decisionNote: null,
      });
      const opened = await service.getApplicationForReview(reviewer, "owls");
      expect(opened.board).toBe(row);
      expect(opened.openRequest).toMatchObject({
        id: "req-1",
        stale: false,
        changedFields: ["player3"],
        requestedBy: { name: "Player 1" },
      });
      expect(opened.openRequest!.proposed.players[2].name).toBe("Player 4");
    });

    it("has no request when none is open, and says when the team has dropped", async () => {
      await expect(
        service.getApplicationForReview(reviewer, "owls"),
      ).resolves.toMatchObject({ openRequest: null });
      application.mockResolvedValue(stored({ teamStatus: "dropped" }));
      await expect(
        service.getApplicationForReview(reviewer, "owls"),
      ).rejects.toThrow("dropped out");
    });
  });

  describe("when something changes while the review list or an application loads", () => {
    type State = {
      application: StoredLeagueApplication | null;
      row: ReviewBoardRow | null;
    };
    const at = (changedAt: string, answer: string): State => ({
      application: stored({ updatedAt: changedAt, answers: { why: answer } }),
      row: {
        teamId: "owls",
        updatedAt: changedAt,
        lastChange: { at: changedAt, source: "team_edit" },
      } as ReviewBoardRow,
    });
    const before = at("2026-12-05T00:00:00Z", "old");
    const after = at("2026-12-06T00:00:00Z", "new");

    /** The change lands right after the `n`th read. */
    const changeAfterRead = (n: number, from: State, to: State) => {
      let reads = 0;
      const read = () => (reads++ < n ? from : to);
      application.mockImplementation(async () => read().application);
      jest
        .spyOn(repo, "listSeasonApplications")
        .mockImplementation(async () => {
          const { application: found } = read();
          return found ? [found] : [];
        });
      jest.spyOn(repo, "getReviewBoard").mockImplementation(async () => {
        const { row } = read();
        return row ? [row] : [];
      });
      jest.spyOn(repo, "listSignupHistory").mockResolvedValue([]);
      jest.spyOn(repo, "getOpenSignupRequest").mockResolvedValue(null);
    };

    // The page reloads when the live board's lastChange isn't the loaded one,
    // so old answers must never come with the new time.
    it("never pairs old answers with the new time in the list", async () => {
      changeAfterRead(1, before, after);
      const [listed] = await service.listApplicationsForReview(reviewer, "s");
      expect(listed.answers).toEqual({ why: "new" });
      expect(listed.board.lastChange?.at).toBe("2026-12-05T00:00:00Z");
    });

    it.each([1, 2])(
      "never pairs old answers with the new time when opening one (read %i)",
      async (n) => {
        changeAfterRead(n, before, after);
        const opened = await service.getApplicationForReview(reviewer, "owls");
        expect(opened.answers).toEqual({ why: "new" });
      },
    );

    it("leaves out a team that signs up or drops in between", async () => {
      const none: State = { application: null, row: null };
      changeAfterRead(1, none, after);
      await expect(
        service.listApplicationsForReview(reviewer, "s"),
      ).resolves.toEqual([]);
      changeAfterRead(1, before, none);
      await expect(
        service.listApplicationsForReview(reviewer, "s"),
      ).resolves.toEqual([]);
    });

    it("says a team dropped while its application was opening", async () => {
      changeAfterRead(1, before, {
        application: stored({ teamStatus: "dropped" }),
        row: null,
      });
      await expect(
        service.getApplicationForReview(reviewer, "owls"),
      ).rejects.toThrow("dropped out");
    });
  });

  describe("permissions", () => {
    const admin: PermissionSubject = { roleIds: ["league-admin"] };

    it("lets League admins read the history and review log, but nothing else", async () => {
      can.mockImplementation(
        async (_subject, permission) => permission === "manage_signups_league",
      );
      const log = jest.spyOn(repo, "listReviewLog").mockResolvedValue([]);
      await service.getSignupHistory(admin, "owls");
      await service.getReviewLog(admin, "owls");
      expect(log).toHaveBeenCalledWith("owls");
      await expect(service.listComments(admin, "owls")).rejects.toThrow(
        LeagueApplicationAccessError,
      );
      await expect(service.listSeasonComments(admin, "s1")).rejects.toThrow(
        LeagueApplicationAccessError,
      );
      await expect(
        service.getApplicationForReview(admin, "owls"),
      ).rejects.toThrow(LeagueApplicationAccessError);
    });

    it("refuses everyone else everything", async () => {
      can.mockResolvedValue(false);
      for (const call of [
        () => save(),
        () => service.setRevisitAfterPlacements(reviewer, "owls", true),
        () => service.addComment(reviewer, "owls", "Hi"),
        () => service.deleteComment(reviewer, "c1"),
        () => service.listComments(admin, "owls"),
        () => service.listSeasonComments(admin, "s1"),
        () => service.getReviewLog(admin, "owls"),
        () => service.getSignupHistory(admin, "owls"),
        () => service.listReviewSeasons(admin),
      ]) {
        await expect(call()).rejects.toThrow(LeagueApplicationAccessError);
      }
    });
  });
});
