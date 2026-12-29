import { LeagueApplicationRepository } from "../../src/repositories/league-application.repository";
import { DbMock } from "../mocks/db.mock";
import { questionInputs } from "../mocks/league-application-form.mock";

describe("LeagueApplicationRepository", () => {
  let db: DbMock;
  let repo: LeagueApplicationRepository;
  let customQuerySpy: jest.SpyInstance;

  const lastQuery = () => customQuerySpy.mock.calls.at(-1)![0] as string;

  beforeEach(() => {
    db = new DbMock();
    repo = new LeagueApplicationRepository(db);
    customQuerySpy = jest.spyOn(db, "customQuery");
  });

  afterEach(() => jest.restoreAllMocks());

  it("maps a form and its questions", async () => {
    customQuerySpy.mockResolvedValue({
      league_application_forms_by_pk: {
        id: "form-uuid",
        name: "S16",
        locked_at: null,
        questions: [
          {
            id: "q1",
            position: 0,
            key: "why",
            section: "team",
            type: "text",
            label: "Why?",
            help: null,
            required: true,
            max_length: 500,
            options: null,
            show_if: null,
          },
        ],
      },
    });

    expect(await repo.getForm("form-uuid")).toEqual({
      id: "form-uuid",
      name: "S16",
      lockedAt: null,
      questions: [
        {
          id: "q1",
          position: 0,
          key: "why",
          section: "team",
          type: "text",
          label: "Why?",
          help: null,
          required: true,
          maxLength: 500,
          options: null,
          showIf: null,
        },
      ],
    });
    expect(lastQuery()).toContain(
      'league_application_forms_by_pk(id: "form-uuid")',
    );
  });

  it("returns null for a missing form", async () => {
    customQuerySpy.mockResolvedValue({ league_application_forms_by_pk: null });
    expect(await repo.getForm("nope")).toBeNull();
  });

  it("creates a form with its questions in position order", async () => {
    customQuerySpy.mockResolvedValue({
      insert_league_application_forms_one: { id: "new-form" },
    });

    expect(await repo.createForm("S16", "player-uuid", questionInputs)).toBe(
      "new-form",
    );
    const query = lastQuery();
    expect(query).toContain('name: "S16"');
    expect(query).toContain('created_by_player_id: "player-uuid"');
    expect(query).toContain('position: 0, key: "goals"');
    expect(query).toContain(
      'show_if: {questionKey: "goals", anyOf: ["highest_level"]}',
    );
    // Text questions have no options; choice questions have no max length.
    expect(query).toContain(
      'max_length: null, options: [{value: "highest_level"',
    );
    expect(query).toContain("max_length: 1000, options: null");
  });

  it("only replaces questions of an unlocked form nobody changed since", async () => {
    customQuerySpy.mockResolvedValue({
      update_league_application_forms: {
        returning: [{ updated_at: "2026-11-02T00:00:00+00:00" }],
      },
    });
    const updatedAt = await repo.replaceFormQuestions(
      "form-uuid",
      "S16",
      questionInputs,
      "2026-11-01T00:00:00.5+00:00",
    );

    const query = lastQuery();
    const unlocked = 'id: { _eq: "form-uuid" }, locked_at: { _is_null: true }';
    // The form update is the guard: it runs first, on the unchanged form,
    // and the delete only runs if it matched (updated_at is now "now").
    expect(query.indexOf("update_league_application_forms")).toBeLessThan(
      query.indexOf("delete_league_application_questions"),
    );
    expect(query.indexOf("delete_league_application_questions")).toBeLessThan(
      query.indexOf("insert_league_application_questions"),
    );
    expect(query).toContain(
      `where: { ${unlocked}, updated_at: { _eq: "2026-11-01T00:00:00.5+00:00" } }`,
    );
    expect(query).toContain(`delete_league_application_questions(
          where: { form: { ${unlocked}, updated_at: { _eq: "now" } } }`);
    expect(query).toContain('_set: { name: "S16", updated_at: "now" }');
    expect(query).toContain('form_id: "form-uuid"');
    expect(updatedAt).toBe("2026-11-02T00:00:00+00:00");
  });

  it("only updates answers nobody changed since, sending them back to pending", async () => {
    customQuerySpy.mockResolvedValue({
      claim: { affected_rows: 0, returning: [] },
    });

    expect(
      await repo.updateAnswers(
        "team-uuid",
        { why: "fun" },
        "2026-12-02T00:00:00.123456+00:00",
      ),
    ).toBeNull();
    expect(lastQuery()).not.toContain("review_status: { _eq");
    expect(lastQuery()).toContain('review_status: "pending"');
    expect(lastQuery()).toContain(
      'updated_at: { _eq: "2026-12-02T00:00:00.123456+00:00" }',
    );
    // A team that dropped since the service's read isn't edited.
    expect(lastQuery()).toContain(
      'league_team: { status: { _neq: "dropped" } }',
    );
    expect(lastQuery()).not.toContain("league_team_signup_history");
  });

  it("returns the new updated_at after an edit, recording history under it", async () => {
    customQuerySpy.mockResolvedValue({
      claim: {
        affected_rows: 1,
        returning: [{ updated_at: "2026-12-16T05:00:00.12+00:00" }],
      },
    });
    jest.spyOn(db, "insertPlayerIfNotExists").mockResolvedValue({
      id: "p1",
      discordId: "d1",
      displayName: "Player 1",
    } as never);

    const updatedAt = await repo.updateAnswers(
      "team-uuid",
      { why: "fun" },
      "2026-12-02",
      {
        source: "team_edit",
        changedBy: { id: "d1", displayName: "Player 1" },
        before: { answers: { why: "x" } },
        after: { answers: { why: "fun" } },
        changedFields: ["answers.why"],
        reviewStatusBefore: "accepted",
        reviewStatusAfter: "pending",
      },
    );
    // The stored value, as Hasura writes it, not the stamp sent.
    expect(updatedAt).toBe("2026-12-16T05:00:00.12+00:00");
    const stamp = /updated_at: "([^"]+)", review_status/.exec(lastQuery())![1];
    expect(stamp).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(lastQuery()).toContain(`application_updated_at: "${stamp}"`);
    expect(lastQuery()).toContain(
      "unclaimed: delete_league_team_signup_history",
    );
    expect(lastQuery()).toContain('changed_by_player_id: "p1"');
  });

  const playerRow = (
    n: string,
    division: string,
    lastTeam: string | null,
    elo: number | string | null = null,
  ) => ({
    apex_rank: "Masters",
    platform: "pc",
    prev_season_division: division,
    prev_season_team_name: lastTeam,
    player: {
      id: `p${n}`,
      discord_id: `d${n}`,
      display_name: `Player ${n}`,
      overstat_id: n === "3" ? null : `10${n}`,
      elo,
    },
  });

  it("maps an application with its team and season", async () => {
    customQuerySpy.mockResolvedValue({
      league_team_applications_by_pk: {
        team_id: "team-uuid",
        form_id: "form-uuid",
        form_updated_at: "2026-11-30T00:00:00Z",
        revisit_changed_by_player_id: "p9",
        answers: { why: "fun" },
        submitted_by_player_id: "p1",
        submitted_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-02T00:00:00Z",
        review_status: "pending",
        vesa_affinity_score: "7.5",
        review_notes: null,
        reviewed_by_player_id: null,
        reviewed_at: null,
        league_team: {
          team_name: "Night Owls",
          season_id: "season-uuid",
          league_season: {
            signup_end_date: "2026-12-20T00:00:00Z",
            signup_prio_end_date: "2026-12-15T00:00:00Z",
          },
          days_unable_to_play: "",
          comp_knowledge: "Two years of scrims",
          additional_comments: null,
          league_team_players: [
            playerRow("1", "Division2", "Old Owls", "1523.5"),
            playerRow("2", "Division4", null),
            playerRow("3", "None", null),
          ],
        },
      },
    });

    const application = await repo.getApplication("team-uuid");

    expect(application).toMatchObject({
      teamId: "team-uuid",
      vesaAffinityScore: 7.5,
      teamName: "Night Owls",
      signupEndDate: "2026-12-20T00:00:00Z",
      signupPrioEndDate: "2026-12-15T00:00:00Z",
      playerDiscordIds: ["d1", "d2", "d3"],
      teamNoDays: "",
      teamCompKnowledge: "Two years of scrims",
      additionalComments: "",
      returningPlayers: 2,
      averagePreviousDivision: 3,
      formUpdatedAt: "2026-11-30T00:00:00Z",
      revisitChangedByPlayerId: "p9",
    });
    expect(application?.players[1].elo).toBeNull();
    // The player's own, read now: not the copy saved on the signup.
    expect(lastQuery()).toMatch(/player \{[^}]*\belo\b[^}]*\}/);
    expect(lastQuery()).not.toMatch(/apex_rank[^{]*\belo\b/);
    expect(application?.players[0]).toEqual({
      playerId: "p1",
      discordId: "d1",
      name: "Player 1",
      rank: "Masters",
      platform: "pc",
      previousSeasonDivision: "Division2",
      previousSeasonTeamName: "Old Owls",
      overstatId: "101",
      elo: 1523.5,
    });
  });

  it("finds a player's applications by Discord ID", async () => {
    customQuerySpy.mockResolvedValue({ league_team_applications: [] });
    await repo.listPlayerApplications('d1"');

    expect(lastQuery()).toContain('discord_id: { _eq: "d1\\"" }');
    expect(lastQuery()).toContain("order_by: { submitted_at: desc }");
  });

  it("loads a season's comments together, without deleted ones or dropped teams", async () => {
    customQuerySpy.mockResolvedValue({
      league_application_comments: [
        {
          id: "c1",
          team_id: "t1",
          body: "Strong in scrims",
          created_at: "2026-12-05T00:00:00Z",
          deleted_at: null,
          author: { id: "p1", discord_id: "d1", display_name: "Alex" },
        },
      ],
    });

    expect(await repo.listSeasonComments('season"')).toEqual([
      {
        id: "c1",
        teamId: "t1",
        author: { playerId: "p1", discordId: "d1", name: "Alex" },
        body: "Strong in scrims",
        createdAt: "2026-12-05T00:00:00Z",
        deletedAt: null,
      },
    ]);
    expect(lastQuery()).toContain("deleted_at: { _is_null: true }");
    expect(lastQuery()).toContain(
      'league_team: { season_id: { _eq: "season\\"" }, status: { _neq: "dropped" } }',
    );
  });

  it("writes a review only on the answers and review the reviewer loaded", async () => {
    customQuerySpy.mockResolvedValue({
      claim: {
        returning: [
          {
            reviewed_at: "2026-12-05T00:00:00+00:00",
            updated_at: "2026-12-05T00:00:00.12+00:00",
          },
        ],
      },
    });
    const saved = await repo.setReview(
      "team-uuid",
      {
        reviewStatus: "accepted",
        vesaAffinityScore: 8,
        reviewNotes: null,
        revisitAfterPlacements: true,
      },
      "reviewer-uuid",
      {
        updatedAt: "2026-12-02T00:00:00+00:00",
        reviewedAt: null,
        revisitAfterPlacements: false,
      },
    );

    const query = lastQuery();
    expect(saved).toEqual({
      reviewedAt: "2026-12-05T00:00:00+00:00",
      updatedAt: "2026-12-05T00:00:00.12+00:00",
    });
    expect(query).toContain('review_status: "accepted"');
    expect(query).toContain("vesa_affinity_score: 8");
    expect(query).toContain("review_notes: null");
    expect(query).toContain('reviewed_by_player_id: "reviewer-uuid"');
    expect(query).toContain('updated_at: { _eq: "2026-12-02T00:00:00+00:00" }');
    expect(query).toContain("reviewed_at: { _is_null: true }");
    expect(query).toContain("revisit_after_placements: { _eq: false }");
    expect(query).toContain('league_team: { status: { _neq: "dropped" } }');
    expect(query).toContain("revisit_after_placements: true");
    // The review moves updated_at on, and a pending request with it.
    const stamp = /updated_at: "([^"]+)"\s*}/.exec(query)![1];
    expect(stamp).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(query.indexOf("claim:")).toBeLessThan(query.indexOf("requests:"));
    expect(query).toContain(
      'base_updated_at: { _eq: "2026-12-02T00:00:00+00:00" }',
    );
    expect(query).toContain(`base_updated_at: "${stamp}"`);
    expect(query).toContain(
      `league_team: { application: { updated_at: { _eq: "${stamp}" } } }`,
    );
  });

  it("matches an earlier review's time when re-reviewing", async () => {
    customQuerySpy.mockResolvedValue({ claim: { returning: [] } });
    expect(
      await repo.setReview(
        "team-uuid",
        {
          reviewStatus: "rejected",
          vesaAffinityScore: null,
          reviewNotes: null,
          revisitAfterPlacements: false,
        },
        "reviewer-uuid",
        {
          updatedAt: "u",
          reviewedAt: "2026-12-04T00:00:00+00:00",
          revisitAfterPlacements: false,
        },
      ),
    ).toBeNull();
    expect(lastQuery()).toContain(
      'reviewed_at: { _eq: "2026-12-04T00:00:00+00:00" }',
    );
  });

  it("reports a season that doesn't exist", async () => {
    customQuerySpy.mockResolvedValue({ update_league_seasons_by_pk: null });
    expect(await repo.setSeasonForm("nope", "form-uuid")).toBeNull();

    customQuerySpy.mockResolvedValue({
      update_league_seasons_by_pk: {
        id: "season-uuid",
        application_form_id: "form-uuid",
      },
    });
    expect(await repo.setSeasonForm("season-uuid", "form-uuid")).toEqual({
      seasonId: "season-uuid",
      applicationFormId: "form-uuid",
    });
  });

  it("changes the flag in one update that says who, only where it can change", async () => {
    customQuerySpy.mockResolvedValue({
      update_league_team_applications: { affected_rows: 1 },
    });
    await expect(
      repo.setRevisitFlag("team-uuid", true, "reviewer-uuid"),
    ).resolves.toBe(true);
    const query = lastQuery();
    const [where, set] = query.split("_set:");
    expect(where).toContain('review_status: { _eq: "pending" }');
    expect(where).toContain("revisit_after_placements: { _eq: false }");
    expect(where).toContain('league_team: { status: { _neq: "dropped" } }');
    expect(set).toContain("revisit_after_placements: true");
    expect(set).toContain('revisit_changed_by_player_id: "reviewer-uuid"');
    // The database writes the log entry.
    expect(query).not.toContain("review_log");
    // Teams can't see the flag, so it mustn't make their edits stale.
    expect(query).not.toContain("updated_at");
    expect(query).not.toContain("reviewed_at");

    customQuerySpy.mockResolvedValue({
      update_league_team_applications: { affected_rows: 0 },
    });
    await expect(
      repo.setRevisitFlag("team-uuid", false, "reviewer-uuid"),
    ).resolves.toBe(false);
  });

  it.each([
    [true, false, true],
    [false, false, false],
  ])(
    "records who changed the flag in a review only if it did (%s to %s)",
    async (before, after, recorded) => {
      customQuerySpy.mockResolvedValue({ claim: { returning: [] } });
      await repo.setReview(
        "team-uuid",
        {
          reviewStatus: "accepted",
          vesaAffinityScore: null,
          reviewNotes: null,
          revisitAfterPlacements: after,
        },
        "reviewer-uuid",
        { updatedAt: "u", reviewedAt: null, revisitAfterPlacements: before },
      );
      expect(
        lastQuery().includes('revisit_changed_by_player_id: "reviewer-uuid"'),
      ).toBe(recorded);
    },
  );

  it("reads the review log, with the backfilled first review", async () => {
    const row = {
      team_id: "team-uuid",
      action: "review",
      reviewer: { id: "p", discord_id: "d", display_name: "Alex" },
      created_at: "2026-12-05T00:00:00Z",
      status_before: null,
      status_after: "waitlisted",
      score_before: null,
      score_after: "6.5",
      notes_before: null,
      notes_after: "Maybe",
      revisit_before: null,
      revisit_after: false,
    };
    customQuerySpy.mockResolvedValue({
      league_application_review_log: [
        { ...row, id: "1" },
        {
          ...row,
          id: "2",
          status_before: "pending",
          status_after: "accepted",
          score_before: "6.5",
          notes_before: "Maybe",
          notes_after: "Yes",
          revisit_before: true,
        },
        {
          ...row,
          id: "3",
          action: "flag",
          status_after: null,
          revisit_after: true,
        },
      ],
    });
    const [first, second, flag] = await repo.listReviewLog("team-uuid");
    expect(first).toMatchObject({
      action: "review",
      reviewer: { name: "Alex" },
      before: null,
      after: { reviewStatus: "waitlisted", vesaAffinityScore: 6.5 },
    });
    expect(second).toMatchObject({
      before: { reviewNotes: "Maybe", revisitAfterPlacements: true },
      after: { reviewNotes: "Yes", revisitAfterPlacements: false },
    });
    expect(flag).toMatchObject({
      action: "flag",
      revisitAfterPlacements: true,
    });
  });

  it("wipes a comment's text, only for its author and only once", async () => {
    customQuerySpy.mockResolvedValue({
      update_league_application_comments: { returning: [] },
    });
    await expect(repo.deleteComment("c1", "p1")).resolves.toBeNull();
    expect(lastQuery()).toContain('author_player_id: { _eq: "p1" }');
    expect(lastQuery()).toContain("deleted_at: { _is_null: true }");
    expect(lastQuery()).toContain('_set: { body: null, deleted_at: "now" }');
  });
});
