import {
  LOBBY_BOARD_TEAMS_SUBSCRIPTION,
  LobbyBoardRepository,
  toLobbyBoardLive,
  toLobbyBoardSeasonTeams,
} from "../../src/repositories/lobby-board.repository";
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

  const player = (
    id: string,
    division = "None",
    elo: number | string | null = null,
  ) => ({
    apex_rank: "Master",
    platform: "PC",
    prev_season_division: division,
    prev_season_team_name: division === "None" ? null : `Old ${id}`,
    player: {
      id: `p-${id}`,
      display_name: id.toUpperCase(),
      discord_id: id,
      overstat_id: `os-${id}`,
      elo,
    },
  });

  const application = (review_status: string, overrides: object = {}) => ({
    submitted_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    review_status,
    vesa_affinity_score: null,
    revisit_after_placements: false,
    reviewed_at: null,
    reviewed_by: null,
    posted: { aggregate: { count: 0 } },
    comments_aggregate: {
      aggregate: { max: { created_at: null, deleted_at: null } },
    },
    ...overrides,
  });

  const seasonTeam = (
    id: string,
    review: object | null,
    players: object[] = [],
    overrides: object = {},
  ) => ({
    id,
    team_name: `Team ${id}`,
    status: "pending",
    submitted_at: "2026-12-01T00:00:00Z",
    days_unable_to_play: "Open schedule",
    comp_knowledge: "",
    additional_comments: null,
    league_season: {
      signup_prio_end_date: "2026-12-15T00:00:00Z",
      start_date: "2026-12-20T00:00:00Z",
    },
    league_signup_edit_requests: [],
    league_team_signup_history: [],
    application: review,
    league_team_players: players,
    ...overrides,
  });

  const season = (teams: object[], overrides: object = {}) => ({
    league_seasons_by_pk: {
      name: "S16",
      application_form_id: "form-1",
      lobby_boards: [],
      league_teams: teams,
      ...overrides,
    },
  });

  it("maps the season's teams with ELO and review status", async () => {
    const teams = [
      seasonTeam(
        "t1",
        application("accepted", { vesa_affinity_score: "8.5" }),
        [
          player("one", "Division1", 1700),
          player("two", "Division4", "1200"),
          player("three"),
        ],
      ),
      seasonTeam("t2", application("waitlisted")),
      seasonTeam("t3", null, [], { status: "dropped" }),
    ];
    customQuerySpy.mockResolvedValue(season(teams));

    const view = (await repo.getSeasonTeams("s1"))!;
    expect(lastQuery()).toContain('league_seasons_by_pk(id: "s1")');
    expect(view).toMatchObject({ seasonName: "S16", takesApplications: true });
    expect(view.teams[0]).toMatchObject({
      teamId: "t1",
      reviewStatus: "accepted",
      affinityScore: 8.5,
      // Scaled up from the two players' ELO that's known.
      combinedElo: 4350,
      eloKnown: 2,
      averagePreviousDivision: 2.5,
      returningPlayers: 2,
    });
    // Nobody on it to average.
    expect(view.teams[1]).toMatchObject({
      reviewStatus: "waitlisted",
      averagePreviousDivision: null,
      returningPlayers: 0,
    });
    expect(view.teams[0].players.map((p) => p.elo)).toEqual([1700, 1200, null]);
    // Current ELO only: the one saved at signup isn't even read.
    expect(lastQuery()).toContain("slot apex_rank");
    expect(view.teams[2]).toMatchObject({
      teamStatus: "dropped",
      reviewStatus: null,
      review: null,
    });

    // A season without a form has no review details.
    customQuerySpy.mockResolvedValue(
      season(teams, { application_form_id: null }),
    );
    const formless = (await repo.getSeasonTeams("s1"))!;
    expect(formless.takesApplications).toBe(false);
    expect(formless.teams[0]).toMatchObject({
      reviewStatus: null,
      affinityScore: null,
      review: null,
    });

    customQuerySpy.mockResolvedValue({ league_seasons_by_pk: null });
    expect(await repo.getSeasonTeams("nope")).toBeNull();
  });

  it("maps a team's signup and review details", () => {
    const { teams } = toLobbyBoardSeasonTeams(
      season([
        seasonTeam(
          "t1",
          application("pending", {
            reviewed_at: "2026-12-02T00:00:00Z",
            reviewed_by: { id: "p", discord_id: "d", display_name: "Alex" },
            revisit_after_placements: true,
            posted: { aggregate: { count: 2 } },
          }),
          [player("one", "Division1")],
          {
            days_unable_to_play: "No Tuesdays",
            comp_knowledge: "Two seasons",
            additional_comments: "Hi",
            league_signup_edit_requests: [{ id: "req-1" }],
            league_team_signup_history: [
              { changed_at: "2026-12-03T00:00:00Z", source: "team_edit" },
            ],
          },
        ),
        seasonTeam("t2", null),
      ]),
    );
    expect(teams[0]).toMatchObject({
      teamNoDays: "No Tuesdays",
      teamCompKnowledge: "Two seasons",
      additionalComments: "Hi",
      players: [{ prevSeasonTeamName: "Old one", overstatId: "os-one" }],
      review: {
        reviewedAt: "2026-12-02T00:00:00Z",
        reviewedBy: { name: "Alex" },
        changedSinceReview: true,
        revisitAfterPlacements: true,
        openRequestId: "req-1",
        commentCount: 2,
      },
    });
    // A blank comment, and no application.
    expect(teams[1]).toMatchObject({ additionalComments: "", review: null });
  });

  it("counts only teams that haven't dropped for players on two teams", () => {
    const { teams } = toLobbyBoardSeasonTeams(
      season([
        seasonTeam("t1", application("accepted"), [player("one")]),
        seasonTeam("t2", application("accepted"), [player("one")], {
          status: "dropped",
        }),
        seasonTeam("t3", application("accepted"), [player("two")]),
        seasonTeam("t4", application("pending"), [player("two")]),
      ]),
    );
    expect(
      teams.map((team) =>
        team.review!.playersOnOtherTeams.map((other) => other.team.teamName),
      ),
    ).toEqual([[], [], ["Team t4"], ["Team t3"]]);
  });

  it("gives each team its lobby in every published round, in round order", () => {
    const placed = (team_id: string, number: number) => ({
      team_id,
      lobby_id: `l${number}`,
      lobby_name: `Lobby ${number}`,
      division: `Division${number}`,
    });
    const round = (id: string, number: number | null, teams?: object[]) => ({
      id,
      round: 1,
      kind: number === null ? "divisions" : "placement",
      match_day_id: null,
      match_day: number === null ? null : { number },
      status: "draft",
      publications: teams ? [{ teams }] : [],
    });
    const { teams } = toLobbyBoardSeasonTeams(
      season([seasonTeam("t1", null), seasonTeam("t2", null)], {
        lobby_boards: [
          round("b1", 1, [placed("t1", 2), placed("t2", 1)]),
          round("b2", 2, [placed("t1", 1)]),
          round("b3", null),
        ],
      }),
    );
    expect(
      teams.map((team) =>
        team.publishedLobbies.map((lobby) => [lobby.boardId, lobby.lobbyName]),
      ),
    ).toEqual([
      [
        ["b1", "Lobby 2"],
        ["b2", "Lobby 1"],
      ],
      [["b1", "Lobby 1"]],
    ]);
    expect(teams[0].publishedLobbies[0]).toEqual({
      boardId: "b1",
      kind: "placement",
      label: "Placement Day 1",
      lobbyId: "l2",
      lobbyName: "Lobby 2",
      division: "Division2",
    });
  });

  it("leaves answers, notes and comments out of what it sends live", () => {
    expect(LOBBY_BOARD_TEAMS_SUBSCRIPTION).not.toMatch(
      /\banswers\b|review_notes|\bbody\b/,
    );
  });

  it("maps a live board, with the round's name from the schedule", () => {
    const round = {
      id: "b1",
      round: 1,
      kind: "placement",
      match_day_id: "day-1",
      match_day: { number: 1 },
      status: "published",
    };
    const board = toLobbyBoardLive({
      league_lobby_boards_by_pk: {
        ...round,
        season_id: "s1",
        published_at: "2026-12-16T05:00:00Z",
        published_by_name: "Al",
        updated_at: "2026-12-16T05:00:00Z",
        lobbies: [
          { id: "l2", rank: 2, name: "Lobby 2", division: "Division2" },
          { id: "l1", rank: 1, name: "Lobby 1", division: "Division1" },
        ],
        placements: [
          {
            team_id: "t1",
            lobby_id: "l1",
            rank: 1024,
            placed_by_name: "Al",
            updated_at: "x",
          },
        ],
        claims: [],
        league_season: {
          lobby_boards: [round],
          match_days: [
            { id: "day-1", number: 1 },
            { id: "day-2", number: 2 },
          ],
        },
        log: [],
      },
    });
    expect(board).toMatchObject({
      boardId: "b1",
      label: "Placement Day 1",
      status: "published",
      nextRound: { matchDayId: "day-2", label: "Placement Day 2" },
      placements: [{ teamId: "t1", lobbyId: "l1" }],
    });
    expect(board.lobbies.map((l) => l.lobbyId)).toEqual(["l1", "l2"]);
    expect(() => toLobbyBoardLive({ league_lobby_boards_by_pk: null })).toThrow(
      "No such lobby board",
    );
  });

  const board = {
    boardId: "b1",
    seasonId: "s1",
    round: 1,
    kind: "placement",
    matchDayId: "d1",
    status: "draft",
    updatedAt: "2026-12-16T05:00:00.123456+00:00",
  } as const;
  /** Hasura's answer when the board no longer matches. */
  const changed = new Error(
    'Graph ql error: cannot proceed to insert object relation "board" since insert to table "league_lobby_boards" affects zero rows',
  );

  it("escapes names in a move and saves it as one mutation", async () => {
    customQuerySpy.mockResolvedValue({ log: { id: "log-1" } });
    const id = await repo.writeMove(
      board,
      actor,
      now,
      {
        upserts: [{ teamId: "t1", lobbyId: "l2", rank: 1536 }],
        removeTeamId: null,
        releaseTeamId: "t1",
      },
      {
        action: "move",
        teamId: "t1",
        teamName: 'Team "Quotes"',
        fromLobbyId: "l1",
        fromLobbyName: "Lobby 1",
        toLobbyId: "l2",
        toLobbyName: 'The "good" one',
        toRank: 1536,
      },
    );
    expect(id).toBe("log-1");
    expect(customQuerySpy).toHaveBeenCalledTimes(1);
    const query = lastQuery();
    expect(query).toContain("insert_league_lobby_placements(");
    expect(query).toContain('placed_by_name: "Al \\"the\\" Admin"');
    expect(query).toContain('team_name: "Team \\"Quotes\\""');
    expect(query).toContain('to_lobby_name: "The \\"good\\" one"');
    expect(query).toContain("release: delete_league_lobby_claims(");
    expect(query).not.toContain("remove:");
  });

  it("moves a team only on the board it read, with nobody else holding the team", async () => {
    customQuerySpy.mockRejectedValue(changed);
    const id = await repo.writeMove(
      board,
      actor,
      now,
      { upserts: [], removeTeamId: "t1", releaseTeamId: "t1" },
      { action: "move", teamId: "t1" },
    );
    expect(id).toBeNull();
    const where = lastQuery().split("where: { updated_at")[1];
    expect(where).toContain('_eq: "2026-12-16T05:00:00.123456+00:00"');
    expect(where).toMatch(/_not: \{ claims: \{\s*team_id: \{ _eq: "t1" \}/);
    expect(where).toContain(
      `claimed_by_discord_id: { _neq: "${actor.discordId}" }`,
    );
    expect(where).toContain(`expires_at: { _gt: "${now.toISOString()}" }`);
  });

  it("deletes the placement when a team goes back to unsorted", async () => {
    customQuerySpy.mockResolvedValue({ log: { id: "log-2" } });
    await repo.writeMove(
      board,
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
    expect(await repo.releaseClaim("b1", "t1", "123")).toBe(false);
    customQuerySpy.mockResolvedValue({
      delete_league_lobby_claims: { affected_rows: 1 },
    });
    expect(await repo.releaseClaim("b1", "t1", "123")).toBe(true);
  });

  it("makes a round with its lobbies, placements and log in one mutation", async () => {
    const round = {
      seasonId: "s1",
      round: 2,
      kind: "placement" as const,
      matchDayId: "day-2",
      lobbies: [
        {
          rank: 1024,
          name: "Lobby 1",
          division: "Division1" as const,
          teams: [{ teamId: "t1", rank: 1024 }],
        },
      ],
    };
    const create = () =>
      repo.createRound(round, actor, now, {
        action: "round",
        details: { round: 2 },
      });
    customQuerySpy.mockResolvedValue({ board: { id: "b2" } });
    expect(await create()).toBe("b2");
    expect(customQuerySpy).toHaveBeenCalledTimes(1);
    const query = lastQuery();
    expect(query).toContain('match_day_id: "day-2"');
    // No ids: the database makes them, and nests the teams in their lobby.
    expect(query).toContain('lobbies: {data: [{rank: 1024, name: "Lobby 1"');
    expect(query).toContain('log: {data: [{action: "round"');
    expect(query).toContain('placements: {data: [{team_id: "t1", rank: 1024');

    for (const constraint of [
      "league_lobby_boards_season_id_round_key",
      "league_lobby_boards_match_day_id_key",
      "league_lobby_boards_one_divisions_round",
    ]) {
      customQuerySpy.mockRejectedValue(
        new Error(`Graph ql error: Uniqueness violation "${constraint}"`),
      );
      expect(await create()).toBeNull();
    }
    customQuerySpy.mockRejectedValue(new Error("Graph ql error: timeout"));
    await expect(create()).rejects.toThrow("timeout");
  });

  it("seeds only the board it read, with nobody holding a team, and takes no team off it", async () => {
    const seed = () =>
      repo.writeSeed(
        board,
        actor,
        now,
        [{ teamId: "t1", lobbyId: "l1", rank: 1024 }],
        { action: "seed" },
      );
    customQuerySpy.mockResolvedValue({ log: { id: "log-1" } });
    expect(await seed()).toBe(true);
    expect(customQuerySpy).toHaveBeenCalledTimes(1);
    expect(lastQuery()).toContain("upsert: insert_league_lobby_placements(");
    expect(lastQuery()).toContain("update_columns: [updated_at]");
    expect(lastQuery()).toContain(
      'updated_at: { _eq: "2026-12-16T05:00:00.123456+00:00" }',
    );
    expect(lastQuery()).toMatch(
      /_not: \{ claims: \{\s*claimed_by_discord_id: \{ _neq/,
    );
    expect(lastQuery()).not.toContain("delete_");

    customQuerySpy.mockRejectedValue(changed);
    expect(await seed()).toBe(false);
  });

  it("saves and removes lobbies in one mutation, on that board only", async () => {
    customQuerySpy.mockResolvedValue({
      add: {
        returning: [
          { id: "l3", rank: 1.5, name: 'The "3"', division: "Division2" },
        ],
      },
    });
    const write = () =>
      repo.writeLobbies(
        board,
        actor,
        now,
        {
          add: [
            {
              rank: 1.5,
              name: 'The "3"',
              division: "Division2",
            },
          ],
          edit: [{ lobbyId: "l1", division: "Division3" }],
          removeIds: ["l2"],
        },
        { action: "lobbies" },
      );
    expect(await write()).toEqual([
      { lobbyId: "l3", rank: 1.5, name: 'The "3"', division: "Division2" },
    ]);
    expect(customQuerySpy).toHaveBeenCalledTimes(1);
    expect(lastQuery()).toContain('name: "The \\"3\\""');
    expect(lastQuery()).toContain('id: { _in: ["l2"] }');
    expect(lastQuery()).toContain('board_id: { _eq: "b1" }');
    // Only the field that changed.
    expect(lastQuery()).toContain('_set: {division: "Division3"}');

    expect(lastQuery()).toContain('updated_at: { _eq: "2026-12-16T05');

    customQuerySpy.mockRejectedValue(changed);
    expect(await write()).toBeNull();
  });

  describe("getTeamDivision", () => {
    const board = (
      number: number | null,
      ...teams: { lobby_name: string; division: string }[][]
    ) => ({
      kind: number === null ? "divisions" : "placement",
      match_day: number === null ? null : { number },
      publications: teams.map((list, i) => ({
        published_at: `publish-${i}`,
        teams: list,
      })),
    });
    const read = (...boards: ReturnType<typeof board>[]) => {
      customQuerySpy.mockResolvedValue({
        league_teams_by_pk: { league_season: { lobby_boards: boards } },
      });
      return repo.getTeamDivision("t1");
    };
    const lobby2 = { lobby_name: "Lobby 1.5b", division: "Division2" };

    it("is the lobby's division in the latest published round", async () => {
      expect(
        await read(
          board(null, [{ lobby_name: "Division 3", division: "Division3" }]),
          board(1, [lobby2]),
        ),
      ).toEqual({
        division: "Division3",
        lobbyName: "Division 3",
        kind: "divisions",
        roundLabel: "Final divisions",
        publishedAt: "publish-0",
      });
      // By round order, the final divisions first, not by when it started.
      expect(customQuerySpy.mock.calls[0][0]).toContain(
        "order_by: { match_day: { number: desc_nulls_first } }",
      );
    });

    it("passes over rounds not published yet, or without the team", async () => {
      expect(await read(board(3), board(2, []), board(1, [lobby2]))).toEqual({
        division: "Division2",
        lobbyName: "Lobby 1.5b",
        kind: "placement",
        roundLabel: "Placement Day 1",
        publishedAt: "publish-0",
      });
    });

    it("is null for a team in no record, and for no such team", async () => {
      expect(await read(board(1, []))).toBeNull();
      customQuerySpy.mockResolvedValue({ league_teams_by_pk: null });
      expect(await repo.getTeamDivision("nope")).toBeNull();
    });
  });

  it("says a team has been placed when any record has it", async () => {
    customQuerySpy.mockResolvedValue({ league_lobby_publication_teams: [] });
    expect(await repo.hasBeenPlaced("t1")).toBe(false);
    customQuerySpy.mockResolvedValue({
      league_lobby_publication_teams: [{ team_id: "t1" }],
    });
    expect(await repo.hasBeenPlaced("t1")).toBe(true);
  });

  it("changes status with its log entry in one mutation, only from the status read", async () => {
    const publish = () =>
      repo.setStatus(board, actor, now, "published", { action: "publish" });
    customQuerySpy.mockResolvedValueOnce({ log: { id: "log-1" } });
    expect(await publish()).toBe(true);
    expect(customQuerySpy).toHaveBeenCalledTimes(1);
    expect(lastQuery()).toContain('status: { _eq: "draft" }');
    expect(lastQuery()).toContain("log: insert_league_lobby_board_log_one(");
    expect(lastQuery()).toContain('action: "publish"');

    customQuerySpy.mockRejectedValueOnce(changed);
    expect(await publish()).toBe(false);
    customQuerySpy.mockRejectedValueOnce(new Error("fetch failed"));
    await expect(publish()).rejects.toThrow("fetch failed");
  });
});
