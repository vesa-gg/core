import { LobbyBoardRepository } from "../../src/repositories/lobby-board.repository";
import { DbMock } from "../mocks/db.mock";

describe("LobbyBoardRepository", () => {
  let db: DbMock;
  let repo: LobbyBoardRepository;
  let customQuerySpy: jest.SpyInstance;

  const lastQuery = () => customQuerySpy.mock.calls.at(-1)![0] as string;
  const actor = { discordId: "123", name: 'Al "the" Admin' };
  const now = new Date("2026-12-16T05:00:00Z");

  beforeEach(() => {
    db = new DbMock();
    repo = new LobbyBoardRepository(db);
    customQuerySpy = jest.spyOn(db, "customQuery");
  });

  afterEach(() => jest.restoreAllMocks());

  it("maps teams with ELO, review and eligibility", async () => {
    customQuerySpy.mockResolvedValue({
      league_teams: [
        {
          id: "t1",
          team_name: "Alpha",
          status: "pending",
          submitted_at: "2026-12-01T00:00:00Z",
          application: {
            review_status: "accepted",
            vesa_affinity_score: "8.5",
          },
          league_team_players: [
            {
              slot: 1,
              elo: 1500,
              apex_rank: "Master",
              platform: "PC",
              prev_season_division: "Div 1",
              player: {
                id: "p1",
                display_name: "One",
                discord_id: "d1",
                elo: 1700,
              },
            },
            {
              slot: 2,
              elo: null,
              apex_rank: "Diamond",
              platform: "PC",
              prev_season_division: "Div 2",
              player: {
                id: "p2",
                display_name: "Two",
                discord_id: "d2",
                elo: "1200",
              },
            },
            {
              slot: 3,
              elo: null,
              apex_rank: "Gold",
              platform: "PSN",
              prev_season_division: "N/A",
              player: {
                id: "p3",
                display_name: "Three",
                discord_id: "d3",
                elo: null,
              },
            },
          ],
        },
        {
          id: "t2",
          team_name: "Bravo",
          status: "pending",
          submitted_at: "2026-12-02T00:00:00Z",
          application: {
            review_status: "waitlisted",
            vesa_affinity_score: null,
          },
          league_team_players: [],
        },
        {
          id: "t3",
          team_name: "Charlie",
          status: "dropped",
          submitted_at: "2026-12-03T00:00:00Z",
          application: null,
          league_team_players: [],
        },
      ],
    });

    const teams = await repo.getTeams("s1", true);
    expect(teams[0]).toMatchObject({
      teamId: "t1",
      reviewStatus: "accepted",
      affinityScore: 8.5,
      eligible: true,
      // Signup ELO first, then the player's own; scaled up from two known.
      combinedElo: 4050,
      eloKnown: 2,
    });
    expect(teams[0].players.map((p) => p.elo)).toEqual([1500, 1200, null]);
    expect(teams[1].eligible).toBe(false);
    expect(teams[2].eligible).toBe(false);

    customQuerySpy.mockResolvedValue({
      league_teams: [
        {
          id: "t2",
          team_name: "Bravo",
          status: "pending",
          submitted_at: "x",
          application: null,
          league_team_players: [],
        },
      ],
    });
    // A season without a form takes every team that hasn't dropped.
    expect((await repo.getTeams("s1", false))[0].eligible).toBe(true);
  });

  it("escapes names in a move and saves it as one mutation", async () => {
    customQuerySpy.mockResolvedValue({ log: { id: "log-1" } });
    const id = await repo.writeMove(
      "s1",
      actor,
      now,
      {
        upserts: [{ teamId: "t1", lobby: 2, rank: 1536 }],
        removeTeamId: null,
        releaseTeamId: "t1",
      },
      {
        action: "move",
        teamId: "t1",
        teamName: 'Team "Quotes"',
        fromLobby: 1,
        toLobby: 2,
        toRank: 1536,
      },
    );
    expect(id).toBe("log-1");
    expect(customQuerySpy).toHaveBeenCalledTimes(1);
    const query = lastQuery();
    expect(query).toContain("insert_league_lobby_placements(");
    expect(query).toContain('placed_by_name: "Al \\"the\\" Admin"');
    expect(query).toContain('team_name: "Team \\"Quotes\\""');
    expect(query).toContain("release: delete_league_lobby_claims(");
    expect(query).not.toContain("remove:");
  });

  it("deletes the placement when a team goes back to unsorted", async () => {
    customQuerySpy.mockResolvedValue({ log: { id: "log-2" } });
    await repo.writeMove(
      "s1",
      actor,
      now,
      { upserts: [], removeTeamId: "t1", releaseTeamId: "t1" },
      { action: "move", teamId: "t1" },
    );
    expect(lastQuery()).toContain("remove: delete_league_lobby_placements(");
    expect(lastQuery()).not.toContain("upsert:");
  });

  it("only takes a claim that has lapsed or is the actor's own", async () => {
    customQuerySpy.mockResolvedValueOnce({
      insert_league_lobby_claims_one: null,
    });
    customQuerySpy.mockResolvedValueOnce({
      league_lobby_claims_by_pk: {
        team_id: "t1",
        claimed_by_discord_id: "999",
        claimed_by_name: "Other",
        expires_at: "2026-12-16T05:00:20Z",
      },
    });
    const claim = await repo.claimTeam(
      "s1",
      "t1",
      actor,
      now,
      new Date("2026-12-16T05:00:30Z"),
    );
    expect(claim.claimedByName).toBe("Other");
    const upsert = customQuerySpy.mock.calls[0][0] as string;
    expect(upsert).toContain(
      'expires_at: { _lte: "2026-12-16T05:00:00.000Z" }',
    );
    expect(upsert).toContain('claimed_by_discord_id: { _eq: "123" }');
  });

  it("says whether a release dropped a claim", async () => {
    customQuerySpy.mockResolvedValue({
      delete_league_lobby_claims: { affected_rows: 0 },
    });
    expect(await repo.releaseClaim("t1", "123")).toBe(false);
    customQuerySpy.mockResolvedValue({
      delete_league_lobby_claims: { affected_rows: 1 },
    });
    expect(await repo.releaseClaim("t1", "123")).toBe(true);
  });

  it("changes status only from the expected one", async () => {
    customQuerySpy.mockResolvedValueOnce({ board: { affected_rows: 0 } });
    expect(
      await repo.setStatus("s1", actor, now, "draft", "published", {
        action: "publish",
      }),
    ).toBe(false);
    expect(customQuerySpy).toHaveBeenCalledTimes(1);
    expect(lastQuery()).toContain('status: { _eq: "draft" }');

    customQuerySpy.mockResolvedValueOnce({ board: { affected_rows: 1 } });
    customQuerySpy.mockResolvedValueOnce({ log: { id: "x" } });
    expect(
      await repo.setStatus("s1", actor, now, "draft", "published", {
        action: "publish",
      }),
    ).toBe(true);
    expect(lastQuery()).toContain("insert_league_lobby_board_log_one");
  });
});
