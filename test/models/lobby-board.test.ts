import {
  combinedElo,
  LobbyBoardTeam,
  lobbyOrder,
  MIN_RANK_GAP,
  placeInLobby,
  RANK_STEP,
  rankBetween,
  seedByElo,
} from "../../src/models/lobby-board";

const team = (
  teamId: string,
  elo: number | null,
  eligible = true,
): LobbyBoardTeam => ({
  teamId,
  teamName: teamId.toUpperCase(),
  teamStatus: "pending",
  reviewStatus: "accepted",
  affinityScore: null,
  eligible,
  combinedElo: elo,
  eloKnown: elo === null ? 0 : 3,
  players: [],
  submittedAt: "2026-12-01T00:00:00Z",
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
        { teamId: "c", lobby: 1, rank: 2 },
        { teamId: "b", lobby: 1, rank: 1 },
        { teamId: "a", lobby: 1, rank: 1 },
        { teamId: "z", lobby: 2, rank: 0 },
      ],
      1,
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
  it("fills lobbies strongest first, skipping ineligible teams", () => {
    const seed = seedByElo(
      [
        team("low", 3000),
        team("top", 9000),
        team("dropped", 9999, false),
        team("mid", 6000),
        team("unknown", null),
      ],
      2,
    );
    expect(seed.lobbyCount).toBe(2);
    expect(seed.placements).toEqual([
      { teamId: "top", lobby: 1, rank: RANK_STEP },
      { teamId: "mid", lobby: 1, rank: 2 * RANK_STEP },
      { teamId: "low", lobby: 2, rank: RANK_STEP },
      { teamId: "unknown", lobby: 2, rank: 2 * RANK_STEP },
    ]);
  });

  it("keeps one lobby for an empty season", () => {
    expect(seedByElo([], 20)).toEqual({ lobbyCount: 1, placements: [] });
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
