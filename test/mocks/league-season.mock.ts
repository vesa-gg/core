import { LeagueSeasonRecord } from "../../src/db/db";
import {
  LEAGUE_DIVISIONS,
  LeagueDivisionName,
  LeagueMatchDay,
  MatchDayType,
} from "../../src/models/league-schedule";
import {
  MatchDayInput,
  numberMatchDays,
} from "../../src/services/league-schedule-rules";
import { setEasternHours } from "../../src/utility/time";

const DAY = 24 * 60 * 60 * 1000;
/** Days after Monday each division plays regular weeks. */
const NIGHT: Record<LeagueDivisionName, number> = {
  Division1: 3,
  Division2: 2,
  Division3: 0,
  Division4: 2,
  Division5: 0,
  Division6: 3,
  Division7: 2,
  Division8: 0,
};

/** 8 PM Eastern, `days` after `firstDay`. */
export const night = (firstDay: string, days: number): Date =>
  setEasternHours(
    new Date(new Date(firstDay).getTime() + days * DAY),
    20,
    0,
    0,
    0,
  );

/** A match day `days` after `firstDay`; placement days start all at once. */
export function matchDay(
  type: MatchDayType,
  firstDay: string,
  days: number,
  id?: string,
): MatchDayInput {
  return {
    ...(id === undefined ? {} : { id }),
    type,
    startTimes: Object.fromEntries(
      LEAGUE_DIVISIONS.map((division) => [
        division,
        night(firstDay, days + (type === "placement" ? 0 : NIGHT[division])),
      ]),
    ) as Record<LeagueDivisionName, Date>,
  };
}

/** 4 placement days, 6 regular weeks and Match Point, from noon on `firstDay`. */
export function usualSchedule(firstDay: string): MatchDayInput[] {
  return [
    ...[0, 2, 7, 9].map((days) => matchDay("placement", firstDay, days)),
    ...[14, 21, 28, 35, 42, 49].map((days) =>
      matchDay("regular", firstDay, days),
    ),
    matchDay("match_point", firstDay, 56),
  ];
}

/** Match days as core returns them, with ids like "regular-1". */
export function storedSchedule(days: MatchDayInput[]): LeagueMatchDay[] {
  return numberMatchDays(days).map((day) => ({
    id: day.id ?? `${day.type}-${day.number}`,
    type: day.type,
    number: day.number,
    startTimes: Object.fromEntries(
      LEAGUE_DIVISIONS.map((division) => [
        division,
        day.startTimes[division].toISOString().replace(".000Z", "+00:00"),
      ]),
    ) as Record<LeagueDivisionName, string>,
  }));
}

/** Stored match days as season setup sends them back. */
export function asInput(schedule: LeagueMatchDay[]): MatchDayInput[] {
  return schedule.map(({ id, type, startTimes }) => ({
    id,
    type,
    startTimes: Object.fromEntries(
      LEAGUE_DIVISIONS.map((division) => [
        division,
        new Date(startTimes[division]),
      ]),
    ) as Record<LeagueDivisionName, Date>,
  }));
}

/** A stored season; signups Jul 22 to Aug 6, played Aug 10 to Oct 8, 2026. */
export function seasonRecord(
  overrides: Partial<LeagueSeasonRecord> = {},
): LeagueSeasonRecord {
  const sheet = (id: string, tabName: string, rangeStart = "A1") => ({
    id: `row-${id}`,
    spreadsheetId: `${id}_sheet_id`,
    tabName,
    rangeStart,
  });
  return {
    id: "season-uuid",
    name: "S15",
    signupStartDate: "2026-07-22T04:00:00+00:00",
    signupPrioEndDate: "2026-08-05T04:00:00+00:00",
    signupEndDate: "2026-08-06T04:00:00+00:00",
    startDate: "2026-08-10T04:00:00+00:00",
    endDate: "2026-10-09T12:00:00+00:00",
    rules: { rosterChangeLimit: 2, reviewCutoff: "19:00" },
    schedule: storedSchedule(usualSchedule("2026-08-10T16:00:00Z")),
    signupSheet: sheet("signup", "Discord Submittals"),
    subSheet: sheet("sub", "DIV 1 Log"),
    rosterChangeSheet: sheet("roster", "roster_tab_name"),
    rosterSheet: sheet("rosters", "DIV 1", "A2"),
    applicationFormId: null,
    ...overrides,
  };
}
