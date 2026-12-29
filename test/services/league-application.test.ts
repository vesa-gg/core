import {
  LeagueApplicationAccessError,
  LeagueApplicationService,
  LeagueApplicationStateError,
} from "../../src/services/league-application";
import { AuthService } from "../../src/services/auth";
import {
  LeagueApplicationRepository,
  StoredLeagueApplication,
} from "../../src/repositories/league-application.repository";
import {
  LeagueApplicationValidationError,
  ReviewBoardRow,
} from "../../src/models/league-application";
import {
  LeagueTeamRoster,
  PlayersOnOtherTeamsError,
} from "../../src/models/league-teams";
import { Player } from "../../src/models/Player";
import { SignupHistoryEntry } from "../../src/models/league-signup-history";
import { DbMock } from "../mocks/db.mock";
import {
  applicationForm,
  questionInputs,
  validAnswers,
} from "../mocks/league-application-form.mock";

describe("LeagueApplicationService", () => {
  let db: DbMock;
  let auth: AuthService;
  let repo: LeagueApplicationRepository;
  let service: LeagueApplicationService;
  let canSpy: jest.SpyInstance;

  const player = { id: "d1", displayName: "Player 1" };
  const outsider = { id: "someone-else", displayName: "Nope" };
  const reviewer = {
    id: "reviewer",
    displayName: "Head of League",
    roleIds: ["r"],
  };
  const now = new Date("2026-12-10T00:00:00Z");
  // stored()'s updatedAt, as a player or reviewer would have loaded it.
  const loadedAt = "2026-12-01T00:00:00Z";
  const loaded = {
    updatedAt: loadedAt,
    reviewedAt: null,
    revisitAfterPlacements: false,
  };

  function stored(
    overrides: Partial<StoredLeagueApplication> = {},
  ): StoredLeagueApplication {
    return {
      teamId: "team-uuid",
      formId: "form-uuid",
      answers: validAnswers(),
      submittedAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-01T00:00:00Z",
      reviewStatus: "pending",
      submittedByPlayerId: "p1",
      vesaAffinityScore: 7,
      reviewNotes: "Strong team",
      revisitAfterPlacements: false,
      reviewedByPlayerId: null,
      reviewedAt: null,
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
    };
  }

  const rosterOf = (teamName: string, ...ids: string[]): LeagueTeamRoster => ({
    teamId: teamName,
    teamName,
    reviewStatus: "accepted",
    players: ids.map((discordId) => ({ discordId, name: discordId })),
  });

  beforeEach(() => {
    db = new DbMock();
    auth = new AuthService(db);
    repo = new LeagueApplicationRepository(db);
    service = new LeagueApplicationService(db, auth, repo);
    canSpy = jest.spyOn(auth, "can").mockResolvedValue(false);
    jest.spyOn(repo, "getForm").mockResolvedValue(applicationForm());
    jest.spyOn(repo, "getApplication").mockResolvedValue(stored());
    jest
      .spyOn(db, "insertPlayerIfNotExists")
      .mockResolvedValue({ id: "reviewer-player" } as Player);
  });

  afterEach(() => jest.restoreAllMocks());

  describe("signup", () => {
    it("checks answers against the active season's form", async () => {
      jest.spyOn(db, "getActiveLeagueSeason").mockResolvedValue({
        applicationFormId: "form-uuid",
      } as Awaited<ReturnType<DbMock["getActiveLeagueSeason"]>>);

      const loaded = {
        formId: "form-uuid",
        formUpdatedAt: applicationForm().updatedAt,
      };
      const prepared = await service.prepareSignupApplication(
        { ...loaded, answers: { ...validAnswers(), extra: "dropped" } },
        now,
      );

      expect(prepared?.form.id).toBe("form-uuid");
      expect(prepared?.answers).toEqual(validAnswers());
      await expect(
        service.prepareSignupApplication({ ...loaded, answers: {} }, now),
      ).rejects.toThrow(LeagueApplicationValidationError);
      await expect(
        service.prepareSignupApplication(undefined, now),
      ).rejects.toThrow(LeagueApplicationValidationError);
    });

    it("tells a team to reload, not fix answers, when the form changed", async () => {
      jest.spyOn(db, "getActiveLeagueSeason").mockResolvedValue({
        applicationFormId: "form-uuid",
      } as Awaited<ReturnType<DbMock["getActiveLeagueSeason"]>>);

      for (const loaded of [
        { formId: "old-form", formUpdatedAt: applicationForm().updatedAt },
        { formId: "form-uuid", formUpdatedAt: "2026-10-01T00:00:00Z" },
      ]) {
        // Empty answers would fail validation; the version is checked first.
        await expect(
          service.prepareSignupApplication({ ...loaded, answers: {} }, now),
        ).rejects.toThrow(LeagueApplicationStateError);
      }
    });

    it("tells no open season apart from an open season with no form", async () => {
      const season = jest.spyOn(db, "getActiveLeagueSeason");
      season.mockResolvedValueOnce(null);
      expect(await service.getOpenSignup(now)).toBeNull();

      season.mockResolvedValueOnce({
        signupEndDate: "2026-12-20T00:00:00Z",
        applicationFormId: null,
      } as Awaited<ReturnType<DbMock["getActiveLeagueSeason"]>>);
      expect(await service.getOpenSignup(now)).toEqual({
        signupEndDate: "2026-12-20T00:00:00Z",
        form: null,
      });

      season.mockResolvedValueOnce({
        signupEndDate: "2026-12-20T00:00:00Z",
        applicationFormId: "form-uuid",
      } as Awaited<ReturnType<DbMock["getActiveLeagueSeason"]>>);
      expect((await service.getOpenSignup(now))?.form?.id).toBe("form-uuid");
    });

    it("needs no application when the season has no form", async () => {
      jest.spyOn(db, "getActiveLeagueSeason").mockResolvedValue({
        applicationFormId: null,
      } as Awaited<ReturnType<DbMock["getActiveLeagueSeason"]>>);

      expect(
        await service.prepareSignupApplication(undefined, now),
      ).toBeUndefined();
    });
  });

  describe("team's own application", () => {
    it("shows answers and status but not the review to the team's players", async () => {
      const view = await service.getTeamApplication(player, "team-uuid");

      expect(view).toEqual({
        teamId: "team-uuid",
        teamName: "Night Owls",
        formId: "form-uuid",
        answers: validAnswers(),
        submittedAt: "2026-12-01T00:00:00Z",
        updatedAt: "2026-12-01T00:00:00Z",
        reviewStatus: "pending",
        signupEndDate: "2026-12-20T00:00:00Z",
        signupPrioEndDate: "2026-12-15T00:00:00Z",
      });
      expect(view).not.toHaveProperty("vesaAffinityScore");
      expect(view).not.toHaveProperty("reviewNotes");
      expect(view).not.toHaveProperty("players");
    });

    it("lists a player's applications with their forms, without the review", async () => {
      const listSpy = jest
        .spyOn(repo, "listPlayerApplications")
        .mockResolvedValue([stored(), stored({ teamId: "older-team" })]);
      const historySpy = jest
        .spyOn(repo, "listSignupHistory")
        .mockResolvedValue([
          { teamId: "team-uuid", changedAt: "2026-12-05T00:00:00+00:00" },
          { teamId: "team-uuid", changedAt: "2026-12-07T00:00:00+00:00" },
        ] as SignupHistoryEntry[]);

      const result = await service.listOwnApplications(player);

      expect(listSpy).toHaveBeenCalledWith("d1");
      expect(result.map((r) => r.application.teamId)).toEqual([
        "team-uuid",
        "older-team",
      ]);
      expect(result[0].form.id).toBe("form-uuid");
      expect(result[0].application).not.toHaveProperty("reviewNotes");
      // The team's latest change, not updated_at (a review moves that too).
      expect(historySpy).toHaveBeenCalledWith(["team-uuid", "older-team"]);
      expect(result.map((r) => r.lastEditedAt)).toEqual([
        "2026-12-07T00:00:00+00:00",
        null,
      ]);
    });

    it("hides it from anyone not on the team", async () => {
      await expect(
        service.getTeamApplication(outsider, "team-uuid"),
      ).rejects.toThrow(LeagueApplicationAccessError);
    });

    it("lets any of the three players edit while pending and open", async () => {
      const updateSpy = jest
        .spyOn(repo, "updateAnswers")
        .mockResolvedValue("2026-12-09T00:00:00Z");
      const answers = { ...validAnswers(), howFoundVesa: "A friend" };

      const view = await service.editTeamApplication(
        { id: "d3", displayName: "Player 3" },
        "team-uuid",
        answers,
        loadedAt,
        now,
      );

      expect(updateSpy).toHaveBeenCalledWith(
        "team-uuid",
        answers,
        loadedAt,
        expect.objectContaining({
          source: "team_edit",
          before: { answers: validAnswers() },
          after: { answers },
          changedFields: ["answers.howFoundVesa"],
          reviewStatusBefore: "pending",
          reviewStatusAfter: "pending",
        }),
      );
      expect(view.answers).toEqual(answers);
      expect(view.updatedAt).toBe("2026-12-09T00:00:00Z");
    });

    it("refuses edits from outside the team, after the priority deadline, or once dropped", async () => {
      const updateSpy = jest
        .spyOn(repo, "updateAnswers")
        .mockResolvedValue("2026-12-09T00:00:00Z");

      await expect(
        service.editTeamApplication(
          outsider,
          "team-uuid",
          validAnswers(),
          loadedAt,
          now,
        ),
      ).rejects.toThrow(LeagueApplicationAccessError);
      // Signups are still open, but placements have started.
      await expect(
        service.editTeamApplication(
          player,
          "team-uuid",
          validAnswers(),
          loadedAt,
          new Date("2026-12-16T00:00:00Z"),
        ),
      ).rejects.toThrow("need a League admin's approval");

      jest
        .spyOn(repo, "getApplication")
        .mockResolvedValue(stored({ teamStatus: "dropped" }));
      await expect(
        service.editTeamApplication(
          player,
          "team-uuid",
          validAnswers(),
          loadedAt,
          now,
        ),
      ).rejects.toThrow("has dropped");
      expect(updateSpy).not.toHaveBeenCalled();
    });

    it("lets a reviewed application be edited before the deadline, back to pending", async () => {
      jest
        .spyOn(repo, "getApplication")
        .mockResolvedValue(stored({ reviewStatus: "accepted" }));
      const updateSpy = jest
        .spyOn(repo, "updateAnswers")
        .mockResolvedValue("2026-12-09T00:00:00Z");
      const view = await service.editTeamApplication(
        player,
        "team-uuid",
        { ...validAnswers(), howFoundVesa: "A friend" },
        loadedAt,
        now,
      );
      expect(view.reviewStatus).toBe("pending");
      expect(updateSpy.mock.calls[0][3]).toMatchObject({
        reviewStatusBefore: "accepted",
        reviewStatusAfter: "pending",
      });
    });

    it("copies a saved edit to the signup sheet", async () => {
      const sheetSync = { syncTeam: jest.fn().mockResolvedValue(undefined) };
      const synced = new LeagueApplicationService(db, auth, repo, sheetSync);
      jest
        .spyOn(repo, "updateAnswers")
        .mockResolvedValueOnce("2026-12-09T00:00:00Z")
        .mockResolvedValueOnce(null);
      await synced.editTeamApplication(
        player,
        "team-uuid",
        { ...validAnswers(), howFoundVesa: "A friend" },
        loadedAt,
        now,
      );
      expect(sheetSync.syncTeam).toHaveBeenCalledWith("team-uuid");
      // Not when the save didn't happen.
      sheetSync.syncTeam.mockClear();
      await expect(
        synced.editTeamApplication(
          player,
          "team-uuid",
          { ...validAnswers(), howFoundVesa: "A friend" },
          loadedAt,
          now,
        ),
      ).rejects.toThrow();
      expect(sheetSync.syncTeam).not.toHaveBeenCalled();
    });

    it("refuses to put a rejected team back while its players are all on another", async () => {
      jest
        .spyOn(repo, "getApplication")
        .mockResolvedValue(stored({ reviewStatus: "rejected" }));
      jest
        .spyOn(repo, "listTeamRosters")
        .mockResolvedValue([rosterOf("Hawks", "d1", "d2", "d3")]);
      const updateSpy = jest.spyOn(repo, "updateAnswers");
      await expect(
        service.editTeamApplication(
          player,
          "team-uuid",
          { ...validAnswers(), howFoundVesa: "A friend" },
          loadedAt,
          now,
          { confirmPlayersOnOtherTeams: true },
        ),
      ).rejects.toThrow("Hawks already has the same three players");
      expect(updateSpy).not.toHaveBeenCalled();
    });

    it("saves an edit with a player on another team once the team confirms", async () => {
      jest
        .spyOn(repo, "listTeamRosters")
        .mockResolvedValue([rosterOf("Hawks", "d1", "x", "y")]);
      const updateSpy = jest
        .spyOn(repo, "updateAnswers")
        .mockResolvedValue("2026-12-09T00:00:00Z");
      const save = (options?: { confirmPlayersOnOtherTeams: boolean }) =>
        service.editTeamApplication(
          player,
          "team-uuid",
          { ...validAnswers(), howFoundVesa: "A friend" },
          loadedAt,
          now,
          options,
        );
      await expect(save()).rejects.toThrow(PlayersOnOtherTeamsError);
      expect(updateSpy).not.toHaveBeenCalled();
      await save({ confirmPlayersOnOtherTeams: true });
      expect(updateSpy).toHaveBeenCalledTimes(1);
    });

    it("refuses an edit that changes nothing", async () => {
      await expect(
        service.editTeamApplication(
          player,
          "team-uuid",
          validAnswers(),
          loadedAt,
          now,
        ),
      ).rejects.toThrow("Nothing changed");
    });

    it("refuses to overwrite a teammate's newer edit", async () => {
      const updateSpy = jest.spyOn(repo, "updateAnswers");
      await expect(
        service.editTeamApplication(
          player,
          "team-uuid",
          validAnswers(),
          "2026-11-30T00:00:00Z",
          now,
        ),
      ).rejects.toThrow("changed this application since you opened it");
      expect(updateSpy).not.toHaveBeenCalled();
    });

    it("reports a teammate's save or a review that lands mid-edit", async () => {
      jest.spyOn(repo, "updateAnswers").mockResolvedValue(null);
      await expect(
        service.editTeamApplication(
          player,
          "team-uuid",
          validAnswers(),
          loadedAt,
          now,
        ),
      ).rejects.toThrow(LeagueApplicationStateError);
    });

    it("validates edited answers against the application's own form", async () => {
      await expect(
        service.editTeamApplication(player, "team-uuid", {}, loadedAt, now),
      ).rejects.toThrow(LeagueApplicationValidationError);
    });
  });

  describe("reviewing", () => {
    it("is limited to league_application_reviewer", async () => {
      await expect(
        service.listApplicationsForReview({ roleIds: ["x"] }, "season-uuid"),
      ).rejects.toThrow(LeagueApplicationAccessError);
      expect(canSpy).toHaveBeenCalledWith(
        { roleIds: ["x"] },
        "league_application_reviewer",
      );
    });

    it("flags applications changed since their last review, against the reviewed version", async () => {
      canSpy.mockResolvedValue(true);
      jest.spyOn(repo, "getReviewBoard").mockResolvedValue(
        ["team-uuid", "never-reviewed"].map((teamId) => ({
          teamId,
        })) as ReviewBoardRow[],
      );
      jest.spyOn(repo, "listSeasonApplications").mockResolvedValue([
        stored({
          reviewedAt: "2026-12-05T00:00:00Z",
          reviewStatus: "pending",
        }),
        stored({ teamId: "never-reviewed" }),
      ]);
      const historySpy = jest
        .spyOn(db, "getLeagueTeamSignupHistory")
        .mockResolvedValue([
          {
            id: "h0",
            teamId: "team-uuid",
            // Before the review: already seen.
            changedAt: "2026-12-04T00:00:00Z",
            changedByDiscordId: "d1",
            changedByName: "Player 1",
            source: "team_edit",
            requestId: null,
            approvedByName: null,
            before: { teamName: "Owls" },
            after: { teamName: "Night Owls" },
            changedFields: ["teamName"],
            reviewStatusBefore: "pending",
            reviewStatusAfter: "pending",
          },
          {
            id: "h1",
            teamId: "team-uuid",
            changedAt: "2026-12-06T00:00:00Z",
            changedByDiscordId: "d1",
            changedByName: "Player 1",
            source: "team_edit",
            requestId: null,
            approvedByName: null,
            before: { teamNoDays: "Sundays" },
            after: { teamNoDays: "Mondays" },
            changedFields: ["teamNoDays"],
            reviewStatusBefore: "accepted",
            reviewStatusAfter: "pending",
          },
        ]);

      const listed = await service.listApplicationsForReview(
        { roleIds: ["r"] },
        "season-uuid",
      );

      expect(historySpy).toHaveBeenCalledWith(["team-uuid"], undefined);
      expect(listed[0].changesSinceReview).toEqual({
        previousReviewStatus: "accepted",
        since: "2026-12-06T00:00:00Z",
        changeCount: 1,
        fields: [
          { field: "teamNoDays", reviewed: "Sundays", current: "Mondays" },
        ],
      });
      expect(listed[1].changesSinceReview).toBeNull();
    });

    it("records the reviewer and score", async () => {
      canSpy.mockResolvedValue(true);
      const setReviewSpy = jest.spyOn(repo, "setReview").mockResolvedValue({
        reviewedAt: "2026-12-10T00:00:00Z",
        updatedAt: "2026-12-10T00:00:00.5+00:00",
      });
      const review = {
        reviewStatus: "accepted" as const,
        vesaAffinityScore: 9,
        reviewNotes: "Great fit",
        revisitAfterPlacements: false,
      };

      const result = await service.reviewApplication(
        reviewer,
        "team-uuid",
        review,
        loaded,
      );

      expect(setReviewSpy).toHaveBeenCalledWith(
        "team-uuid",
        review,
        "reviewer-player",
        loaded,
      );
      expect(result).toMatchObject({
        ...review,
        reviewedByPlayerId: "reviewer-player",
        reviewedAt: "2026-12-10T00:00:00Z",
        // Passed back for the next review or edit.
        updatedAt: "2026-12-10T00:00:00.5+00:00",
      });
    });

    it("refuses to review a team that dropped out", async () => {
      canSpy.mockResolvedValue(true);
      jest
        .spyOn(repo, "getApplication")
        .mockResolvedValue(stored({ teamStatus: "dropped" }));
      const setReviewSpy = jest.spyOn(repo, "setReview");

      await expect(
        service.reviewApplication(
          reviewer,
          "team-uuid",
          {
            reviewStatus: "accepted",
            vesaAffinityScore: 9,
            reviewNotes: null,
            revisitAfterPlacements: false,
          },
          loaded,
        ),
      ).rejects.toThrow("dropped out");
      expect(setReviewSpy).not.toHaveBeenCalled();
    });

    it("refuses a review of answers the reviewer didn't load", async () => {
      canSpy.mockResolvedValue(true);
      const setReviewSpy = jest.spyOn(repo, "setReview");
      const review = {
        reviewStatus: "accepted" as const,
        vesaAffinityScore: 9,
        reviewNotes: null,
        revisitAfterPlacements: false,
      };

      // The team edited after the reviewer opened it.
      jest
        .spyOn(repo, "getApplication")
        .mockResolvedValue(stored({ updatedAt: "2026-12-05T00:00:00Z" }));
      await expect(
        service.reviewApplication(reviewer, "team-uuid", review, loaded),
      ).rejects.toThrow("changed since you opened it");

      // Another reviewer saved after this one opened it.
      jest
        .spyOn(repo, "getApplication")
        .mockResolvedValue(stored({ reviewedAt: "2026-12-05T00:00:00Z" }));
      await expect(
        service.reviewApplication(reviewer, "team-uuid", review, loaded),
      ).rejects.toThrow("changed since you opened it");
      expect(setReviewSpy).not.toHaveBeenCalled();

      // Or it changed between the check and the write.
      jest.spyOn(repo, "getApplication").mockResolvedValue(stored());
      setReviewSpy.mockResolvedValue(null);
      await expect(
        service.reviewApplication(reviewer, "team-uuid", review, loaded),
      ).rejects.toThrow(LeagueApplicationStateError);
    });

    it("rejects an unknown status or a non-numeric score", async () => {
      canSpy.mockResolvedValue(true);
      await expect(
        service.reviewApplication(
          reviewer,
          "team-uuid",
          {
            reviewStatus: "maybe" as never,
            vesaAffinityScore: NaN,
            reviewNotes: null,
            revisitAfterPlacements: false,
          },
          loaded,
        ),
      ).rejects.toThrow(LeagueApplicationValidationError);
    });
  });

  describe("forms", () => {
    beforeEach(() => canSpy.mockResolvedValue(true));

    it("checks questions before creating a form", async () => {
      const createSpy = jest.spyOn(repo, "createForm").mockResolvedValue("new");

      expect(await service.createForm(reviewer, " S16 ", questionInputs)).toBe(
        "new",
      );
      expect(createSpy).toHaveBeenCalledWith(
        "S16",
        "reviewer-player",
        questionInputs,
      );
      await expect(service.createForm(reviewer, "", [])).rejects.toThrow(
        LeagueApplicationValidationError,
      );
    });

    it("trims options and conditions before checking, so a follow-up still matches", async () => {
      const createSpy = jest
        .spyOn(repo, "createForm")
        .mockResolvedValue("new-form");
      const questions = questionInputs.map((q) =>
        q.options
          ? {
              ...q,
              label: ` ${q.label} `,
              options: q.options.map((o) => ({ ...o, value: `${o.value} ` })),
            }
          : q.showIf
            ? {
                ...q,
                showIf: {
                  ...q.showIf,
                  anyOf: q.showIf.anyOf.map((v) => ` ${v}`),
                },
              }
            : q,
      );

      await service.createForm(reviewer, "S16", questions);

      const saved = createSpy.mock.calls[0][2];
      const parent = saved.find((q) => q.options)!;
      const followUp = saved.find((q) => q.showIf)!;
      expect(parent.label).toBe(parent.label.trim());
      expect(parent.options!.every((o) => o.value === o.value.trim())).toBe(
        true,
      );
      expect(followUp.showIf!.anyOf.every((v) => v === v.trim())).toBe(true);
    });

    it("refuses to edit a locked form", async () => {
      jest
        .spyOn(repo, "getForm")
        .mockResolvedValue(
          applicationForm({ lockedAt: "2026-12-01T00:00:00Z" }),
        );
      const replaceSpy = jest.spyOn(repo, "replaceFormQuestions");

      await expect(
        service.updateForm(
          reviewer,
          "form-uuid",
          "S16",
          questionInputs,
          "2026-11-01T00:00:00Z",
        ),
      ).rejects.toThrow("Copy it and edit the copy");
      expect(replaceSpy).not.toHaveBeenCalled();
    });

    it("saves a form edit made on the latest copy", async () => {
      const replaceSpy = jest
        .spyOn(repo, "replaceFormQuestions")
        .mockResolvedValue("2026-11-02T00:00:00Z");

      expect(
        await service.updateForm(
          reviewer,
          "form-uuid",
          " S16 ",
          questionInputs,
          "2026-11-01T00:00:00Z",
        ),
      ).toBe("2026-11-02T00:00:00Z");
      expect(replaceSpy).toHaveBeenCalledWith(
        "form-uuid",
        "S16",
        expect.any(Array),
        "2026-11-01T00:00:00Z",
      );
    });

    it("refuses a form edit made on an older copy", async () => {
      const replaceSpy = jest.spyOn(repo, "replaceFormQuestions");
      await expect(
        service.updateForm(
          reviewer,
          "form-uuid",
          "S16",
          questionInputs,
          "2026-10-01T00:00:00Z",
        ),
      ).rejects.toThrow("Another reviewer changed this form");
      expect(replaceSpy).not.toHaveBeenCalled();

      // Another save lands between the check and the write: the repository's
      // request fails, and reading the form again shows why.
      replaceSpy.mockRejectedValueOnce(new Error("Uniqueness violation"));
      jest
        .spyOn(repo, "getForm")
        .mockResolvedValueOnce(applicationForm())
        .mockResolvedValueOnce(
          applicationForm({ updatedAt: "2026-11-03T00:00:00Z" }),
        );
      await expect(
        service.updateForm(
          reviewer,
          "form-uuid",
          "S16",
          questionInputs,
          "2026-11-01T00:00:00Z",
        ),
      ).rejects.toThrow("Another reviewer changed this form");
    });

    it("copies a locked form into a new one", async () => {
      jest
        .spyOn(repo, "getForm")
        .mockResolvedValue(
          applicationForm({ lockedAt: "2026-12-01T00:00:00Z" }),
        );
      const createSpy = jest
        .spyOn(repo, "createForm")
        .mockResolvedValue("copy");

      expect(await service.copyForm(reviewer, "form-uuid", "S17")).toBe("copy");
      expect(createSpy.mock.calls[0][2].map((q) => q.key)).toEqual(
        questionInputs.map((q) => q.key),
      );
    });

    it("sets a season's form and returns the season as changed", async () => {
      jest.spyOn(repo, "setSeasonForm").mockResolvedValue({
        seasonId: "season-uuid",
        applicationFormId: "form-uuid",
      });
      expect(
        await service.setSeasonForm(reviewer, "season-uuid", "form-uuid"),
      ).toEqual({ seasonId: "season-uuid", applicationFormId: "form-uuid" });
    });

    it("refuses a season that doesn't exist", async () => {
      jest.spyOn(repo, "setSeasonForm").mockResolvedValue(null);
      await expect(
        service.setSeasonForm(reviewer, "no-such-season", "form-uuid"),
      ).rejects.toThrow("Season not found");
    });

    it("are limited to reviewers", async () => {
      canSpy.mockResolvedValue(false);
      await expect(
        service.setSeasonForm({ roleIds: [] }, "season-uuid", "form-uuid"),
      ).rejects.toThrow(LeagueApplicationAccessError);
    });
  });
});
