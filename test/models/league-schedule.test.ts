import {
  LEAGUE_DIVISIONS,
  matchDayName,
  regularSeasonStart,
} from "../../src/models/league-schedule";
import {
  matchDay,
  storedSchedule,
  usualSchedule,
} from "../mocks/league-season.mock";

const FIRST = "2026-08-10T16:00:00Z";

describe("league schedule", () => {
  it("has every division but None, highest first", () => {
    expect(LEAGUE_DIVISIONS).toHaveLength(8);
    expect(LEAGUE_DIVISIONS[0]).toBe("Division1");
    expect(LEAGUE_DIVISIONS).not.toContain("None");
  });

  it("starts the regular season with Week 1's first games, in any division", () => {
    const schedule = storedSchedule(usualSchedule(FIRST));
    // Monday, when Divisions 3, 5 and 8 play.
    expect(regularSeasonStart(schedule).toISOString()).toBe(
      "2026-08-25T00:00:00.000Z",
    );
  });

  it("names match days, numbering Match Point only when there are several", () => {
    const one = storedSchedule(usualSchedule(FIRST));
    expect(matchDayName(one[1], one)).toBe("Placement Day 2");
    expect(matchDayName(one[4], one)).toBe("Week 1");
    expect(matchDayName(one[10], one)).toBe("Match Point");
    const two = storedSchedule([
      ...usualSchedule(FIRST),
      matchDay("match_point", FIRST, 63),
    ]);
    expect(matchDayName(two[11], two)).toBe("Match Point 2");
  });
});
