import {
  REVIEW_BOARD_SUBSCRIPTION,
  reviewBoardQuery,
  toReviewBoardRows,
} from "../../src/repositories/review-board";

const application = (overrides: Record<string, unknown> = {}) => ({
  submitted_at: "2026-12-10T00:00:00Z",
  updated_at: "2026-12-10T00:00:00Z",
  review_status: "pending",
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

const team = (
  id: string,
  players: string[],
  app: ReturnType<typeof application> | null = application(),
  overrides: Record<string, unknown> = {},
) => ({
  id,
  team_name: id.toUpperCase(),
  status: "pending",
  league_season: {
    signup_prio_end_date: "2026-12-15T00:00:00Z",
    start_date: "2026-12-20T00:00:00Z",
  },
  league_team_players: players.map((discord_id) => ({
    player: { discord_id, display_name: discord_id },
  })),
  league_signup_edit_requests: [],
  league_team_signup_history: [],
  application: app,
  ...overrides,
});

const rows = (...teams: ReturnType<typeof team>[]) =>
  toReviewBoardRows({ league_teams: teams });

describe("toReviewBoardRows", () => {
  it("marks when each team signed up, whatever it did later", () => {
    const timings = [
      "2026-12-15T00:00:00Z",
      "2026-12-15T00:00:00.001Z",
      "2026-12-20T00:00:01Z",
    ].map(
      (submitted_at) =>
        rows(
          team(
            "a",
            [],
            application({ submitted_at, updated_at: "2027-01-01T00:00:00Z" }),
          ),
        )[0].timing,
    );
    expect(timings).toEqual(["on_time", "after_prio_window", "season_started"]);
  });

  it("flags a signup changed after its last review, not before it", () => {
    const changed = (changed_at: string, reviewed_at: string | null) =>
      rows(
        team("a", [], application({ reviewed_at }), {
          league_team_signup_history: [{ changed_at, source: "team_edit" }],
        }),
      )[0].changedSinceReview;
    expect(changed("2026-12-12T00:00:00Z", "2026-12-11T00:00:00Z")).toBe(true);
    expect(changed("2026-12-10T00:00:00Z", "2026-12-11T00:00:00Z")).toBe(false);
    expect(changed("2026-12-10T00:00:00Z", null)).toBe(false);
  });

  it("flags players on another active team, a rejected application's too", () => {
    const board = rows(
      team("a", ["p1", "p2", "p3"]),
      team("b", ["p1", "p4", "p5"], application({ review_status: "rejected" })),
      // Signed up without an application: still an active team, but no row.
      team("c", ["p3", "p6", "p7"], null),
    );
    expect(board.map((row) => row.teamId)).toEqual(["a", "b"]);
    const flags = board.map((row) =>
      row.playersOnOtherTeams.map(
        ({ player, team: other }) => `${player.name} ${other.teamName}`,
      ),
    );
    // a isn't flagged for p1: b was rejected, so it isn't active.
    expect(flags).toEqual([["p3 C"], ["p1 A"]]);
  });

  it("carries the open request, comment count, score and reviewer", () => {
    const [row] = rows(
      team(
        "a",
        [],
        application({
          vesa_affinity_score: "7.5",
          reviewed_by: { id: "p", discord_id: "d", display_name: "Alex" },
          posted: { aggregate: { count: 2 } },
          comments_aggregate: {
            aggregate: {
              max: {
                created_at: "2026-12-11T00:00:00Z",
                deleted_at: "2026-12-12T00:00:00Z",
              },
            },
          },
        }),
        { league_signup_edit_requests: [{ id: "req-1" }] },
      ),
    );
    expect(row).toMatchObject({
      vesaAffinityScore: 7.5,
      reviewedBy: { playerId: "p", discordId: "d", name: "Alex" },
      commentCount: 2,
      commentsChangedAt: "2026-12-12T00:00:00Z",
      openRequestId: "req-1",
    });
  });

  it("refuses a result it doesn't know", () => {
    expect(() => toReviewBoardRows({})).toThrow("Unexpected");
  });
});

describe("the review board's reads", () => {
  it("leave out dropped teams and escape the season", () => {
    const query = reviewBoardQuery('s"$&');
    expect(query).toContain('season_id: { _eq: "s\\"$&" }');
    expect(query).not.toContain("$seasonId");
    for (const text of [query, REVIEW_BOARD_SUBSCRIPTION]) {
      expect(text).toContain('status: { _neq: "dropped" }');
    }
    expect(REVIEW_BOARD_SUBSCRIPTION).toContain("$seasonId: uuid!");
  });
});
