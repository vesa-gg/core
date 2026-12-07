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

  it("escapes free text so it can't change the query", async () => {
    customQuerySpy.mockResolvedValue({});
    const attack = '"} ) { delete_players(where: {}) { affected_rows } } #';

    await repo.insertApplication(
      "team-uuid",
      "form-uuid",
      { why: attack },
      "p1",
    );

    expect(lastQuery()).toContain(`answers: {why: ${JSON.stringify(attack)}}`);
    expect(lastQuery()).not.toContain(`why: "${attack}"`);
  });

  it("locks the form in the same request that stores the application", async () => {
    customQuerySpy.mockResolvedValue({});
    await repo.insertApplication(
      "team-uuid",
      "form-uuid",
      { why: "fun" },
      "p1",
    );

    const query = lastQuery();
    expect(query).toContain("insert_league_team_applications_one");
    expect(query).toContain('submitted_by_player_id: "p1"');
    expect(query).toMatch(
      /update_league_application_forms\(\s*where: \{ id: \{ _eq: "form-uuid" \}, locked_at: \{ _is_null: true \} \}\s*_set: \{ locked_at: "now" \}/,
    );
  });

  it("only replaces questions of an unlocked form", async () => {
    customQuerySpy.mockResolvedValue({});
    await repo.replaceFormQuestions("form-uuid", "S16", questionInputs);

    const query = lastQuery();
    expect(query).toContain("form: { locked_at: { _is_null: true } }");
    expect(query).toContain('form_id: "form-uuid"');
  });

  it("only updates answers of a pending application", async () => {
    customQuerySpy.mockResolvedValue({
      update_league_team_applications: { affected_rows: 0 },
    });

    expect(await repo.updateAnswers("team-uuid", { why: "fun" })).toBe(false);
    expect(lastQuery()).toContain('review_status: { _eq: "pending" }');
  });

  it("maps an application with its team and season", async () => {
    customQuerySpy.mockResolvedValue({
      league_team_applications_by_pk: {
        team_id: "team-uuid",
        form_id: "form-uuid",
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
          league_season: { signup_end_date: "2026-12-20T00:00:00Z" },
          league_team_players: [
            { player: { discord_id: "d1" } },
            { player: { discord_id: "d2" } },
            { player: { discord_id: "d3" } },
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
      playerDiscordIds: ["d1", "d2", "d3"],
    });
  });

  it("finds a player's applications by Discord ID", async () => {
    customQuerySpy.mockResolvedValue({ league_team_applications: [] });
    await repo.listPlayerApplications('d1"');

    expect(lastQuery()).toContain('discord_id: { _eq: "d1\\"" }');
    expect(lastQuery()).toContain("order_by: { submitted_at: desc }");
  });

  it("writes a review", async () => {
    customQuerySpy.mockResolvedValue({});
    await repo.setReview(
      "team-uuid",
      { reviewStatus: "accepted", vesaAffinityScore: 8, reviewNotes: null },
      "reviewer-uuid",
    );

    const query = lastQuery();
    expect(query).toContain('review_status: "accepted"');
    expect(query).toContain("vesa_affinity_score: 8");
    expect(query).toContain("review_notes: null");
    expect(query).toContain('reviewed_by_player_id: "reviewer-uuid"');
  });
});
