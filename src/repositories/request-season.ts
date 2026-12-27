import { DB, LeagueSeasonRecord } from "../db/db";

/**
 * The season a sub request or roster change is for, when all there is to go on
 * is a typed team name (the bot's /sub-request and /roster-change).
 *
 * A season is open from when its signups open until its end date, so two can
 * be open at once: a new season's signups can open while the last is played.
 * Then it's the only one with a team by that name, or else the only one that
 * has started, or else nobody can tell and this throws.
 * See docs/specs/season-schedule-and-settings.md#which-season-something-belongs-to.
 */
export async function findRequestSeason(
  db: DB,
  teamName: string,
  now: Date = new Date(),
): Promise<LeagueSeasonRecord> {
  const open = (await db.getLeagueSeasons()).filter(
    (season) =>
      new Date(season.signupStartDate) <= now &&
      now <= new Date(season.endDate),
  );
  if (open.length === 0) {
    throw new Error("No league season is open right now.");
  }
  if (open.length === 1) {
    return open[0];
  }
  const hasTeam = await Promise.all(
    open.map((season) => db.hasLeagueTeamNamed(season.id, teamName)),
  );
  const withTeam = open.filter((_, i) => hasTeam[i]);
  if (withTeam.length === 1) {
    return withTeam[0];
  }
  const started = (withTeam.length ? withTeam : open).filter(
    (season) => new Date(season.startDate) <= now,
  );
  if (started.length === 1) {
    return started[0];
  }
  throw new Error(
    `Can't tell which season this is for: ${open.map((season) => season.name).join(" and ")} are both open. Ask a League admin to make this change.`,
  );
}
