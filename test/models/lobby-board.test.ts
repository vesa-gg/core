import { LEAGUE_DIVISIONS } from "../../src/models/league-schedule";
import {
  BoardLobby,
  combinedElo,
  copiedLobbyName,
  defaultDivision,
  defaultLobbyName,
  earlierLobbies,
  isPlaceable,
  LobbyBoardTeam,
  LobbyRound,
  lobbyOrder,
  MIN_RANK_GAP,
  nextLobbyRound,
  placeInLobby,
  PublishedLobby,
  RANK_STEP,
  rankBetween,
  roundLabel,
  seedByElo,
  seedByPreviousDivision,
  sortLobbies,
  suggestedLobbyCount,
  teamList,
} from "../../src/models/lobby-board";

const team = (
  teamId: string,
  elo: number | null,
  overrides: Partial<LobbyBoardTeam> = {},
): LobbyBoardTeam => ({
  teamId,
  teamName: teamId.toUpperCase(),
  teamStatus: "pending",
  reviewStatus: "accepted",
  affinityScore: null,
  combinedElo: elo,
  eloKnown: elo === null ? 0 : 3,
  averagePreviousDivision: null,
  returningPlayers: 0,
  players: [],
  submittedAt: "2026-12-01T00:00:00Z",
  teamNoDays: "Open schedule",
  teamCompKnowledge: "",
  additionalComments: "",
  review: null,
  publishedLobbies: [],
  ...overrides,
});

const lobbies = (count: number): BoardLobby[] =>
  Array.from({ length: count }, (_, i) => ({
    lobbyId: `l${i + 1}`,
    rank: (i + 1) * RANK_STEP,
    name: `Lobby ${i + 1}`,
    division: defaultDivision(i + 1),
  }));

describe("teamList", () => {
  it.each([
    ["accepted", "unsorted"],
    ["waitlisted", "waitlist"],
    ["pending", "pending"],
    ["rejected", "rejected"],
    [null, "unsorted"],
  ] as const)("puts a team whose review is %p in %p", (reviewStatus, list) => {
    expect(teamList({ teamStatus: "pending", reviewStatus })).toBe(list);
  });

  it("puts a team that left in dropped, whatever its review", () => {
    expect(teamList({ teamStatus: "dropped", reviewStatus: "accepted" })).toBe(
      "dropped",
    );
  });

  it("lets every team but dropped and rejected ones be placed", () => {
    const placeable = (reviewStatus: LobbyBoardTeam["reviewStatus"]) =>
      isPlaceable({ teamStatus: "pending", reviewStatus });
    expect(placeable("accepted")).toBe(true);
    expect(placeable("waitlisted")).toBe(true);
    expect(placeable("pending")).toBe(true);
    expect(placeable("rejected")).toBe(false);
    expect(isPlaceable({ teamStatus: "dropped", reviewStatus: null })).toBe(
      false,
    );
  });
});

describe("rounds", () => {
  const days = [
    { id: "day-2", number: 2 },
    { id: "day-1", number: 1 },
  ];
  /** A round for placement day N, or with 0 the final divisions. */
  const round = (day: number): LobbyRound => ({
    boardId: `board-${day}`,
    round: 9 - day,
    kind: day ? "placement" : "divisions",
    matchDayId: day ? `day-${day}` : null,
    label: roundLabel(day ? "placement" : "divisions", day || null),
    status: "published",
  });

  it("goes through the placement days in order, then the final divisions, each copying the one before", () => {
    expect(nextLobbyRound([], days)).toEqual({
      kind: "placement",
      matchDayId: "day-1",
      label: "Placement Day 1",
      copies: null,
      late: false,
    });
    expect(nextLobbyRound([round(1)], days)).toMatchObject({
      matchDayId: "day-2",
      copies: { boardId: "board-1" },
      late: false,
    });
    const all = [round(1), round(2)];
    expect(nextLobbyRound(all, days)).toMatchObject({
      kind: "divisions",
      matchDayId: null,
      label: "Final divisions",
      copies: { boardId: "board-2" },
      late: false,
    });
    expect(nextLobbyRound([...all, round(0)], days)).toBeNull();
  });

  it("starts with the final divisions when the schedule has no placement days", () => {
    expect(nextLobbyRound([], [])).toMatchObject({
      kind: "divisions",
      copies: null,
    });
  });

  it("gives a day added late the round in its place, copying the one before it", () => {
    const three = [...days, { id: "day-3", number: 3 }];
    expect(nextLobbyRound([round(1), round(2), round(0)], three)).toMatchObject(
      {
        matchDayId: "day-3",
        copies: { boardId: "board-2" },
        late: true,
      },
    );
    expect(nextLobbyRound([round(1), round(3)], three)).toMatchObject({
      matchDayId: "day-2",
      copies: { boardId: "board-1" },
      late: true,
    });
  });

  it("copies the round after a late day that has none before it", () => {
    for (const later of [round(0), round(2)]) {
      expect(nextLobbyRound([later], days)).toMatchObject({
        matchDayId: "day-1",
        copies: { boardId: later.boardId },
        late: true,
      });
    }
  });

  it("names a round after its placement day", () => {
    expect(roundLabel("placement", 2)).toBe("Placement Day 2");
    expect(roundLabel("divisions", null)).toBe("Final divisions");
  });
});

describe("lobby defaults", () => {
  it("counts the Nth lobby as Division N, capped at the lowest", () => {
    expect(defaultDivision(1)).toBe("Division1");
    expect(defaultDivision(8)).toBe("Division8");
    expect(defaultDivision(12)).toBe(LEAGUE_DIVISIONS.at(-1));
  });

  it("names lobbies by the kind of round, skipping names in use", () => {
    expect(defaultLobbyName("placement", 3, [])).toBe("Lobby 3");
    expect(defaultLobbyName("divisions", 3, [])).toBe("Division 3");
    expect(
      defaultLobbyName("placement", 2, ["Lobby 1", "Lobby 2", "Lobby 3"]),
    ).toBe("Lobby 4");
  });

  it("suits default names to the kind of round, and keeps the others", () => {
    const final = (name: string) =>
      copiedLobbyName(name, "placement", "divisions");
    expect(final("Lobby 2")).toBe("Division 2");
    expect(final("Lobby 1.5a")).toBe("Lobby 1.5a");
    expect(final("Lobby 2 b")).toBe("Lobby 2 b");
    expect(final("Pros")).toBe("Pros");
    expect(copiedLobbyName("Division 2", "divisions", "placement")).toBe(
      "Lobby 2",
    );
    expect(copiedLobbyName("Division 2", "placement", "placement")).toBe(
      "Division 2",
    );
  });

  it("orders lobbies by rank, then id", () => {
    const order = sortLobbies([
      { lobbyId: "b", rank: 1 },
      { lobbyId: "c", rank: 0.5 },
      { lobbyId: "a", rank: 1 },
    ]);
    expect(order.map((l) => l.lobbyId)).toEqual(["c", "a", "b"]);
  });
});

describe("rankBetween", () => {
  it("starts an empty lobby at one step", () => {
    expect(rankBetween(null, null)).toBe(RANK_STEP);
  });

  it("goes a step above the top or below the bottom", () => {
    expect(rankBetween(null, 1024)).toBe(0);
    expect(rankBetween(2048, null)).toBe(3072);
  });

  it("halves the gap between neighbours", () => {
    expect(rankBetween(1, 2)).toBe(1.5);
  });

  it("gives up when the gap is too small to split", () => {
    expect(rankBetween(1, 1 + MIN_RANK_GAP)).toBeNull();
  });
});

describe("lobbyOrder", () => {
  it("keeps one lobby, by rank then team id", () => {
    const order = lobbyOrder(
      [
        { teamId: "c", lobbyId: "l1", rank: 2 },
        { teamId: "b", lobbyId: "l1", rank: 1 },
        { teamId: "a", lobbyId: "l1", rank: 1 },
        { teamId: "z", lobbyId: "l2", rank: 0 },
      ],
      "l1",
    );
    expect(order.map((p) => p.teamId)).toEqual(["a", "b", "c"]);
  });
});

describe("placeInLobby", () => {
  const lobby = [
    { teamId: "a", rank: 1024 },
    { teamId: "b", rank: 2048 },
    { teamId: "c", rank: 3072 },
  ];

  it("puts a team at the top", () => {
    expect(placeInLobby(lobby, "x", null)).toEqual({
      rank: 0,
      renumbered: null,
    });
  });

  it("puts a team after a neighbour", () => {
    expect(placeInLobby(lobby, "x", "a").rank).toBe(1536);
    expect(placeInLobby(lobby, "x", "c").rank).toBe(4096);
  });

  it("ignores the moving team's own old spot", () => {
    // b moves to after c: between c and nothing.
    expect(placeInLobby(lobby, "b", "c").rank).toBe(4096);
    // a moves to after b: between b and c.
    expect(placeInLobby(lobby, "a", "b").rank).toBe(2560);
  });

  it("falls back to before the other neighbour when the first has moved away", () => {
    expect(placeInLobby(lobby, "x", "gone", "b").rank).toBe(1536);
  });

  it("falls back to the bottom when both neighbours have moved away", () => {
    expect(placeInLobby(lobby, "x", "gone", "gone-too").rank).toBe(4096);
  });

  it("renumbers the lobby when the gap runs out", () => {
    const tight = [
      { teamId: "a", rank: 1 },
      { teamId: "b", rank: 1 + MIN_RANK_GAP },
    ];
    const placed = placeInLobby(tight, "x", "a");
    expect(placed.renumbered).toEqual([
      { teamId: "a", rank: RANK_STEP },
      { teamId: "x", rank: 2 * RANK_STEP },
      { teamId: "b", rank: 3 * RANK_STEP },
    ]);
    expect(placed.rank).toBe(2 * RANK_STEP);
  });
});

describe("seedByElo", () => {
  const inLobby = (
    seed: ReturnType<typeof seedByElo>,
    lobbyId: string,
  ): string[] => lobbyOrder(seed.placements, lobbyId).map((p) => p.teamId);
  const placed = (teamId: string, lobbyId: string, rank = RANK_STEP) => ({
    teamId,
    lobbyId,
    rank,
  });

  it("fills the lobbies strongest first, 20 to a lobby", () => {
    const teams = Array.from({ length: 45 }, (_, i) =>
      team(`t${String(i).padStart(2, "0")}`, 10000 - i),
    );
    const seed = seedByElo(teams, lobbies(2), []);
    expect(seed).toMatchObject({ added: 40, left: 5, noElo: 0 });
    expect(seed.placements).toHaveLength(40);
    expect(seed.placements[0]).toEqual(placed("t00", "l1"));
    expect(seed.placements[20]).toEqual(placed("t20", "l2"));
  });

  it("brings in accepted and pending teams by ELO, and leaves out teams with none", () => {
    const seed = seedByElo(
      [
        team("low", 3000),
        team("top", 9000),
        team("dropped", 9999, { teamStatus: "dropped" }),
        team("rejected", 9999, { reviewStatus: "rejected" }),
        team("waiting", 9999, { reviewStatus: "waitlisted" }),
        team("undecided", 5000, { reviewStatus: "pending" }),
        team("unknown", null),
        team("unknown pending", null, { reviewStatus: "pending" }),
      ],
      lobbies(1),
      [],
    );
    expect(inLobby(seed, "l1")).toEqual(["top", "undecided", "low"]);
    expect(seed).toMatchObject({ added: 3, left: 0, noElo: 2 });
  });

  it("re-sorts placed teams of any status, and never sends one back to a list", () => {
    const teams = [
      team("weak", 100),
      team("wait", 9000, { reviewStatus: "waitlisted" }),
      team("undecided", 8000, { reviewStatus: "pending" }),
      team("gone", 50, { teamStatus: "dropped" }),
      // Stronger than the placed ones, but they already have their places.
      ...Array.from({ length: 40 }, (_, i) => team(`x${i}`, 5000 - i)),
    ];
    const seed = seedByElo(teams, lobbies(2), [
      placed("weak", "l1"),
      placed("wait", "l2"),
      placed("undecided", "l2", 2 * RANK_STEP),
      placed("gone", "l1", 2 * RANK_STEP),
    ]);
    expect(inLobby(seed, "l1").slice(0, 3)).toEqual([
      "wait",
      "undecided",
      "x0",
    ]);
    expect(inLobby(seed, "l2").slice(-2)).toEqual(["weak", "gone"]);
    expect(seed).toMatchObject({ added: 36, left: 4 });
  });

  it("keeps a placed team with no ELO in its lobby, at its place", () => {
    const seed = seedByElo(
      [team("a", 100), team("b", 9000), team("c", 5000), team("none", null)],
      lobbies(2),
      [
        placed("a", "l1"),
        placed("none", "l1", 2 * RANK_STEP),
        placed("b", "l1", 3 * RANK_STEP),
        placed("c", "l2"),
      ],
    );
    expect(inLobby(seed, "l1")).toEqual(["b", "none", "c", "a"]);
    expect(inLobby(seed, "l2")).toEqual([]);
  });

  it("overfills the last lobby rather than drop a placed team", () => {
    const teams = Array.from({ length: 43 }, (_, i) => team(`t${i}`, 9000 - i));
    const seed = seedByElo(
      [...teams, team("new", 99999)],
      lobbies(2),
      teams.map((t, i) => placed(t.teamId, "l1", i)),
    );
    expect(inLobby(seed, "l1")).toHaveLength(20);
    expect(inLobby(seed, "l2")).toHaveLength(23);
    expect(seed).toMatchObject({ added: 0, left: 1 });
  });
});

describe("seedByPreviousDivision", () => {
  // Its rules are seedByElo's, tested above. ELO is set to the opposite here, so it can't be what sorts.
  const from = (
    teamId: string,
    division: number | null,
    overrides: Partial<LobbyBoardTeam> = {},
  ) =>
    team(teamId, division === null ? 9999 : division * 1000, {
      averagePreviousDivision: division,
      ...overrides,
    });
  const at = (teamId: string, lobbyId: string, rank: number) => ({
    teamId,
    lobbyId,
    rank,
  });
  const ids = (
    seed: ReturnType<typeof seedByPreviousDivision>,
    lobbyId: string,
  ) => lobbyOrder(seed.placements, lobbyId).map((p) => p.teamId);

  it("puts the lowest average first, ties in signup order, and leaves out teams with no returning players", () => {
    const seed = seedByPreviousDivision(
      [
        from("fourth", 4),
        from("late", 2.5, { submittedAt: "2026-12-05T00:00:00Z" }),
        from("early", 2.5, { submittedAt: "2026-12-02T00:00:00Z" }),
        from("first", 1, { reviewStatus: "pending" }),
        from("third", 8 / 3),
        from("new", null),
        from("new pending", null, { reviewStatus: "pending" }),
        from("dropped", 1, { teamStatus: "dropped" }),
        from("rejected", 1, { reviewStatus: "rejected" }),
        from("waiting", 1, { reviewStatus: "waitlisted" }),
      ],
      lobbies(1),
      [],
    );
    expect(ids(seed, "l1")).toEqual([
      "first",
      "early",
      "late",
      "third",
      "fourth",
    ]);
    expect(seed).toMatchObject({ added: 5, left: 0, noReturning: 2 });
  });

  it("re-sorts placed teams, but keeps one with no returning players in its lobby", () => {
    const seed = seedByPreviousDivision(
      [
        from("a", 7),
        from("new", null),
        from("b", 1, { reviewStatus: "waitlisted" }),
        ...Array.from({ length: 40 }, (_, i) => from(`x${i}`, 3)),
      ],
      lobbies(2),
      [at("a", "l1", 1), at("new", "l1", 2), at("b", "l2", 1)],
    );
    expect(ids(seed, "l1").slice(0, 3)).toEqual(["b", "new", "x0"]);
    expect(ids(seed, "l2").at(-1)).toBe("a");
    expect(seed).toMatchObject({ added: 37, left: 3, noReturning: 0 });
  });
});

describe("suggestedLobbyCount", () => {
  const teams = (count: number, overrides: Partial<LobbyBoardTeam> = {}) =>
    Array.from({ length: count }, (_, i) => team(`t${i}`, 1000, overrides));

  it("is the number of full lobbies, at least one", () => {
    expect(suggestedLobbyCount(teams(185))).toBe(9);
    expect(suggestedLobbyCount([])).toBe(1);
    expect(suggestedLobbyCount(teams(5000))).toBe(50);
  });

  it("counts accepted and pending teams, and no others", () => {
    expect(
      suggestedLobbyCount([
        ...teams(30),
        ...teams(30, { reviewStatus: "pending" }),
        ...teams(40, { reviewStatus: "waitlisted" }),
        ...teams(40, { reviewStatus: "rejected" }),
        ...teams(40, { reviewStatus: "pending", teamStatus: "dropped" }),
      ]),
    ).toBe(3);
  });
});

describe("combinedElo", () => {
  it("adds up three known ratings", () => {
    expect(combinedElo([1000, 2000, 3000])).toEqual({
      combinedElo: 6000,
      eloKnown: 3,
    });
  });

  it("scales the known ratings up to three players", () => {
    expect(combinedElo([1000, null, 2000])).toEqual({
      combinedElo: 4500,
      eloKnown: 2,
    });
  });

  it("is null with no known rating", () => {
    expect(combinedElo([null, null, null])).toEqual({
      combinedElo: null,
      eloKnown: 0,
    });
  });
});

describe("earlierLobbies", () => {
  const round = (boardId: string) =>
    ({ boardId, kind: "placement", label: boardId }) as LobbyRound;
  const lobby = (boardId: string): PublishedLobby => ({
    boardId,
    kind: "placement",
    label: boardId,
    lobbyId: "l1",
    lobbyName: "Lobby 1",
    division: LEAGUE_DIVISIONS[0],
  });

  it("gives only the rounds before this one", () => {
    const rounds = ["b1", "b2", "b3"].map(round);
    const publishedLobbies = ["b1", "b2", "b3"].map(lobby);
    const earlier = (boardId: string) =>
      earlierLobbies({ publishedLobbies }, rounds, boardId).map(
        (l) => l.boardId,
      );
    expect(earlier("b1")).toEqual([]);
    // Published itself, but not earlier.
    expect(earlier("b2")).toEqual(["b1"]);
    expect(earlier("b3")).toEqual(["b1", "b2"]);
    expect(earlier("other")).toEqual([]);
  });
});
