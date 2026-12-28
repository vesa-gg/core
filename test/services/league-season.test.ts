import { DB, LeagueSeasonInsert, LeagueSeasonRecord } from "../../src/db/db";
import { LeagueApplicationRepository } from "../../src/repositories/league-application.repository";
import { SheetsClient } from "../../src/google/sheets-client";
import { AuthService, UnauthorizedError } from "../../src/services/auth";
import { Actor } from "../../src/types/discord-ref";
import {
  CreateSeasonInput,
  LeagueSeasonService,
  MatchDayInput,
  parseSpreadsheetId,
  SeasonSetupError,
} from "../../src/services/league-season";

import { numberMatchDays } from "../../src/services/league-schedule-rules";
import {
  asInput,
  matchDay,
  night,
  storedSchedule,
  usualSchedule,
} from "../mocks/league-season.mock";

// Realistic 44-character spreadsheet IDs.
const SIGNUPS_ID = "1SignupsAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const SUBLOG_ID = "1SubLogBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
const ROSTERS_ID = "1RostersCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC";
const sheetUrl = (id: string) =>
  `https://docs.google.com/spreadsheets/d/${id}/edit?gid=0#gid=0`;

const TABS: Record<string, string[]> = {
  [SIGNUPS_ID]: ["Discord Submittals", "Sheet19", "TEAM LISTS"],
  [SUBLOG_ID]: [
    "Available Subs",
    "Roster Change Requests",
    "DIV 1 Log",
    "DIV 2 Log",
  ],
  [ROSTERS_ID]: ["Live Standings", "DIV 1", "DIV 2"],
};

const S15_ROSTERS_ID = "1S15RostersDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD";
const S15: LeagueSeasonRecord = {
  id: "s15",
  name: "S15",
  signupStartDate: "2026-07-22T04:00:00+00:00",
  signupPrioEndDate: "2026-08-05T04:00:00+00:00",
  signupEndDate: "2026-08-06T04:00:00+00:00",
  startDate: "2026-08-10T04:00:00+00:00",
  endDate: "2026-10-09T12:00:00+00:00",
  rules: { rosterChangeLimit: 2, reviewCutoff: "19:00" },
  schedule: storedSchedule(usualSchedule("2026-08-10T16:00:00Z")),
  signupSheet: {
    id: "row-signup",
    spreadsheetId: "a",
    tabName: "Discord Submittals",
    rangeStart: "A1",
  },
  subSheet: {
    id: "row-sub",
    spreadsheetId: "b",
    tabName: "DIV 1 Log",
    rangeStart: "A1",
  },
  rosterChangeSheet: {
    id: "row-change",
    spreadsheetId: "b",
    tabName: "Roster Change Requests",
    rangeStart: "A1",
  },
  rosterSheet: {
    id: "row-roster",
    spreadsheetId: S15_ROSTERS_ID,
    tabName: "DIV 1",
    rangeStart: "A2",
  },
  applicationFormId: null,
};

const S14: LeagueSeasonRecord = {
  id: "s14",
  name: "S14",
  signupStartDate: "2026-03-01T05:00:00+00:00",
  signupPrioEndDate: "2026-03-10T05:00:00+00:00",
  signupEndDate: "2026-03-12T05:00:00+00:00",
  startDate: "2026-03-16T04:00:00+00:00",
  endDate: "2026-05-15T12:00:00+00:00",
  rules: { rosterChangeLimit: 2, reviewCutoff: "19:00" },
  schedule: storedSchedule(usualSchedule("2026-03-16T16:00:00Z")),
  signupSheet: { ...S15.signupSheet, id: "s14-signup", spreadsheetId: "s14a" },
  subSheet: { ...S15.subSheet, id: "s14-sub", spreadsheetId: "s14b" },
  rosterChangeSheet: {
    ...S15.rosterChangeSheet,
    id: "s14-change",
    spreadsheetId: "s14b",
  },
  rosterSheet: { ...S15.rosterSheet, id: "s14-roster", spreadsheetId: "s14c" },
  applicationFormId: null,
};

const S16: CreateSeasonInput = {
  name: "S16",
  signupStartDate: new Date("2026-12-13T05:00:00Z"),
  signupPrioEndDate: new Date("2026-12-27T05:00:00Z"),
  signupEndDate: new Date("2026-12-28T05:00:00Z"),
  startDate: new Date("2027-01-04T05:00:00Z"),
  endDate: new Date("2027-03-05T13:00:00Z"),
  schedule: usualSchedule("2027-01-04T17:00:00Z"),
  spreadsheets: {
    signups: sheetUrl(SIGNUPS_ID),
    subLog: sheetUrl(SUBLOG_ID),
    // A bare ID works too.
    rosters: ROSTERS_ID,
  },
};

/** Before S15 starts, and after. */
const BEFORE_S15 = new Date("2026-08-01T00:00:00Z");
const DURING_S15 = new Date("2026-08-15T00:00:00Z");

const HEAD_OF_LEAGUE_ROLE = "head-of-league";
const SEASON_MANAGER_ROLE = "season-manager";
const LEAGUE_ADMIN_ROLE = "league-admin";
const HEAD_OF_LEAGUE: Actor = {
  id: "head",
  displayName: "Head of League",
  roleIds: [HEAD_OF_LEAGUE_ROLE],
};
/** Holds manage_seasons without league_admin. */
const SEASON_MANAGER: Actor = {
  id: "season-manager",
  displayName: "Season manager",
  roleIds: [SEASON_MANAGER_ROLE],
};
const LEAGUE_ADMIN: Actor = {
  id: "admin",
  displayName: "League admin",
  roleIds: [LEAGUE_ADMIN_ROLE],
};
const SCRIM_ADMIN: Actor = {
  id: "scrims",
  displayName: "Scrim admin",
  roleIds: ["scrim-admin"],
};
const GRANTS: Record<string, string[]> = {
  [HEAD_OF_LEAGUE_ROLE]: ["league_admin", "manage_seasons"],
  [SEASON_MANAGER_ROLE]: ["manage_seasons"],
  [LEAGUE_ADMIN_ROLE]: ["league_admin"],
};

describe("parseSpreadsheetId", () => {
  it.each([
    [sheetUrl(SIGNUPS_ID), SIGNUPS_ID],
    [`https://docs.google.com/spreadsheets/d/${SIGNUPS_ID}`, SIGNUPS_ID],
    [
      `https://docs.google.com/spreadsheets/u/1/d/${SIGNUPS_ID}/edit`,
      SIGNUPS_ID,
    ],
    [`  ${SIGNUPS_ID}  `, SIGNUPS_ID],
  ])("reads %s", (link, id) => {
    expect(parseSpreadsheetId(link)).toBe(id);
  });

  it.each(["", "S16 signups", "https://example.com/not-a-sheet"])(
    "rejects %p",
    (link) => {
      expect(parseSpreadsheetId(link)).toBeNull();
    },
  );
});

describe("LeagueSeasonService", () => {
  const holds = (actor: Actor, permission: string) =>
    actor.roleIds.some((r) => GRANTS[r]?.includes(permission));
  const authService = {
    can: jest.fn(async (actor: Actor, permission: string) =>
      holds(actor, permission),
    ),
    requirePermission: jest.fn(async (actor: Actor, permission: string) => {
      if (!holds(actor, permission)) {
        throw new UnauthorizedError(permission as "league_admin");
      }
    }),
  } as unknown as AuthService;
  let sheets: jest.Mocked<SheetsClient>;
  let db: {
    getLeagueSeasons: jest.Mock;
    insertLeagueSeason: jest.Mock;
    updateLeagueSeason: jest.Mock;
    customQuery: jest.Mock;
  };
  let forms: { getForm: jest.Mock };
  let service: LeagueSeasonService;

  beforeEach(() => {
    sheets = {
      appendRow: jest.fn(),
      getValues: jest.fn(),
      updateRow: jest.fn(),
      getSheetTitles: jest.fn(async (id: string) => {
        if (!TABS[id]) throw new Error("404 NOT_FOUND");
        return TABS[id];
      }),
      canEdit: jest.fn().mockResolvedValue(true),
    };
    db = {
      getLeagueSeasons: jest.fn().mockResolvedValue([S15]),
      insertLeagueSeason: jest.fn().mockResolvedValue("s16"),
      updateLeagueSeason: jest.fn().mockResolvedValue({ newMatchDayIds: [] }),
      // Which match days have a round on the lobby board: none.
      customQuery: jest.fn().mockResolvedValue({ league_lobby_boards: [] }),
    };
    forms = {
      getForm: jest.fn(async (id: string) =>
        id === "form-1" ? { id, name: "S16 application" } : null,
      ),
    };
    service = new LeagueSeasonService(
      db as unknown as DB,
      authService,
      sheets,
      forms as unknown as LeagueApplicationRepository,
    );
  });

  describe("createSeason", () => {
    it("links all four sheets into the three linked spreadsheets", async () => {
      const result = await service.createSeason(HEAD_OF_LEAGUE, S16);

      const insert: LeagueSeasonInsert = db.insertLeagueSeason.mock.calls[0][0];
      expect(insert).toEqual({
        name: "S16",
        applicationFormId: null,
        signupStartDate: S16.signupStartDate,
        signupPrioEndDate: S16.signupPrioEndDate,
        signupEndDate: S16.signupEndDate,
        startDate: S16.startDate,
        endDate: S16.endDate,
        rules: { rosterChangeLimit: 2, reviewCutoff: "19:00" },
        schedule: numberMatchDays(S16.schedule),
        signupSheet: {
          name: "S16 signup sheet",
          spreadsheetId: SIGNUPS_ID,
          tabName: "Discord Submittals",
          rangeStart: "A1",
        },
        subSheet: {
          name: "S16 sub request",
          spreadsheetId: SUBLOG_ID,
          tabName: "DIV 1 Log",
          rangeStart: "A1",
        },
        rosterChangeSheet: {
          name: "S16 roster change",
          spreadsheetId: SUBLOG_ID,
          tabName: "Roster Change Requests",
          rangeStart: "A1",
        },
        rosterSheet: {
          name: "S16 roster",
          spreadsheetId: ROSTERS_ID,
          tabName: "DIV 1",
          rangeStart: "A2",
        },
      });
      expect(result).toEqual({
        seasonId: "s16",
        name: "S16",
        dates: {
          signupStartDate: S16.signupStartDate,
          signupPrioEndDate: S16.signupPrioEndDate,
          signupEndDate: S16.signupEndDate,
          startDate: S16.startDate,
          endDate: S16.endDate,
        },
        rules: { rosterChangeLimit: 2, reviewCutoff: "19:00" },
        spreadsheetIds: {
          signups: SIGNUPS_ID,
          subLog: SUBLOG_ID,
          rosters: ROSTERS_ID,
        },
        applicationFormId: null,
      });
    });

    it("sets the application form when given one", async () => {
      const result = await service.createSeason(HEAD_OF_LEAGUE, {
        ...S16,
        applicationFormId: "form-1",
      });
      expect(db.insertLeagueSeason.mock.calls[0][0].applicationFormId).toBe(
        "form-1",
      );
      expect(result.applicationFormId).toBe("form-1");
    });

    it("rejects a view-only spreadsheet before creating anything", async () => {
      sheets.canEdit.mockImplementation(
        async (id: string) => id !== SIGNUPS_ID,
      );
      await expect(service.createSeason(HEAD_OF_LEAGUE, S16)).rejects.toThrow(
        "The service account can only view the Signups spreadsheet.",
      );
      expect(db.insertLeagueSeason).not.toHaveBeenCalled();
    });

    it("creates a season with no form when the form id is blank", async () => {
      const result = await service.createSeason(HEAD_OF_LEAGUE, {
        ...S16,
        applicationFormId: "",
      });
      expect(forms.getForm).not.toHaveBeenCalled();
      expect(
        db.insertLeagueSeason.mock.calls[0][0].applicationFormId,
      ).toBeNull();
      expect(result.applicationFormId).toBeNull();
    });

    it("rejects an application form that doesn't exist", async () => {
      await expect(
        service.createSeason(HEAD_OF_LEAGUE, {
          ...S16,
          applicationFormId: "missing",
        }),
      ).rejects.toThrow("That application form doesn't exist.");
      expect(db.insertLeagueSeason).not.toHaveBeenCalled();
    });

    it("uses the default for a rule setting passed as undefined", async () => {
      const { rules } = await service.createSeason(HEAD_OF_LEAGUE, {
        ...S16,
        rules: { rosterChangeLimit: 4, reviewCutoff: undefined },
      });
      expect(rules).toEqual({ rosterChangeLimit: 4, reviewCutoff: "19:00" });
    });

    it("rejects a duplicate season name", async () => {
      await expect(
        service.createSeason(HEAD_OF_LEAGUE, { ...S16, name: "s15" }),
      ).rejects.toThrow("A season named S15 already exists.");
      expect(db.insertLeagueSeason).not.toHaveBeenCalled();
    });

    it("rejects a signup window that overlaps another season", async () => {
      await expect(
        service.createSeason(HEAD_OF_LEAGUE, {
          ...S16,
          signupStartDate: new Date("2026-08-01T00:00:00Z"),
        }),
      ).rejects.toThrow(/overlap S15/);
      expect(db.insertLeagueSeason).not.toHaveBeenCalled();
    });

    it.each([
      [
        "prio ends before signups open",
        { signupPrioEndDate: new Date("2026-12-01T00:00:00Z") },
        "Prio signups can't end before signups open.",
      ],
      [
        "signups close before prio ends",
        { signupEndDate: new Date("2026-12-20T00:00:00Z") },
        "Signups can't close before prio signups end.",
      ],
      [
        "the season starts before signups open",
        { startDate: new Date("2026-12-01T00:00:00Z") },
        "The season must start after signups open.",
      ],
      [
        "a date is invalid",
        { startDate: new Date("nope") },
        "startDate is not a valid date.",
      ],
    ])("rejects dates where %s", async (_label, override, message) => {
      await expect(
        service.createSeason(HEAD_OF_LEAGUE, { ...S16, ...override }),
      ).rejects.toThrow(message);
      expect(db.insertLeagueSeason).not.toHaveBeenCalled();
    });

    const FIRST = "2027-01-04T17:00:00Z";
    const withNight = (
      days: MatchDayInput[],
      index: number,
      division: "Division1" | "Division3",
      start: Date,
    ) =>
      days.map((day, i) =>
        i === index
          ? { ...day, startTimes: { ...day.startTimes, [division]: start } }
          : day,
      );

    it.each([
      [
        "no placements or Match Point",
        [matchDay("regular", FIRST, 0)],
        ["regular 1"],
      ],
      [
        "several Match Point days",
        [
          matchDay("placement", FIRST, 0),
          matchDay("regular", FIRST, 7),
          matchDay("regular", FIRST, 14),
          matchDay("match_point", FIRST, 21),
          matchDay("match_point", FIRST, 28),
        ],
        [
          "placement 1",
          "regular 1",
          "regular 2",
          "match_point 1",
          "match_point 2",
        ],
      ],
    ])("takes a schedule with %s", async (_label, schedule, numbers) => {
      await service.createSeason(HEAD_OF_LEAGUE, { ...S16, schedule });
      const insert: LeagueSeasonInsert = db.insertLeagueSeason.mock.calls[0][0];
      expect(insert.schedule.map((d) => `${d.type} ${d.number}`)).toEqual(
        numbers,
      );
    });

    it.each<[string, Partial<CreateSeasonInput>, string]>([
      [
        "the season ends before signups close",
        {
          signupEndDate: new Date("2027-03-20T04:00:00Z"),
        },
        "The season can't end before signups close.",
      ],
      [
        "the season ends under 12 hours after the last games",
        { endDate: new Date("2027-03-05T12:59:00Z") },
        "The season must end at least 12 hours after Match Point's last games start.",
      ],
      [
        "the season starts on another day than its first match day",
        { startDate: new Date("2027-01-03T05:00:00Z") },
        "The season start (2027-01-03) must be the day of Placement Day 1 (2027-01-04).",
      ],
      [
        "the first match day is before the season starts",
        { startDate: new Date("2027-01-05T05:00:00Z") },
        "Placement Day 1 (2027-01-04) can't be before the season starts (2027-01-05).",
      ],
      [
        "the season starts later than the first games",
        { startDate: new Date("2027-01-05T02:00:00Z") },
        "The season can't start later than Placement Day 1's first games.",
      ],
      [
        "a placement day starts at different times",
        {
          schedule: withNight(
            usualSchedule(FIRST),
            1,
            "Division1",
            new Date("2027-01-07T02:00:00Z"),
          ),
        },
        "Placement Day 2 must start at the same time for every division.",
      ],
      [
        "there is no regular week",
        { schedule: [matchDay("placement", FIRST, 0)] },
        "The schedule needs at least one regular week.",
      ],
      [
        "there are no match days",
        { schedule: [] },
        "at least one regular week",
      ],
      [
        "types are out of order",
        {
          schedule: [
            matchDay("regular", FIRST, 0),
            matchDay("placement", FIRST, 7),
          ],
        },
        "Match days must go in order: placement days, then regular weeks, then Match Point.",
      ],
      [
        "a week starts before the one before it",
        {
          schedule: [
            matchDay("regular", FIRST, 0),
            matchDay("regular", FIRST, 14),
            matchDay("regular", FIRST, 7),
          ],
        },
        "Week 3 must start after Week 2 (Division 1).",
      ],
      [
        "a division has no start time",
        {
          schedule: withNight(
            usualSchedule(FIRST),
            4,
            "Division3",
            new Date("nope"),
          ),
        },
        "Week 1 needs a start time for Division 3.",
      ],
      [
        "the roster change limit is negative",
        { rules: { rosterChangeLimit: -1 } },
        "The roster change limit must be a whole number, 0 or more.",
      ],
      [
        "the review cutoff isn't a time",
        { rules: { reviewCutoff: "7 PM" } },
        "The review cutoff must be a time of day, like 19:00.",
      ],
    ])(
      "rejects a schedule or settings where %s",
      async (_l, override, message) => {
        await expect(
          service.createSeason(HEAD_OF_LEAGUE, { ...S16, ...override }),
        ).rejects.toThrow(message);
        expect(db.insertLeagueSeason).not.toHaveBeenCalled();
      },
    );

    it("lets one division's postponed night fall after another's next week", async () => {
      // Division 1's Week 1 moves to the Friday after Week 2 starts.
      const schedule = withNight(
        usualSchedule(FIRST),
        4,
        "Division1",
        night(FIRST, 22),
      );
      await expect(
        service.createSeason(HEAD_OF_LEAGUE, { ...S16, schedule }),
      ).resolves.toMatchObject({ seasonId: "s16" });
    });

    it("rejects a link that isn't a Google Sheets link", async () => {
      await expect(
        service.createSeason(HEAD_OF_LEAGUE, {
          ...S16,
          spreadsheets: { ...S16.spreadsheets, subLog: "the sub log" },
        }),
      ).rejects.toThrow("The Sub Input Log link isn't a Google Sheets link.");
      expect(sheets.getSheetTitles).not.toHaveBeenCalled();
    });

    it("rejects the same spreadsheet linked twice", async () => {
      await expect(
        service.createSeason(HEAD_OF_LEAGUE, {
          ...S16,
          spreadsheets: { ...S16.spreadsheets, rosters: SIGNUPS_ID },
        }),
      ).rejects.toThrow(
        "The Signups and Rosters links are the same spreadsheet.",
      );
    });

    it("rejects a spreadsheet already linked to another season", async () => {
      await expect(
        service.createSeason(HEAD_OF_LEAGUE, {
          ...S16,
          spreadsheets: {
            ...S16.spreadsheets,
            rosters: sheetUrl(S15_ROSTERS_ID),
          },
        }),
      ).rejects.toThrow(
        "The Rosters spreadsheet is already linked to S15. Copy a fresh one from the template.",
      );
      expect(db.insertLeagueSeason).not.toHaveBeenCalled();
    });

    it("explains a spreadsheet missing a required tab", async () => {
      sheets.getSheetTitles.mockImplementation(async (id: string) =>
        id === SUBLOG_ID ? ["Available Subs", "DIV 1 Log"] : TABS[id],
      );
      await expect(service.createSeason(HEAD_OF_LEAGUE, S16)).rejects.toThrow(
        "The Sub Input Log spreadsheet is missing tab(s): Roster Change Requests.",
      );
      expect(db.insertLeagueSeason).not.toHaveBeenCalled();
    });

    it("explains when the service account can't open a spreadsheet", async () => {
      sheets.getSheetTitles.mockRejectedValueOnce(
        new Error("403 PERMISSION_DENIED"),
      );
      await expect(service.createSeason(HEAD_OF_LEAGUE, S16)).rejects.toThrow(
        /service account can't open the Signups spreadsheet\. .*share the spreadsheet with the service account/,
      );
      expect(db.insertLeagueSeason).not.toHaveBeenCalled();
    });
  });

  describe("permissions", () => {
    it("creates a season for any manage_seasons holder", async () => {
      await expect(
        service.createSeason(SEASON_MANAGER, S16),
      ).resolves.toMatchObject({ seasonId: "s16" });
    });

    it("refuses other league admins before reading anything", async () => {
      for (const actor of [LEAGUE_ADMIN, SCRIM_ADMIN]) {
        await expect(service.createSeason(actor, S16)).rejects.toThrow(
          UnauthorizedError,
        );
      }
      await expect(
        service.updateSeason(LEAGUE_ADMIN, "S15", { name: "S15b" }),
      ).rejects.toThrow(UnauthorizedError);
      expect(sheets.getSheetTitles).not.toHaveBeenCalled();
      expect(db.getLeagueSeasons).not.toHaveBeenCalled();
      expect(db.insertLeagueSeason).not.toHaveBeenCalled();
      expect(db.updateLeagueSeason).not.toHaveBeenCalled();
    });

    it("lists seasons for any league_admin or manage_seasons holder, and no one else", async () => {
      await expect(service.getSeasons(LEAGUE_ADMIN)).resolves.toEqual([S15]);
      await expect(service.getSeasons(SEASON_MANAGER)).resolves.toEqual([S15]);
      await expect(service.getSeasons(SCRIM_ADMIN)).rejects.toThrow(
        UnauthorizedError,
      );
    });
  });

  describe("updateSeason", () => {
    beforeEach(() => {
      db.getLeagueSeasons.mockResolvedValue([S15, S14]);
    });

    it("updates only the given dates after validating the merged result", async () => {
      const newClose = new Date("2026-08-09T04:00:00Z");
      const { season, changed } = await service.updateSeason(
        HEAD_OF_LEAGUE,
        "S15",
        {
          dates: {
            signupEndDate: newClose,
            // Same as now: not written, not reported.
            startDate: new Date(S15.startDate),
          },
        },
      );
      expect(db.updateLeagueSeason).toHaveBeenCalledWith("s15", {
        dates: { signupEndDate: newClose },
      });
      expect(season.signupEndDate).toBe(newClose.toISOString());
      expect(changed).toEqual(["signupEndDate"]);
      expect(sheets.getSheetTitles).not.toHaveBeenCalled();
    });

    it("renames the season and its sheet rows", async () => {
      const { season, changed } = await service.updateSeason(
        HEAD_OF_LEAGUE,
        "s15",
        { name: " S15 Split 2 " },
      );
      expect(db.updateLeagueSeason).toHaveBeenCalledWith("s15", {
        name: "S15 Split 2",
        sheets: [
          {
            id: "row-signup",
            name: "S15 Split 2 signup sheet",
            spreadsheetId: "a",
            tabName: "Discord Submittals",
            rangeStart: "A1",
          },
          {
            id: "row-sub",
            name: "S15 Split 2 sub request",
            spreadsheetId: "b",
            tabName: "DIV 1 Log",
            rangeStart: "A1",
          },
          {
            id: "row-change",
            name: "S15 Split 2 roster change",
            spreadsheetId: "b",
            tabName: "Roster Change Requests",
            rangeStart: "A1",
          },
          {
            id: "row-roster",
            name: "S15 Split 2 roster",
            spreadsheetId: S15_ROSTERS_ID,
            tabName: "DIV 1",
            rangeStart: "A2",
          },
        ],
      });
      expect(season.name).toBe("S15 Split 2");
      expect(changed).toEqual(["name"]);
    });

    it("repoints both sheets in the Sub Input Log to the template's tabs", async () => {
      // An older season whose rows name other tabs.
      db.getLeagueSeasons.mockResolvedValue([
        {
          ...S15,
          subSheet: { ...S15.subSheet, tabName: "Sheet2", rangeStart: "B2" },
          rosterChangeSheet: { ...S15.rosterChangeSheet, tabName: "Sheet3" },
        },
        S14,
      ]);
      const { season: updated, changed } = await service.updateSeason(
        HEAD_OF_LEAGUE,
        "S15",
        { spreadsheets: { subLog: sheetUrl(SUBLOG_ID) } },
      );
      expect(changed).toEqual(["subLog"]);
      expect(sheets.getSheetTitles.mock.calls).toEqual([[SUBLOG_ID]]);
      expect(sheets.canEdit.mock.calls).toEqual([[SUBLOG_ID]]);
      expect(db.updateLeagueSeason).toHaveBeenCalledWith("s15", {
        sheets: [
          {
            id: "row-sub",
            name: "S15 sub request",
            spreadsheetId: SUBLOG_ID,
            tabName: "DIV 1 Log",
            rangeStart: "A1",
          },
          {
            id: "row-change",
            name: "S15 roster change",
            spreadsheetId: SUBLOG_ID,
            tabName: "Roster Change Requests",
            rangeStart: "A1",
          },
        ],
      });
      expect(updated.subSheet).toEqual({
        ...S15.subSheet,
        spreadsheetId: SUBLOG_ID,
      });
      expect(updated.rosterChangeSheet.tabName).toBe("Roster Change Requests");
      expect(updated.signupSheet).toEqual(S15.signupSheet);
    });

    it("rejects a view-only spreadsheet", async () => {
      sheets.canEdit.mockResolvedValueOnce(false);
      await expect(
        service.updateSeason(HEAD_OF_LEAGUE, "S15", {
          spreadsheets: { rosters: ROSTERS_ID },
        }),
      ).rejects.toThrow(
        "The service account can only view the Rosters spreadsheet. Share it with the service account as an Editor.",
      );
      expect(db.updateLeagueSeason).not.toHaveBeenCalled();
    });

    it("treats a blank form id as no form", async () => {
      db.getLeagueSeasons.mockResolvedValue([
        { ...S15, applicationFormId: "form-1" },
        S14,
      ]);
      const { changed } = await service.updateSeason(HEAD_OF_LEAGUE, "S15", {
        applicationFormId: "  ",
      });
      expect(changed).toEqual(["applicationForm"]);
      expect(forms.getForm).not.toHaveBeenCalled();
      expect(db.updateLeagueSeason).toHaveBeenCalledWith("s15", {
        applicationFormId: null,
      });
    });

    it("treats values equal to the current ones as no change", async () => {
      const { season, changed } = await service.updateSeason(
        HEAD_OF_LEAGUE,
        "S15",
        {
          name: "S15",
          dates: { signupStartDate: new Date(S15.signupStartDate) },
          spreadsheets: { rosters: sheetUrl(S15_ROSTERS_ID) },
          applicationFormId: null,
        },
      );
      expect(changed).toEqual([]);
      expect(season).toEqual(S15);
      expect(sheets.getSheetTitles).not.toHaveBeenCalled();
      expect(db.updateLeagueSeason).not.toHaveBeenCalled();
    });

    it("rejects a new link the service account can't use", async () => {
      sheets.getSheetTitles.mockResolvedValueOnce(["Sheet1"]);
      await expect(
        service.updateSeason(HEAD_OF_LEAGUE, "S15", {
          spreadsheets: { rosters: ROSTERS_ID },
        }),
      ).rejects.toThrow("The Rosters spreadsheet is missing tab(s): DIV 1.");
      expect(db.updateLeagueSeason).not.toHaveBeenCalled();
    });

    it("rejects another season's spreadsheet", async () => {
      db.getLeagueSeasons.mockResolvedValue([
        S15,
        {
          ...S14,
          rosterSheet: { ...S14.rosterSheet, spreadsheetId: ROSTERS_ID },
        },
      ]);
      await expect(
        service.updateSeason(HEAD_OF_LEAGUE, "S15", {
          spreadsheets: { rosters: ROSTERS_ID },
        }),
      ).rejects.toThrow(
        "The Rosters spreadsheet is already linked to S14. Copy a fresh one from the template.",
      );
      expect(db.updateLeagueSeason).not.toHaveBeenCalled();
    });

    it("rejects pointing two spreadsheets at the same file", async () => {
      await expect(
        service.updateSeason(HEAD_OF_LEAGUE, "S15", {
          spreadsheets: {
            rosters: sheetUrl(S15_ROSTERS_ID),
            signups: S15_ROSTERS_ID,
          },
        }),
      ).rejects.toThrow(
        "The Signups and Rosters links are the same spreadsheet.",
      );
    });

    it("rejects renaming onto another season's name", async () => {
      await expect(
        service.updateSeason(HEAD_OF_LEAGUE, "S15", { name: "s14" }),
      ).rejects.toThrow("A season named S14 already exists.");
      await expect(
        service.updateSeason(HEAD_OF_LEAGUE, "S15", { name: "  " }),
      ).rejects.toThrow("Season name is required.");
      expect(db.updateLeagueSeason).not.toHaveBeenCalled();
    });

    it("rejects dates that overlap another season or are out of order", async () => {
      await expect(
        service.updateSeason(HEAD_OF_LEAGUE, "S15", {
          dates: { signupStartDate: new Date("2026-03-05T00:00:00Z") },
        }),
      ).rejects.toThrow(/overlap S14/);
      await expect(
        service.updateSeason(HEAD_OF_LEAGUE, "S15", {
          dates: { signupEndDate: new Date("2026-07-01T00:00:00Z") },
        }),
      ).rejects.toThrow(SeasonSetupError);
      expect(db.updateLeagueSeason).not.toHaveBeenCalled();
    });

    it("sets and clears the application form", async () => {
      const set = await service.updateSeason(HEAD_OF_LEAGUE, "S15", {
        applicationFormId: "form-1",
      });
      expect(set.changed).toEqual(["applicationForm"]);
      expect(set.season.applicationFormId).toBe("form-1");
      expect(db.updateLeagueSeason).toHaveBeenLastCalledWith("s15", {
        applicationFormId: "form-1",
      });

      db.getLeagueSeasons.mockResolvedValue([
        { ...S15, applicationFormId: "form-1" },
        S14,
      ]);
      const cleared = await service.updateSeason(HEAD_OF_LEAGUE, "S15", {
        applicationFormId: null,
      });
      expect(cleared.changed).toEqual(["applicationForm"]);
      expect(db.updateLeagueSeason).toHaveBeenLastCalledWith("s15", {
        applicationFormId: null,
      });
    });

    it("rejects an application form that doesn't exist", async () => {
      await expect(
        service.updateSeason(HEAD_OF_LEAGUE, "S15", {
          applicationFormId: "missing",
        }),
      ).rejects.toThrow("That application form doesn't exist.");
      expect(db.updateLeagueSeason).not.toHaveBeenCalled();
    });

    it("reports every kind of change in a fixed order", async () => {
      const { changed } = await service.updateSeason(
        HEAD_OF_LEAGUE,
        "S15",
        {
          applicationFormId: "form-1",
          spreadsheets: { rosters: ROSTERS_ID, signups: SIGNUPS_ID },
          rules: { reviewCutoff: "18:30", rosterChangeLimit: 3 },
          schedule: {
            loaded: S15.schedule,
            matchDays: asInput(S15.schedule).slice(0, -1),
          },
          dates: { startDate: new Date("2026-08-10T16:00:00Z") },
          name: "S15b",
        },
        BEFORE_S15,
      );
      expect(changed).toEqual([
        "name",
        "startDate",
        "schedule",
        "rosterChangeLimit",
        "reviewCutoff",
        "signups",
        "rosters",
        "applicationForm",
      ]);
    });

    describe("schedule", () => {
      const edit = (
        matchDays: MatchDayInput[],
        now: Date,
        dates?: { startDate?: Date; endDate?: Date },
      ) =>
        service.updateSeason(
          HEAD_OF_LEAGUE,
          "S15",
          { dates, schedule: { loaded: S15.schedule, matchDays } },
          now,
        );
      const FIRST = "2026-08-10T16:00:00Z";
      const days = () => asInput(S15.schedule);

      it("saves only the days that changed", async () => {
        const postponed = days();
        postponed[5] = matchDay("regular", FIRST, 22, "regular-2");
        const { changed } = await edit(postponed, DURING_S15);
        expect(changed).toEqual(["schedule"]);
        expect(db.updateLeagueSeason).toHaveBeenCalledWith("s15", {
          schedule: { save: [{ ...postponed[5], number: 2 }], removeIds: [] },
        });
      });

      it("renumbers later days of the type when one is removed", async () => {
        await edit(
          days().filter((day) => day.id !== "regular-4"),
          DURING_S15,
        );
        const { schedule } = db.updateLeagueSeason.mock.calls[0][1];
        expect(schedule.removeIds).toEqual(["regular-4"]);
        expect(
          schedule.save.map((d: { id: string; number: number }) => [
            d.id,
            d.number,
          ]),
        ).toEqual([
          ["regular-5", 4],
          ["regular-6", 5],
        ]);
      });

      it("refuses to remove a placement day with a round on the lobby board", async () => {
        db.customQuery.mockResolvedValue({
          league_lobby_boards: [{ match_day_id: "placement-2" }],
        });
        const message =
          "Placement Day 2 can't be removed: it has a round on the lobby board. It can still be postponed.";
        const rest = days().filter((day) => day.id !== "placement-2");
        await expect(edit(rest, BEFORE_S15)).rejects.toThrow(message);
        expect(db.updateLeagueSeason).not.toHaveBeenCalled();

        // Postponing it is fine, and doesn't ask.
        db.customQuery.mockClear();
        const postponed = days();
        postponed[1] = {
          ...postponed[1],
          startTimes: matchDay("placement", FIRST, 3).startTimes,
        };
        await edit(postponed, BEFORE_S15);
        expect(db.customQuery).not.toHaveBeenCalled();
      });

      it("refuses it too when the round was started during the save", async () => {
        db.customQuery
          .mockResolvedValueOnce({ league_lobby_boards: [] })
          .mockResolvedValueOnce({
            league_lobby_boards: [{ match_day_id: "placement-2" }],
          });
        db.updateLeagueSeason.mockRejectedValue(
          new Error(
            'Graph ql error: Foreign key violation. ... "league_lobby_boards_match_day_id_fkey"',
          ),
        );
        await expect(
          edit(
            days().filter((day) => day.id !== "placement-2"),
            BEFORE_S15,
          ),
        ).rejects.toThrow("Placement Day 2 can't be removed");
      });

      it("returns the saved schedule, with new days' ids", async () => {
        const added = days();
        added.splice(10, 0, matchDay("regular", FIRST, 52));
        added.push(matchDay("match_point", FIRST, 63));
        db.updateLeagueSeason.mockResolvedValue({
          newMatchDayIds: ["new-week", "new-match-point"],
        });
        const { season } = await edit(added, DURING_S15, {
          endDate: new Date("2026-10-20T04:00:00Z"),
        });
        const ids = added.map((day) => day.id);
        ids[10] = "new-week";
        ids[12] = "new-match-point";
        expect(season.schedule.map((day) => day.id)).toEqual(ids);
        expect(season.schedule[12]).toMatchObject({
          type: "match_point",
          number: 2,
          startTimes: {
            Division1: added[12].startTimes.Division1.toISOString(),
          },
        });
        // Nothing is read after the save, so nothing can fail once it's in.
        expect(db.getLeagueSeasons).toHaveBeenCalledTimes(1);
      });

      it("refuses an edit made from an older copy of the schedule", async () => {
        await expect(
          service.updateSeason(HEAD_OF_LEAGUE, "S15", {
            schedule: {
              loaded: S15.schedule.slice(0, -1),
              matchDays: days(),
            },
          }),
        ).rejects.toThrow("Someone changed this season's schedule");
        expect(db.updateLeagueSeason).not.toHaveBeenCalled();
      });

      it("refuses a match day that isn't in the schedule", async () => {
        await expect(
          edit(
            [...days(), matchDay("match_point", FIRST, 63, "someone-elses")],
            DURING_S15,
          ),
        ).rejects.toThrow("doesn't match a day in the season's schedule");
      });

      it("before the start, removes the first match day only along with the start date", async () => {
        const rest = days().slice(1);
        await expect(edit(rest, BEFORE_S15)).rejects.toThrow(
          "The season start (2026-08-10) must be the day of Placement Day 1 (2026-08-12).",
        );
        const { changed } = await edit(rest, BEFORE_S15, {
          startDate: new Date("2026-08-12T04:00:00Z"),
        });
        expect(changed).toEqual(["startDate", "schedule"]);
      });

      it("before the start, moves the first match day only along with the start date", async () => {
        const moved = days();
        moved[0] = matchDay("placement", FIRST, 1, "placement-1");
        await expect(edit(moved, BEFORE_S15)).rejects.toThrow(
          "must be the day of Placement Day 1",
        );
        await expect(
          edit(moved, BEFORE_S15, {
            startDate: new Date("2026-08-11T04:00:00Z"),
          }),
        ).resolves.toMatchObject({ changed: ["startDate", "schedule"] });
      });

      it("after the start, refuses to remove or replace the first match day", async () => {
        const message =
          "The season has started, so Placement Day 1 has to stay its first match day.";
        await expect(edit(days().slice(1), DURING_S15)).rejects.toThrow(
          message,
        );
        await expect(
          edit(
            [matchDay("placement", FIRST, 0), ...days().slice(1)],
            DURING_S15,
          ),
        ).rejects.toThrow(message);
      });

      it("after the start, refuses a new start date", async () => {
        await expect(
          service.updateSeason(
            HEAD_OF_LEAGUE,
            "S15",
            { dates: { startDate: new Date("2026-08-10T16:00:00Z") } },
            DURING_S15,
          ),
        ).rejects.toThrow(
          "The season has started, so its start date can't change.",
        );
      });

      it("after the start, the first match day can be postponed but not moved earlier", async () => {
        const postponed = days();
        postponed[0] = matchDay("placement", FIRST, 1, "placement-1");
        await expect(edit(postponed, DURING_S15)).resolves.toMatchObject({
          changed: ["schedule"],
          season: { startDate: S15.startDate },
        });
        // Later edits still save.
        db.getLeagueSeasons.mockResolvedValue([
          { ...S15, schedule: storedSchedule(postponed) },
          S14,
        ]);
        await expect(
          service.updateSeason(
            HEAD_OF_LEAGUE,
            "S15",
            { rules: { rosterChangeLimit: 3 } },
            DURING_S15,
          ),
        ).resolves.toMatchObject({ changed: ["rosterChangeLimit"] });

        const earlier = days();
        earlier[0] = matchDay("placement", FIRST, -1, "placement-1");
        db.getLeagueSeasons.mockResolvedValue([S15, S14]);
        await expect(edit(earlier, DURING_S15)).rejects.toThrow(
          "can't be before the season starts",
        );
      });
    });

    it("keeps a rule setting passed as undefined", async () => {
      const { season, changed } = await service.updateSeason(
        HEAD_OF_LEAGUE,
        "S15",
        { rules: { rosterChangeLimit: 3, reviewCutoff: undefined } },
      );
      expect(changed).toEqual(["rosterChangeLimit"]);
      expect(season.rules).toEqual({
        rosterChangeLimit: 3,
        reviewCutoff: "19:00",
      });
    });

    it("refuses signups closing after the season ends", async () => {
      await expect(
        service.updateSeason(HEAD_OF_LEAGUE, "S15", {
          dates: { signupEndDate: new Date("2026-10-10T04:00:00Z") },
        }),
      ).rejects.toThrow("The season can't end before signups close.");
    });

    it("rejects an unknown season", async () => {
      await expect(
        service.updateSeason(HEAD_OF_LEAGUE, "S99", {}),
      ).rejects.toThrow("No season named S99.");
    });
  });
});
