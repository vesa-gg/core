import { DB, LeagueSeasonInsert, LeagueSeasonRecord } from "../../src/db/db";
import {
  DriveClient,
  DriveFile,
  SPREADSHEET_MIME_TYPE,
} from "../../src/google/drive-client";
import { SheetsClient } from "../../src/google/sheets-client";
import { AuthService, UnauthorizedError } from "../../src/services/auth";
import { Actor } from "../../src/types/discord-ref";
import {
  LeagueSeasonService,
  NotSeasonCreatorError,
  SeasonSetupError,
} from "../../src/services/league-season";

const FORM = "application/vnd.google-apps.form";

const TEMPLATE_FILES: DriveFile[] = [
  {
    id: "tpl-signups",
    name: "S## Signups & Placement Matches",
    mimeType: SPREADSHEET_MIME_TYPE,
  },
  {
    id: "tpl-sublog",
    name: "S## Sub Input Log (Responses)",
    mimeType: SPREADSHEET_MIME_TYPE,
  },
  { id: "tpl-rosters", name: "S## Rosters", mimeType: SPREADSHEET_MIME_TYPE },
  { id: "tpl-subform", name: "S## League Available Sub Form", mimeType: FORM },
  {
    id: "old-copy",
    name: "Copy of Season 15 Rosters",
    mimeType: SPREADSHEET_MIME_TYPE,
  },
];

const TABS: Record<string, string[]> = {
  "tpl-signups": ["Discord Submittals", "Sheet19", "TEAM LISTS"],
  "tpl-sublog": [
    "Available Subs",
    "Roster Change Requests",
    "DIV 1 Log",
    "DIV 2 Log",
  ],
  "tpl-rosters": ["Live Standings", "DIV 1", "DIV 2"],
};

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
  rosterSheet: { spreadsheetId: "c", tabName: "DIV 1", rangeStart: "A2" },
};

const S16_DATES = {
  signupStartDate: new Date("2026-12-13T05:00:00Z"),
  signupPrioEndDate: new Date("2026-12-27T05:00:00Z"),
  signupEndDate: new Date("2026-12-28T05:00:00Z"),
  startDate: new Date("2027-01-04T05:00:00Z"),
};

const HEAD_OF_LEAGUE_OPS_ROLE = "head-of-league-ops";
const LEAGUE_ADMIN_ROLE = "league-admin";
const HEAD_OF_LEAGUE: Actor = {
  id: "head",
  displayName: "Head of League Operations",
  roleIds: [HEAD_OF_LEAGUE_OPS_ROLE],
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
/** Named by Discord ID, with no league role. */
const NAMED_CREATOR: Actor = {
  id: "171280984753307649",
  displayName: "Named creator",
  roleIds: [],
};
const CREATORS = {
  roleIds: [HEAD_OF_LEAGUE_OPS_ROLE],
  discordIds: [NAMED_CREATOR.id],
};
const GRANTS: Record<string, string[]> = {
  [HEAD_OF_LEAGUE_OPS_ROLE]: ["league_admin"],
  [LEAGUE_ADMIN_ROLE]: ["league_admin"],
};

describe("LeagueSeasonService", () => {
  const authService = {
    requirePermission: jest.fn(async (actor: Actor, permission: string) => {
      if (!actor.roleIds.some((r) => GRANTS[r]?.includes(permission))) {
        throw new UnauthorizedError(permission as "league_admin");
      }
    }),
  } as unknown as AuthService;
  let drive: jest.Mocked<DriveClient>;
  let sheets: jest.Mocked<SheetsClient>;
  let db: {
    getLeagueSeasons: jest.Mock;
    insertLeagueSeason: jest.Mock;
    updateLeagueSeasonDates: jest.Mock;
  };
  let service: LeagueSeasonService;

  beforeEach(() => {
    drive = {
      getFile: jest.fn().mockResolvedValue({
        id: "template-folder",
        name: "COPY THESE FOR NEW SEASON",
        mimeType: "application/vnd.google-apps.folder",
        parents: ["league-ops"],
      }),
      listFolder: jest.fn().mockResolvedValue(TEMPLATE_FILES),
      copyFile: jest.fn(
        async (fileId: string, name: string, _parentId: string) => ({
          id: `copy-of-${fileId}`,
          name,
          mimeType: SPREADSHEET_MIME_TYPE,
          webViewLink: `https://docs.google.com/spreadsheets/d/copy-of-${fileId}`,
        }),
      ),
      trashFile: jest.fn().mockResolvedValue(undefined),
    };
    sheets = {
      appendRow: jest.fn(),
      getValues: jest.fn(),
      getSheetTitles: jest.fn(async (id: string) => TABS[id] ?? []),
    };
    db = {
      getLeagueSeasons: jest.fn().mockResolvedValue([S15]),
      insertLeagueSeason: jest.fn().mockResolvedValue("s16"),
      updateLeagueSeasonDates: jest.fn().mockResolvedValue(undefined),
    };
    service = new LeagueSeasonService(
      db as unknown as DB,
      authService,
      drive,
      sheets,
      {
        templateFolderId: "template-folder",
      },
      CREATORS,
    );
  });

  describe("createSeason", () => {
    it("copies the three templates into the league folder and links all four sheets", async () => {
      const result = await service.createSeason(HEAD_OF_LEAGUE, {
        name: "S16",
        ...S16_DATES,
      });

      expect(drive.copyFile.mock.calls).toEqual([
        ["tpl-signups", "S16 Signups & Placement Matches", "league-ops"],
        ["tpl-sublog", "S16 Sub Input Log (Responses)", "league-ops"],
        ["tpl-rosters", "S16 Rosters", "league-ops"],
      ]);

      const insert: LeagueSeasonInsert = db.insertLeagueSeason.mock.calls[0][0];
      expect(insert).toEqual({
        name: "S16",
        ...S16_DATES,
        signupSheet: {
          name: "S16 signup sheet",
          spreadsheetId: "copy-of-tpl-signups",
          tabName: "Discord Submittals",
          rangeStart: "A1",
        },
        subSheet: {
          name: "S16 sub request",
          spreadsheetId: "copy-of-tpl-sublog",
          tabName: "DIV 1 Log",
          rangeStart: "A1",
        },
        rosterChangeSheet: {
          name: "S16 roster change",
          spreadsheetId: "copy-of-tpl-sublog",
          tabName: "Roster Change Requests",
          rangeStart: "A1",
        },
        rosterSheet: {
          name: "S16 roster",
          spreadsheetId: "copy-of-tpl-rosters",
          tabName: "DIV 1",
          rangeStart: "A2",
        },
      });

      expect(result.seasonId).toBe("s16");
      expect(result.spreadsheets.signups.webViewLink).toContain(
        "copy-of-tpl-signups",
      );
      expect(result.manualTemplates.map((f) => f.name)).toEqual([
        "S## League Available Sub Form",
      ]);
      expect(drive.trashFile).not.toHaveBeenCalled();
    });

    it("uses an explicit destination folder when configured", async () => {
      service = new LeagueSeasonService(
        db as unknown as DB,
        authService,
        drive,
        sheets,
        {
          templateFolderId: "template-folder",
          destinationFolderId: "elsewhere",
        },
        CREATORS,
      );
      await service.createSeason(HEAD_OF_LEAGUE, { name: "S16", ...S16_DATES });
      expect(drive.getFile).not.toHaveBeenCalled();
      expect(drive.copyFile.mock.calls.every((c) => c[2] === "elsewhere")).toBe(
        true,
      );
    });

    it("rejects a duplicate season name without copying anything", async () => {
      await expect(
        service.createSeason(HEAD_OF_LEAGUE, { name: "s15", ...S16_DATES }),
      ).rejects.toThrow("A season named S15 already exists.");
      expect(drive.copyFile).not.toHaveBeenCalled();
    });

    it("rejects a signup window that overlaps another season", async () => {
      await expect(
        service.createSeason(HEAD_OF_LEAGUE, {
          name: "S16",
          ...S16_DATES,
          signupStartDate: new Date("2026-08-01T00:00:00Z"),
        }),
      ).rejects.toThrow(/overlap S15/);
      expect(drive.copyFile).not.toHaveBeenCalled();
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
        service.createSeason(HEAD_OF_LEAGUE, {
          name: "S16",
          ...S16_DATES,
          ...override,
        }),
      ).rejects.toThrow(message);
      expect(drive.copyFile).not.toHaveBeenCalled();
    });

    it("explains a missing template", async () => {
      drive.listFolder.mockResolvedValueOnce(
        TEMPLATE_FILES.filter((f) => f.id !== "tpl-rosters"),
      );
      await expect(
        service.createSeason(HEAD_OF_LEAGUE, { name: "S16", ...S16_DATES }),
      ).rejects.toThrow(/Rosters .* found 0/);
    });

    it("explains an ambiguous template", async () => {
      drive.listFolder.mockResolvedValueOnce([
        ...TEMPLATE_FILES,
        {
          id: "tpl-rosters-2",
          name: "S## Rosters (old)",
          mimeType: SPREADSHEET_MIME_TYPE,
        },
      ]);
      await expect(
        service.createSeason(HEAD_OF_LEAGUE, { name: "S16", ...S16_DATES }),
      ).rejects.toThrow(/found 2: S## Rosters, S## Rosters \(old\)/);
    });

    it("explains a template missing a required tab", async () => {
      sheets.getSheetTitles.mockImplementation(async (id: string) =>
        id === "tpl-sublog" ? ["Available Subs", "DIV 1 Log"] : TABS[id],
      );
      await expect(
        service.createSeason(HEAD_OF_LEAGUE, { name: "S16", ...S16_DATES }),
      ).rejects.toThrow(
        '"S## Sub Input Log (Responses)" is missing tab(s): Roster Change Requests.',
      );
      expect(drive.copyFile).not.toHaveBeenCalled();
    });

    it("explains when the service account can't read the templates", async () => {
      sheets.getSheetTitles.mockRejectedValueOnce(
        new Error("403 PERMISSION_DENIED"),
      );
      await expect(
        service.createSeason(HEAD_OF_LEAGUE, { name: "S16", ...S16_DATES }),
      ).rejects.toThrow(
        /service account can't open .*Add it to the league Shared Drive/,
      );
      expect(drive.copyFile).not.toHaveBeenCalled();
    });

    it("trashes copies already made when a later copy fails", async () => {
      drive.copyFile
        .mockResolvedValueOnce({
          id: "c1",
          name: "x",
          mimeType: SPREADSHEET_MIME_TYPE,
        })
        .mockRejectedValueOnce(new Error("storageQuotaExceeded"));
      await expect(
        service.createSeason(HEAD_OF_LEAGUE, { name: "S16", ...S16_DATES }),
      ).rejects.toThrow("storageQuotaExceeded");
      expect(drive.trashFile.mock.calls).toEqual([["c1"]]);
      expect(db.insertLeagueSeason).not.toHaveBeenCalled();
    });

    it("trashes all copies when the database insert fails", async () => {
      db.insertLeagueSeason.mockRejectedValueOnce(
        new Error("constraint violation"),
      );
      await expect(
        service.createSeason(HEAD_OF_LEAGUE, { name: "S16", ...S16_DATES }),
      ).rejects.toThrow("constraint violation");
      expect(drive.trashFile.mock.calls.map((c) => c[0]).sort()).toEqual([
        "copy-of-tpl-rosters",
        "copy-of-tpl-signups",
        "copy-of-tpl-sublog",
      ]);
    });
  });

  describe("permissions", () => {
    it("lets the creator roles and named Discord users create seasons", () => {
      expect(service.canCreateSeasons(HEAD_OF_LEAGUE)).toBe(true);
      expect(service.canCreateSeasons(NAMED_CREATOR)).toBe(true);
      expect(service.canCreateSeasons(LEAGUE_ADMIN)).toBe(false);
      expect(service.canCreateSeasons(SCRIM_ADMIN)).toBe(false);
    });

    it("creates a season for a named Discord user without a league role", async () => {
      await expect(
        service.createSeason(NAMED_CREATOR, { name: "S16", ...S16_DATES }),
      ).resolves.toMatchObject({ seasonId: "s16" });
    });

    it("refuses other league admins before touching Drive", async () => {
      for (const actor of [LEAGUE_ADMIN, SCRIM_ADMIN]) {
        await expect(
          service.createSeason(actor, { name: "S16", ...S16_DATES }),
        ).rejects.toThrow(NotSeasonCreatorError);
      }
      await expect(
        service.updateSeasonDates(LEAGUE_ADMIN, "S15", {}),
      ).rejects.toThrow(NotSeasonCreatorError);
      expect(drive.listFolder).not.toHaveBeenCalled();
      expect(db.insertLeagueSeason).not.toHaveBeenCalled();
      expect(db.updateLeagueSeasonDates).not.toHaveBeenCalled();
    });

    it("lists seasons for any league_admin or creator, and no one else", async () => {
      await expect(service.getSeasons(LEAGUE_ADMIN)).resolves.toEqual([S15]);
      await expect(service.getSeasons(NAMED_CREATOR)).resolves.toEqual([S15]);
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
