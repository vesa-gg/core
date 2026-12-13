import { DB, LeagueSeasonInsert, LeagueSeasonRecord } from "../../src/db/db";
import { SheetsClient } from "../../src/google/sheets-client";
import { AuthService, UnauthorizedError } from "../../src/services/auth";
import { Actor } from "../../src/types/discord-ref";
import {
  CreateSeasonInput,
  LeagueSeasonService,
  parseSpreadsheetId,
  SeasonSetupError,
} from "../../src/services/league-season";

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
  signupSheet: {
    spreadsheetId: "a",
    tabName: "Discord Submittals",
    rangeStart: "A1",
  },
  subSheet: { spreadsheetId: "b", tabName: "DIV 1 Log", rangeStart: "A1" },
  rosterChangeSheet: {
    spreadsheetId: "b",
    tabName: "Roster Change Requests",
    rangeStart: "A1",
  },
  rosterSheet: {
    spreadsheetId: S15_ROSTERS_ID,
    tabName: "DIV 1",
    rangeStart: "A2",
  },
};

const S16: CreateSeasonInput = {
  name: "S16",
  signupStartDate: new Date("2026-12-13T05:00:00Z"),
  signupPrioEndDate: new Date("2026-12-27T05:00:00Z"),
  signupEndDate: new Date("2026-12-28T05:00:00Z"),
  startDate: new Date("2027-01-04T05:00:00Z"),
  spreadsheets: {
    signups: sheetUrl(SIGNUPS_ID),
    subLog: sheetUrl(SUBLOG_ID),
    // A bare ID works too.
    rosters: ROSTERS_ID,
  },
};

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
    updateLeagueSeasonDates: jest.Mock;
  };
  let service: LeagueSeasonService;

  beforeEach(() => {
    sheets = {
      appendRow: jest.fn(),
      getValues: jest.fn(),
      getSheetTitles: jest.fn(async (id: string) => {
        if (!TABS[id]) throw new Error("404 NOT_FOUND");
        return TABS[id];
      }),
    };
    db = {
      getLeagueSeasons: jest.fn().mockResolvedValue([S15]),
      insertLeagueSeason: jest.fn().mockResolvedValue("s16"),
      updateLeagueSeasonDates: jest.fn().mockResolvedValue(undefined),
    };
    service = new LeagueSeasonService(db as unknown as DB, authService, sheets);
  });

  describe("createSeason", () => {
    it("links all four sheets into the three linked spreadsheets", async () => {
      const result = await service.createSeason(HEAD_OF_LEAGUE, S16);

      const insert: LeagueSeasonInsert = db.insertLeagueSeason.mock.calls[0][0];
      expect(insert).toEqual({
        name: "S16",
        signupStartDate: S16.signupStartDate,
        signupPrioEndDate: S16.signupPrioEndDate,
        signupEndDate: S16.signupEndDate,
        startDate: S16.startDate,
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
        },
        spreadsheetIds: {
          signups: SIGNUPS_ID,
          subLog: SUBLOG_ID,
          rosters: ROSTERS_ID,
        },
      });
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
        service.updateSeasonDates(LEAGUE_ADMIN, "S15", {}),
      ).rejects.toThrow(UnauthorizedError);
      expect(sheets.getSheetTitles).not.toHaveBeenCalled();
      expect(db.getLeagueSeasons).not.toHaveBeenCalled();
      expect(db.insertLeagueSeason).not.toHaveBeenCalled();
      expect(db.updateLeagueSeasonDates).not.toHaveBeenCalled();
    });

    it("lists seasons for any league_admin or manage_seasons holder, and no one else", async () => {
      await expect(service.getSeasons(LEAGUE_ADMIN)).resolves.toEqual([S15]);
      await expect(service.getSeasons(SEASON_MANAGER)).resolves.toEqual([S15]);
      await expect(service.getSeasons(SCRIM_ADMIN)).rejects.toThrow(
        UnauthorizedError,
      );
    });
  });

  describe("updateSeasonDates", () => {
    it("updates only the given dates after validating the merged result", async () => {
      const newClose = new Date("2026-08-09T04:00:00Z");
      const updated = await service.updateSeasonDates(HEAD_OF_LEAGUE, "S15", {
        signupEndDate: newClose,
      });
      expect(db.updateLeagueSeasonDates).toHaveBeenCalledWith("s15", {
        signupEndDate: newClose,
      });
      expect(updated.signupEndDate).toBe(newClose.toISOString());
    });

    it("rejects an update that makes the dates inconsistent", async () => {
      await expect(
        service.updateSeasonDates(HEAD_OF_LEAGUE, "S15", {
          signupEndDate: new Date("2026-07-01T00:00:00Z"),
        }),
      ).rejects.toThrow(SeasonSetupError);
      expect(db.updateLeagueSeasonDates).not.toHaveBeenCalled();
    });

    it("rejects an unknown season", async () => {
      await expect(
        service.updateSeasonDates(HEAD_OF_LEAGUE, "S99", {}),
      ).rejects.toThrow("No season named S99.");
    });
  });
});
