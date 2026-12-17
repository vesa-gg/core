import {
  changedSignupFields,
  SignupHistoryEntry,
  signupChangesSinceReview,
  signupSnapshot,
} from "../../src/models/league-signup-history";
import {
  Platform,
  PlayerRank,
  SheetsPlayer,
  VesaDivision,
} from "../../src/models/league-models";

const player = (n: number, overrides: Partial<SheetsPlayer> = {}) => ({
  name: `Player ${n}`,
  discordId: `d${n}`,
  elo: undefined,
  rank: PlayerRank.Gold,
  previous_season_vesa_division: VesaDivision.None,
  platform: Platform.pc,
  ...overrides,
});

const signup = (overrides: Record<string, unknown> = {}) =>
  signupSnapshot({
    teamName: "Night Owls",
    teamNoDays: "Sundays",
    teamCompKnowledge: "Lots",
    additionalComments: "",
    players: [player(1), player(2), player(3)],
    answers: { goals: ["practice"], why: "fun" },
    ...overrides,
  });

const entry = (overrides: Partial<SignupHistoryEntry>): SignupHistoryEntry => ({
  id: "h",
  teamId: "team",
  changedAt: "2026-12-10T00:00:00Z",
  changedBy: { discordId: "d1", name: "Player 1" },
  source: "team_edit",
  requestId: null,
  approvedBy: null,
  before: {},
  after: {},
  changedFields: [],
  reviewStatusBefore: "accepted",
  reviewStatusAfter: "pending",
  ...overrides,
});

describe("changedSignupFields", () => {
  it("names team fields, player slots and answers that differ, in form order", () => {
    expect(
      changedSignupFields(
        signup(),
        signup({
          teamName: "Owls",
          players: [player(1), player(4), player(3)],
          answers: { goals: ["practice", "vesa_league"], why: "fun" },
        }),
      ),
    ).toEqual(["teamName", "player2", "answers.goals"]);
  });

  it("ignores a Discord display name change but sees a rank change", () => {
    expect(
      changedSignupFields(
        signup(),
        signup({
          players: [
            player(1, { name: "New name" }),
            player(2, { rank: PlayerRank.Plat }),
            player(3),
          ],
        }),
      ),
    ).toEqual(["player2"]);
  });

  it("compares overstat links by player ID", () => {
    expect(
      changedSignupFields(
        signup({
          players: [
            player(1, {
              overstatLink: "https://overstat.gg/player/123/overview",
            }),
            player(2),
            player(3),
          ],
        }),
        signup({
          players: [
            player(1, { overstatLink: "https://overstat.gg/player/123.Name/" }),
            player(2),
            player(3),
          ],
        }),
      ),
    ).toEqual([]);
  });

  it("sees an answer that was cleared", () => {
    expect(
      changedSignupFields({ answers: { why: "fun" } }, { answers: {} }),
    ).toEqual(["answers.why"]);
  });
});

describe("signupChangesSinceReview", () => {
  it("is null when nothing changed since the review", () => {
    expect(signupChangesSinceReview([])).toBeNull();
  });

  it("compares the current values against the reviewed version across several changes", () => {
    const changes = signupChangesSinceReview([
      entry({
        changedAt: "2026-12-10T00:00:00Z",
        before: { teamName: "Night Owls", teamNoDays: "Sundays" },
        after: { teamName: "Owls", teamNoDays: "Mondays" },
        changedFields: ["teamName", "teamNoDays"],
        reviewStatusBefore: "accepted",
      }),
      entry({
        changedAt: "2026-12-11T00:00:00Z",
        // Changed back: no longer differs from what was reviewed.
        before: { teamNoDays: "Mondays", answers: { why: "fun" } },
        after: { teamNoDays: "Sundays", answers: { why: "glory" } },
        changedFields: ["teamNoDays", "answers.why"],
        reviewStatusBefore: "pending",
      }),
    ]);
    expect(changes).toEqual({
      previousReviewStatus: "accepted",
      since: "2026-12-10T00:00:00Z",
      changeCount: 2,
      fields: [
        { field: "teamName", reviewed: "Night Owls", current: "Owls" },
        { field: "answers.why", reviewed: "fun", current: "glory" },
      ],
    });
  });
});
