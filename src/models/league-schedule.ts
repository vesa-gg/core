import { formatInTimeZone } from "date-fns-tz";
import { VesaDivision } from "./league-models";

/**
 * A season's schedule: one entry per match day. The docs and the bot also
 * call a match day a "week"; each placement day is its own.
 * See docs/specs/season-schedule-and-settings.md.
 */

/** In the order they're played. */
export const MATCH_DAY_TYPES = ["placement", "regular", "match_point"] as const;
export type MatchDayType = (typeof MATCH_DAY_TYPES)[number];

/** A division a team can play in ("Division1", ...): every one but "None". */
export type LeagueDivisionName = Exclude<keyof typeof VesaDivision, "None">;

/** Every division, highest first. */
export const LEAGUE_DIVISIONS = Object.keys(VesaDivision).filter(
  (name) => isNaN(Number(name)) && name !== "None",
) as LeagueDivisionName[];

export interface LeagueMatchDay {
  id: string;
  type: MatchDayType;
  /** Counted from 1 within the type: Placement Day 1, Week 1, ... */
  number: number;
  /** When each division's games start, as ISO timestamps. */
  startTimes: Record<LeagueDivisionName, string>;
}

/** Limits that can change from season to season. */
export interface LeagueSeasonRules {
  /** Roster changes a team gets in the season. */
  rosterChangeLimit: number;
  /** Time of day, Eastern, as "HH:MM": requests after it on match day are late. */
  reviewCutoff: string;
}

export const DEFAULT_SEASON_RULES: LeagueSeasonRules = {
  rosterChangeLimit: 2,
  reviewCutoff: "19:00",
};

type StartTimes = { startTimes: Record<LeagueDivisionName, string | Date> };

const startsOf = (day: StartTimes): number[] =>
  LEAGUE_DIVISIONS.map((division) =>
    new Date(day.startTimes[division]).getTime(),
  );

/** When a match day's first games start, in the division that starts earliest. */
export function firstGamesStart(day: StartTimes): Date {
  return new Date(Math.min(...startsOf(day)));
}

/** When a match day's last games start, in the division that starts latest. */
export function lastGamesStart(day: StartTimes): Date {
  return new Date(Math.max(...startsOf(day)));
}

/**
 * When placements end and the regular season begins: the first games of the
 * first regular match day, in any division, so it's the same moment for every
 * team. The season's start date can't say this; it's the first match day,
 * placements included.
 */
export function regularSeasonStart(schedule: LeagueMatchDay[]): Date {
  const first = schedule.find(
    (day) => day.type === "regular" && day.number === 1,
  );
  if (!first) {
    throw new Error("The season's schedule has no regular match day.");
  }
  return firstGamesStart(first);
}

/** "Placement Day 1", "Week 1", "Match Point" (numbered only if there are several). */
export function matchDayName(
  day: { type: MatchDayType; number: number },
  schedule: { type: MatchDayType }[],
): string {
  switch (day.type) {
    case "placement":
      return `Placement Day ${day.number}`;
    case "regular":
      return `Week ${day.number}`;
    case "match_point":
      return schedule.filter((d) => d.type === "match_point").length > 1
        ? `Match Point ${day.number}`
        : "Match Point";
  }
}

/** Sorts match days as they're played: by type, then by number. */
export function sortMatchDays<T extends { type: MatchDayType; number: number }>(
  days: T[],
): T[] {
  return [...days].sort(
    (a, b) =>
      MATCH_DAY_TYPES.indexOf(a.type) - MATCH_DAY_TYPES.indexOf(b.type) ||
      a.number - b.number,
  );
}

/** The calendar day in Eastern time, as yyyy-MM-dd. */
export function easternDay(date: Date | string): string {
  return formatInTimeZone(date, "America/New_York", "yyyy-MM-dd");
}
