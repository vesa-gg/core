import { LeagueSeasonRecord } from "../../src/db/db";
import { findRequestSeason } from "../../src/repositories/request-season";
import { DbMock } from "../mocks/db.mock";
import { seasonRecord } from "../mocks/league-season.mock";

// Played while signups for the next one are open.
const OLD = seasonRecord({
  id: "old",
  name: "S15",
  signupStartDate: "2026-07-22T04:00:00+00:00",
  startDate: "2026-08-10T04:00:00+00:00",
  endDate: "2026-10-09T12:00:00+00:00",
});
const NEW = seasonRecord({
  id: "new",
  name: "S16",
  signupStartDate: "2026-10-01T04:00:00+00:00",
  startDate: "2026-10-08T04:00:00+00:00",
  endDate: "2026-12-20T12:00:00+00:00",
});
const at = (iso: string) => new Date(iso);
/** Signups for S16 are open; only S15 has started. */
const OVERLAP = at("2026-10-05T00:00:00Z");
/** Both have started. */
const BOTH_STARTED = at("2026-10-08T12:00:00Z");

describe("findRequestSeason", () => {
  const setup = (seasons: LeagueSeasonRecord[], withTeam: string[] = []) => {
    const db = new DbMock();
    jest.spyOn(db, "getLeagueSeasons").mockResolvedValue(seasons);
    const hasTeam = jest
      .spyOn(db, "hasLeagueTeamNamed")
      .mockImplementation(async (id) => withTeam.includes(id));
    return { db, hasTeam };
  };

  it("finds the season after signups close, whatever the team name", async () => {
    const { db, hasTeam } = setup([NEW, OLD]);
    const season = await findRequestSeason(db, "?", at("2026-09-15T00:00:00Z"));
    expect(season.id).toBe("old");
    expect(hasTeam).not.toHaveBeenCalled();
  });

  it("finds a season before it starts, once signups open", async () => {
    const { db } = setup([OLD]);
    const season = await findRequestSeason(db, "?", at("2026-07-23T00:00:00Z"));
    expect(season.id).toBe("old");
  });

  it.each(["2026-07-21T00:00:00Z", "2026-10-09T12:00:01Z"])(
    "throws when no season is open (%s)",
    async (now) => {
      const { db } = setup([OLD]);
      await expect(findRequestSeason(db, "?", at(now))).rejects.toThrow(
        "No league season is open right now.",
      );
    },
  );

  it.each([
    ["only the new season has the team", ["new"], OVERLAP, "new"],
    ["only the old season has the team", ["old"], BOTH_STARTED, "old"],
    ["both have it and one has started", ["old", "new"], OVERLAP, "old"],
    ["neither has it and one has started", [], OVERLAP, "old"],
  ])("with two open: %s", async (_label, withTeam, now, id) => {
    const { db } = setup([NEW, OLD], withTeam);
    expect((await findRequestSeason(db, "Team", now)).id).toBe(id);
  });

  it.each([[["old", "new"]], [[]]])(
    "throws when both have started and %p have the team",
    async (withTeam) => {
      const { db } = setup([NEW, OLD], withTeam);
      await expect(findRequestSeason(db, "Team", BOTH_STARTED)).rejects.toThrow(
        /S16 and S15 are both open\. Ask a League admin/,
      );
    },
  );
});
