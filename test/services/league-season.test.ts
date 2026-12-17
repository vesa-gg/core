import { DB, LeagueSeasonInsert, LeagueSeasonRecord } from "../../src/db/db";
import { LeagueApplicationRepository } from "../../src/repositories/league-application.repository";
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
    updateLeagueSeason: jest.Mock;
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
      updateLeagueSeason: jest.fn().mockResolvedValue(undefined),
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
      const { changed } = await service.updateSeason(HEAD_OF_LEAGUE, "S15", {
        applicationFormId: "form-1",
        spreadsheets: { rosters: ROSTERS_ID, signups: SIGNUPS_ID },
        dates: { startDate: new Date("2026-08-11T04:00:00Z") },
        name: "S15b",
      });
      expect(changed).toEqual([
        "name",
        "startDate",
        "signups",
        "rosters",
        "applicationForm",
      ]);
    });

    it("rejects an unknown season", async () => {
      await expect(
        service.updateSeason(HEAD_OF_LEAGUE, "S99", {}),
      ).rejects.toThrow("No season named S99.");
    });
  });
});
