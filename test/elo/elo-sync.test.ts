import {
  DEFAULT_ELO_SYNC_LIMITS,
  EloRating,
  EloSyncPlayer,
  formatEloSyncReport,
  planEloSync,
} from "../../src/elo/elo-sync";

const TODAY = "2026-12-10";
// Tests below use few ratings, so relax the minimum-size check.
const LIMITS = { ...DEFAULT_ELO_SYNC_LIMITS, minRatedPlayers: 0 };

const player = (
  id: string,
  overstatId: string | null,
  elo: number | null,
): EloSyncPlayer => ({ id, displayName: `name-${id}`, overstatId, elo });

describe("planEloSync()", () => {
  it("adds, changes, clears and leaves values by Overstat ID", () => {
    const ratings: EloRating[] = [
      { overstatId: "100", elo: 1600.4 },
      { overstatId: "200", elo: 1700 },
      { overstatId: "300", elo: 1550 },
    ];
    const players = [
      player("a", "100", null), // new value
      player("b", "200", 1650), // changes
      player("c", "300", 1550), // unchanged
      player("d", "999", 1.0), // no rating: cleared
      player("e", null, null), // nothing to do
    ];
    const plan = planEloSync(ratings, players, TODAY, LIMITS);

    expect(plan.changes).toEqual([
      { playerId: "a", name: "name-a", from: null, to: 1600 },
      { playerId: "b", name: "name-b", from: 1650, to: 1700 },
      { playerId: "d", name: "name-d", from: 1, to: null },
    ]);
    expect(plan.counts).toEqual({
      ratings: 3,
      checked: 5,
      matched: 3,
      added: 1,
      changed: 1,
      cleared: 1,
      unchanged: 2,
    });
    expect(plan.meanShift).toBe(50);
    expect(plan.valueRange).toEqual({ min: 1550, median: 1600, max: 1700 });
    expect(plan.failures).toEqual([]);
  });

  it("does not match blank or junk Overstat IDs", () => {
    const plan = planEloSync(
      [{ overstatId: "100", elo: 1600 }],
      [player("a", "", null), player("b", "0", null)],
      TODAY,
      LIMITS,
    );
    expect(plan.changes).toEqual([]);
    expect(plan.counts.matched).toBe(0);
  });

  it("fails on out-of-range ratings", () => {
    const plan = planEloSync(
      [{ overstatId: "100", elo: 4000 }],
      [],
      TODAY,
      LIMITS,
    );
    expect(plan.failures).toEqual([
      "1 rating(s) outside 800–2600, e.g. 100: 4000",
    ]);
  });

  it("fails on sessions dated in the future, allowing a day for time zones", () => {
    const ok = planEloSync(
      [{ overstatId: "100", elo: 1500, lastPlayed: "2026-12-11" }],
      [],
      TODAY,
      LIMITS,
    );
    expect(ok.failures).toEqual([]);

    const bad = planEloSync(
      [{ overstatId: "100", elo: 1500, lastPlayed: "2027-07-27" }],
      [],
      TODAY,
      LIMITS,
    );
    expect(bad.failures[0]).toMatch(/last played after 2026-12-10/);
  });

  it("fails when too few players are rated", () => {
    const plan = planEloSync([{ overstatId: "100", elo: 1500 }], [], TODAY);
    expect(plan.failures).toEqual([
      "only 1 rated players (expected at least 1000)",
    ]);
  });

  it("fails when too many existing values would be cleared", () => {
    const players = Array.from({ length: 20 }, (_, i) =>
      player(`p${i}`, `${i}`, 1500),
    );
    const ratings = players
      .slice(0, 17)
      .map((p) => ({ overstatId: p.overstatId!, elo: 1500 }));
    const plan = planEloSync(ratings, players, TODAY, LIMITS);
    expect(plan.counts.cleared).toBe(3);
    expect(plan.failures).toEqual([
      "would clear 3 of 20 existing values (over 10%)",
    ]);
  });

  it("fails when existing values move too far on average", () => {
    const players = Array.from({ length: 20 }, (_, i) =>
      player(`p${i}`, `${i}`, 1500),
    );
    const ratings = players.map((p) => ({
      overstatId: p.overstatId!,
      elo: 1700,
    }));
    const plan = planEloSync(ratings, players, TODAY, LIMITS);
    expect(plan.failures).toEqual([
      "existing values would move 200 points on average (limit 150)",
    ]);
  });
});

describe("formatEloSyncReport()", () => {
  it("summarizes counts, moves and failures", () => {
    const plan = planEloSync(
      [{ overstatId: "100", elo: 1700 }],
      [player("a", "100", 1650)],
      TODAY,
      DEFAULT_ELO_SYNC_LIMITS,
    );
    const report = formatEloSyncReport(plan, "ELO sync (dry run)");
    expect(report).toContain("## ELO sync (dry run)");
    expect(report).toContain("| Changed value | 1 |");
    expect(report).toContain("| name-a | 1650 | 1700 | +50 |");
    expect(report).toContain("**Checks failed:**");
  });
});
