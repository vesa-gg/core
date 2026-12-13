import { DbMock } from "../mocks/db.mock";
import { DB } from "../../src/db/db";
import { LeagueTeamPlayerInsert } from "../../src/db/table.interfaces";

describe("DB.insertLeagueSignup", () => {
  let db: DbMock;
  let customQuerySpy: jest.SpyInstance;

  const team = {
    teamName: "Night Owls",
    daysUnableToPlay: "Sundays",
    compKnowledge: "Lots",
    additionalComments: null,
  };
  const players = [1, 2, 3].map((slot) => ({
    playerId: `p${slot}`,
    slot,
    apexRank: "Gold",
    platform: "pc",
    prevSeasonDivision: "None",
    prevSeasonTeamName: null,
    elo: null,
  })) as unknown as LeagueTeamPlayerInsert[];

  // DbMock stubs insertLeagueSignup; test DB's real one against its customQuery.
  const insert = (...args: Parameters<DB["insertLeagueSignup"]>) =>
    DB.prototype.insertLeagueSignup.apply(db, args);

  beforeEach(() => {
    db = new DbMock();
    customQuerySpy = jest
      .spyOn(db, "customQuery")
      .mockResolvedValueOnce({ insert_league_teams_one: { id: "team-uuid" } })
      .mockResolvedValueOnce({
        league_teams_aggregate: { aggregate: { count: 4 } },
      });
  });

  afterEach(() => jest.restoreAllMocks());

  it("saves the team, players and application in one request", async () => {
    const result = await insert("season-uuid", team, players, {
      formId: "form-uuid",
      formUpdatedAt: "2026-11-01T00:00:00.123456+00:00",
      answers: { why: "fun" },
      submittedByPlayerId: "p2",
    });

    const mutation = customQuerySpy.mock.calls[0][0] as string;
    expect(mutation).toContain("insert_league_teams_one");
    // Players and application are nested in the team, so Postgres makes the
    // team id and Hasura fills it in.
    expect(mutation).toContain('league_team_players: {data: [{player_id: "p1"');
    expect(mutation).toContain(
      'application: {data: {form_id: "form-uuid", form_updated_at: "2026-11-01T00:00:00.123456+00:00", answers: {why: "fun"}, submitted_by_player_id: "p2"}}',
    );
    expect(mutation).not.toContain("team_id");
    expect(mutation).not.toMatch(/\bid: "/);
    expect(mutation).toMatch(
      /update_league_application_forms\(\s*where: \{ id: \{ _eq: "form-uuid" \}, locked_at: \{ _is_null: true \} \}\s*_set: \{ locked_at: "now" \}/,
    );
    expect(result).toEqual({ teamId: "team-uuid", signupNumber: 4 });
  });

  it("leaves the application out when there is none", async () => {
    await insert("season-uuid", team, players);

    const mutation = customQuerySpy.mock.calls[0][0] as string;
    expect(mutation).toContain("league_team_players: {data:");
    expect(mutation).not.toContain("application:");
    expect(mutation).not.toContain("update_league_application_forms");
  });

  it("escapes free text so it can't change the query", async () => {
    const attack = '"} ) { delete_players(where: {}) { affected_rows } } #';
    await insert("season-uuid", { ...team, teamName: attack }, players, {
      formId: "form-uuid",
      formUpdatedAt: "2026-11-01T00:00:00.123456+00:00",
      answers: { why: attack },
      submittedByPlayerId: "p1",
    });

    const mutation = customQuerySpy.mock.calls[0][0] as string;
    expect(mutation).toContain(`team_name: ${JSON.stringify(attack)}`);
    expect(mutation).toContain(`answers: {why: ${JSON.stringify(attack)}}`);
    expect(mutation).not.toContain(`"${attack}"`);
  });
});
