import type { LeagueSeasonDates } from "../db/db";
import {
  easternDay,
  firstGamesStart,
  lastGamesStart,
  LEAGUE_DIVISIONS,
  LeagueDivisionName,
  LeagueMatchDay,
  LeagueSeasonRules,
  MATCH_DAY_TYPES,
  matchDayName,
  MatchDayType,
} from "../models/league-schedule";

/** How long after the last games start a season stays open, at least. */
const END_AFTER_LAST_GAMES_HOURS = 12;
const HOUR = 60 * 60 * 1000;

/** A problem with a season's setup, worded for the admin. */
export class SeasonSetupError extends Error {}

/** A match day as season setup sends it. */
export interface MatchDayInput {
  /** Left out for a new day. */
  id?: string;
  type: MatchDayType;
  startTimes: Record<LeagueDivisionName, Date>;
}

export interface NumberedMatchDay extends MatchDayInput {
  number: number;
}

/** Numbers each type's days from 1, in the order given. */
export function numberMatchDays(days: MatchDayInput[]): NumberedMatchDay[] {
  const counts = new Map<MatchDayType, number>();
  return days.map((day) => {
    const number = (counts.get(day.type) ?? 0) + 1;
    counts.set(day.type, number);
    return { ...day, number };
  });
}

export function validateSchedule(days: NumberedMatchDay[]): void {
  for (const day of days) {
    if (!MATCH_DAY_TYPES.includes(day.type)) {
      throw new SeasonSetupError(`Unknown match day type: ${day.type}.`);
    }
    const name = matchDayName(day, days);
    for (const division of LEAGUE_DIVISIONS) {
      const start = day.startTimes?.[division];
      if (!(start instanceof Date) || isNaN(start.getTime())) {
        throw new SeasonSetupError(
          `${name} needs a start time for ${divisionLabel(division)}.`,
        );
      }
    }
    if (
      day.type === "placement" &&
      firstGamesStart(day).getTime() !== lastGamesStart(day).getTime()
    ) {
      throw new SeasonSetupError(
        `${name} must start at the same time for every division.`,
      );
    }
  }
  if (!days.some((day) => day.type === "regular")) {
    throw new SeasonSetupError("The schedule needs at least one regular week.");
  }
  days.slice(1).forEach((day, i) => {
    const previous = days[i];
    if (
      MATCH_DAY_TYPES.indexOf(day.type) < MATCH_DAY_TYPES.indexOf(previous.type)
    ) {
      throw new SeasonSetupError(
        "Match days must go in order: placement days, then regular weeks, then Match Point.",
      );
    }
    // Per division: one division's postponed night can fall after another
    // division's next match day.
    for (const division of LEAGUE_DIVISIONS) {
      if (day.startTimes[division] <= previous.startTimes[division]) {
        throw new SeasonSetupError(
          `${matchDayName(day, days)} must start after ${matchDayName(previous, days)} (${divisionLabel(division)}).`,
        );
      }
    }
  });
}

/** Checks the start and end dates against the schedule and the signup dates. */
export function validateSeasonSpan(
  dates: LeagueSeasonDates,
  days: NumberedMatchDay[],
  hasStarted: boolean,
): void {
  const firstDay = days[0];
  const firstName = matchDayName(firstDay, days);
  const firstGames = firstGamesStart(firstDay);
  const startDay = easternDay(dates.startDate);
  const firstGamesDay = easternDay(firstGames);
  if (firstGamesDay < startDay) {
    throw new SeasonSetupError(
      `${firstName} (${firstGamesDay}) can't be before the season starts (${startDay}).`,
    );
  }
  // Once the season has started, its first match day can still be postponed.
  if (!hasStarted && firstGamesDay !== startDay) {
    throw new SeasonSetupError(
      `The season start (${startDay}) must be the day of ${firstName} (${firstGamesDay}).`,
    );
  }
  if (dates.startDate > firstGames) {
    throw new SeasonSetupError(
      `The season can't start later than ${firstName}'s first games.`,
    );
  }
  if (dates.endDate < dates.signupEndDate) {
    throw new SeasonSetupError("The season can't end before signups close.");
  }
  const lastDay = days[days.length - 1];
  if (
    dates.endDate.getTime() <
    lastGamesStart(lastDay).getTime() + END_AFTER_LAST_GAMES_HOURS * HOUR
  ) {
    throw new SeasonSetupError(
      `The season must end at least ${END_AFTER_LAST_GAMES_HOURS} hours after ${matchDayName(lastDay, days)}'s last games start.`,
    );
  }
}

/**
 * Checks an edited schedule against the stored one: every id must be a stored
 * day of the same type, and once the season has started its first match day
 * must stay first, or a season being played could count as not started.
 */
export function validateScheduleEdit(
  days: NumberedMatchDay[],
  stored: LeagueMatchDay[],
  hasStarted: boolean,
): void {
  const seen = new Set<string>();
  for (const day of days) {
    if (day.id === undefined) continue;
    const current = stored.find((s) => s.id === day.id);
    if (!current || current.type !== day.type || seen.has(day.id)) {
      throw new SeasonSetupError(
        `${matchDayName(day, days)} doesn't match a day in the season's schedule. Reload and try again.`,
      );
    }
    seen.add(day.id);
  }
  if (hasStarted && days[0]?.id !== stored[0]?.id) {
    throw new SeasonSetupError(
      `The season has started, so ${matchDayName(stored[0], stored)} has to stay its first match day. It can still be postponed.`,
    );
  }
}

/**
 * A placement day with a round on the lobby board can't be removed: the round
 * belongs to it (docs/specs/lobby-board.md). `withRounds` are the ids of the
 * stored days that have one.
 */
export function refuseRemovingDaysWithRounds(
  stored: LeagueMatchDay[],
  withRounds: string[],
): void {
  const names = stored
    .filter((day) => withRounds.includes(day.id))
    .map((day) => matchDayName(day, stored));
  if (names.length) {
    throw new SeasonSetupError(
      `${names.join(" and ")} can't be removed: ${names.length === 1 ? "it has a round" : "they have rounds"} on the lobby board. ${names.length === 1 ? "It" : "They"} can still be postponed.`,
    );
  }
}

export function validateRules(rules: LeagueSeasonRules): void {
  if (
    !Number.isInteger(rules.rosterChangeLimit) ||
    rules.rosterChangeLimit < 0
  ) {
    throw new SeasonSetupError(
      "The roster change limit must be a whole number, 0 or more.",
    );
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(rules.reviewCutoff)) {
    throw new SeasonSetupError(
      "The review cutoff must be a time of day, like 19:00.",
    );
  }
}

export function sameSchedule(
  a: LeagueMatchDay[],
  b: LeagueMatchDay[],
): boolean {
  return (
    a.length === b.length &&
    a.every((day, i) => {
      const other = b[i];
      return (
        day.id === other.id &&
        day.type === other.type &&
        day.number === other.number &&
        LEAGUE_DIVISIONS.every(
          (division) =>
            new Date(day.startTimes[division]).getTime() ===
            new Date(other.startTimes[division]).getTime(),
        )
      );
    })
  );
}

function divisionLabel(division: LeagueDivisionName): string {
  return division.replace("Division", "Division ");
}
