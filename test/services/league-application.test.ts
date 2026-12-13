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
import { LeagueApplicationValidationError } from "../../src/models/league-application";
import { Player } from "../../src/models/Player";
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
      reviewedByPlayerId: null,
      reviewedAt: null,
      seasonId: "season-uuid",
      signupEndDate: "2026-12-20T00:00:00Z",
      teamName: "Night Owls",
      playerDiscordIds: ["d1", "d2", "d3"],
      ...overrides,
    };
  }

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

      const prepared = await service.prepareSignupApplication(
        { ...validAnswers(), extra: "dropped" },
        now,
      );

      expect(prepared?.form.id).toBe("form-uuid");
      expect(prepared?.answers).toEqual(validAnswers());
      await expect(service.prepareSignupApplication({}, now)).rejects.toThrow(
        LeagueApplicationValidationError,
      );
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

      expect(await service.prepareSignupApplication({}, now)).toBeUndefined();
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
      });
      expect(view).not.toHaveProperty("vesaAffinityScore");
      expect(view).not.toHaveProperty("reviewNotes");
    });

    it("lists a player's applications with their forms, without the review", async () => {
      const listSpy = jest
        .spyOn(repo, "listPlayerApplications")
        .mockResolvedValue([stored(), stored({ teamId: "older-team" })]);

      const result = await service.listOwnApplications(player);

      expect(listSpy).toHaveBeenCalledWith("d1");
      expect(result.map((r) => r.application.teamId)).toEqual([
        "team-uuid",
        "older-team",
      ]);
      expect(result[0].form.id).toBe("form-uuid");
      expect(result[0].application).not.toHaveProperty("reviewNotes");
    });

    it("hides it from anyone not on the team", async () => {
      await expect(
        service.getTeamApplication(outsider, "team-uuid"),
      ).rejects.toThrow(LeagueApplicationAccessError);
    });

    it("lets any of the three players edit while pending and open", async () => {
      const updateSpy = jest
        .spyOn(repo, "updateAnswers")
        .mockResolvedValue(true);
      const answers = { ...validAnswers(), howFoundVesa: "A friend" };

      const view = await service.editTeamApplication(
        { id: "d3", displayName: "Player 3" },
        "team-uuid",
        answers,
        now,
      );

      expect(updateSpy).toHaveBeenCalledWith("team-uuid", answers);
      expect(view.answers).toEqual(answers);
    });

    it("refuses edits from outside the team, after signups close, or once reviewed", async () => {
      const updateSpy = jest
        .spyOn(repo, "updateAnswers")
        .mockResolvedValue(true);

      await expect(
        service.editTeamApplication(outsider, "team-uuid", validAnswers(), now),
      ).rejects.toThrow(LeagueApplicationAccessError);
      await expect(
        service.editTeamApplication(
          player,
          "team-uuid",
          validAnswers(),
          new Date("2026-12-21T00:00:00Z"),
        ),
      ).rejects.toThrow("Signups for this season have closed");

      jest
        .spyOn(repo, "getApplication")
        .mockResolvedValue(stored({ reviewStatus: "accepted" }));
      await expect(
        service.editTeamApplication(player, "team-uuid", validAnswers(), now),
      ).rejects.toThrow("already been reviewed");
      expect(updateSpy).not.toHaveBeenCalled();
    });

    it("reports a review that lands mid-edit", async () => {
      jest.spyOn(repo, "updateAnswers").mockResolvedValue(false);
      await expect(
        service.editTeamApplication(player, "team-uuid", validAnswers(), now),
      ).rejects.toThrow(LeagueApplicationStateError);
    });

    it("validates edited answers against the application's own form", async () => {
      await expect(
        service.editTeamApplication(player, "team-uuid", {}, now),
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

    it("records the reviewer and score", async () => {
      canSpy.mockResolvedValue(true);
      const setReviewSpy = jest.spyOn(repo, "setReview").mockResolvedValue();
      const review = {
        reviewStatus: "accepted" as const,
        vesaAffinityScore: 9,
        reviewNotes: "Great fit",
      };

      const result = await service.reviewApplication(
        reviewer,
        "team-uuid",
        review,
      );

      expect(setReviewSpy).toHaveBeenCalledWith(
        "team-uuid",
        review,
        "reviewer-player",
      );
      expect(result).toMatchObject({
        ...review,
        reviewedByPlayerId: "reviewer-player",
      });
    });

    it("rejects an unknown status or a non-numeric score", async () => {
      canSpy.mockResolvedValue(true);
      await expect(
        service.reviewApplication(reviewer, "team-uuid", {
          reviewStatus: "maybe" as never,
          vesaAffinityScore: NaN,
          reviewNotes: null,
        }),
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
        service.updateForm(reviewer, "form-uuid", "S16", questionInputs),
      ).rejects.toThrow("Copy it and edit the copy");
      expect(replaceSpy).not.toHaveBeenCalled();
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

    it("are limited to reviewers", async () => {
      canSpy.mockResolvedValue(false);
      await expect(
        service.setSeasonForm({ roleIds: [] }, "season-uuid", "form-uuid"),
      ).rejects.toThrow(LeagueApplicationAccessError);
    });
  });
});
