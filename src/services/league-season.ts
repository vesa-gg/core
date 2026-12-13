import {
  DB,
  GoogleSheetInsert,
  LeagueSeasonDates,
  LeagueSeasonRecord,
  LeagueSeasonUpdate,
} from "../db/db";
import { SheetsClient } from "../google/sheets-client";
import { Actor } from "../types/discord-ref";
import { AuthService } from "./auth";

interface SpreadsheetSpec {
  /** How the admin page and error messages name it. */
  label: string;
  /** Tabs the bot and website write to or read from; checked on create. */
  requiredTabs: string[];
}

/**
 * The three spreadsheets an admin copies from the "COPY THESE FOR NEW SEASON"
 * templates by hand and links when creating a season.
 */
const SPREADSHEET_SPECS = {
  signups: { label: "Signups", requiredTabs: ["Discord Submittals"] },
  subLog: {
    label: "Sub Input Log",
    requiredTabs: ["Roster Change Requests", "DIV 1 Log"],
  },
  rosters: { label: "Rosters", requiredTabs: ["DIV 1"] },
} satisfies Record<string, SpreadsheetSpec>;

export type SeasonSpreadsheetKey = keyof typeof SPREADSHEET_SPECS;

/** Where each season sheet link points inside the linked spreadsheets. */
const SHEET_LINKS: Record<
  "signupSheet" | "subSheet" | "rosterChangeSheet" | "rosterSheet",
  {
    spreadsheet: SeasonSpreadsheetKey;
    tabName: string;
    rangeStart: string;
    label: string;
  }
> = {
  signupSheet: {
    spreadsheet: "signups",
    tabName: "Discord Submittals",
    rangeStart: "A1",
    label: "signup sheet",
  },
  // Sub requests go to "DIV n Log" by division (LeagueSheetRepository); the
  // stored tab name is only a default.
  subSheet: {
    spreadsheet: "subLog",
    tabName: "DIV 1 Log",
    rangeStart: "A1",
    label: "sub request",
  },
  rosterChangeSheet: {
    spreadsheet: "subLog",
    tabName: "Roster Change Requests",
    rangeStart: "A1",
    label: "roster change",
  },
  // Rosters are read from every "DIV n" tab (getRosterDiscordIds).
  rosterSheet: {
    spreadsheet: "rosters",
    tabName: "DIV 1",
    rangeStart: "A2",
    label: "roster",
  },
};

type SheetLink = keyof typeof SHEET_LINKS;
const SHEET_LINK_KEYS = Object.keys(SHEET_LINKS) as SheetLink[];
const SPREADSHEET_KEYS = Object.keys(
  SPREADSHEET_SPECS,
) as SeasonSpreadsheetKey[];

export interface CreateSeasonInput extends LeagueSeasonDates {
  /** e.g. "S16". */
  name: string;
  /**
   * Links to (or IDs of) the season's spreadsheets, which the admin has
   * already copied from the templates and shared with the service account.
   */
  spreadsheets: Record<SeasonSpreadsheetKey, string>;
}

export interface CreatedSeason {
  seasonId: string;
  name: string;
  dates: LeagueSeasonDates;
  /** The spreadsheet ID parsed from each link. */
  spreadsheetIds: Record<SeasonSpreadsheetKey, string>;
}

/** What to change on a season; anything left out stays as it is. */
export interface SeasonChanges {
  name?: string;
  dates?: Partial<LeagueSeasonDates>;
  /** New links (or IDs) for any of the season's spreadsheets. */
  spreadsheets?: Partial<Record<SeasonSpreadsheetKey, string>>;
}

export class SeasonSetupError extends Error {}

/**
 * Season setup for the website's league admin page. Any `league_admin` or
 * `manage_seasons` holder can list seasons; only `manage_seasons` (Head of
 * League) can create or edit a season.
 *
 * Core never creates Google files: the admin copies the season spreadsheets
 * from the templates in Drive and pastes their links. Core checks that the
 * service account can open each one and that it has the tabs the bot uses.
 */
export class LeagueSeasonService {
  /**
   * @param sheets the service account that writes the season's rows; used to
   *   check it can open the linked spreadsheets
   */
  constructor(
    private db: DB,
    private authService: AuthService,
    private sheets: SheetsClient,
  ) {}

  async getSeasons(actor: Actor): Promise<LeagueSeasonRecord[]> {
    if (!(await this.authService.can(actor, "manage_seasons"))) {
      await this.authService.requirePermission(actor, "league_admin");
    }
    return this.db.getLeagueSeasons();
  }

  async createSeason(
    actor: Actor,
    input: CreateSeasonInput,
  ): Promise<CreatedSeason> {
    await this.authService.requirePermission(actor, "manage_seasons");
    const name = input.name?.trim() ?? "";
    validateDates(input);
    const spreadsheetIds = {} as Record<SeasonSpreadsheetKey, string>;
    for (const key of SPREADSHEET_KEYS) {
      spreadsheetIds[key] = parseSpreadsheetLink(
        key,
        input.spreadsheets?.[key],
      );
    }
    rejectSameSpreadsheetTwice(spreadsheetIds);

    const existing = await this.db.getLeagueSeasons();
    checkName(name, existing);
    checkOverlap(input, existing);
    rejectReusedSpreadsheets(spreadsheetIds, existing);
    await this.checkTabs(spreadsheetIds);

    const sheetLink = (link: keyof typeof SHEET_LINKS): GoogleSheetInsert => {
      const spec = SHEET_LINKS[link];
      return {
        name: `${name} ${spec.label}`,
        spreadsheetId: spreadsheetIds[spec.spreadsheet],
        tabName: spec.tabName,
        rangeStart: spec.rangeStart,
      };
    };
    const dates: LeagueSeasonDates = {
      signupStartDate: input.signupStartDate,
      signupPrioEndDate: input.signupPrioEndDate,
      signupEndDate: input.signupEndDate,
      startDate: input.startDate,
    };
    const seasonId = await this.db.insertLeagueSeason({
      name,
      ...dates,
      signupSheet: sheetLink("signupSheet"),
      subSheet: sheetLink("subSheet"),
      rosterChangeSheet: sheetLink("rosterChangeSheet"),
      rosterSheet: sheetLink("rosterSheet"),
    });
    return { seasonId, name, dates, spreadsheetIds };
  }

  /**
   * Edits a season, found by name: its name, any of its dates, and any of its
   * spreadsheet links. The result is checked like a new season (date order,
   * overlap, duplicate name, and each new spreadsheet's link, sharing and
   * tabs). The sheets' tab names and ranges come from the templates and
   * aren't editable. Changing a spreadsheet only moves where the bot writes
   * from now on; rows already in the old one stay there.
   */
  async updateSeason(
    actor: Actor,
    seasonName: string,
    changes: SeasonChanges,
  ): Promise<LeagueSeasonRecord> {
    await this.authService.requirePermission(actor, "manage_seasons");
    const seasons = await this.db.getLeagueSeasons();
    const season = seasons.find(
      (s) => s.name.toLowerCase() === seasonName.trim().toLowerCase(),
    );
    if (!season) {
      throw new SeasonSetupError(`No season named ${seasonName}.`);
    }
    const others = seasons.filter((s) => s.id !== season.id);

    const name = changes.name === undefined ? season.name : changes.name.trim();
    if (name !== season.name) {
      checkName(name, others);
    }

    const dates: LeagueSeasonDates = {
      signupStartDate:
        changes.dates?.signupStartDate ?? new Date(season.signupStartDate),
      signupPrioEndDate:
        changes.dates?.signupPrioEndDate ?? new Date(season.signupPrioEndDate),
      signupEndDate:
        changes.dates?.signupEndDate ?? new Date(season.signupEndDate),
      startDate: changes.dates?.startDate ?? new Date(season.startDate),
    };
    validateDates(dates);
    checkOverlap(dates, others);

    const spreadsheetIds = currentSpreadsheetIds(season);
    const changed: Partial<Record<SeasonSpreadsheetKey, string>> = {};
    for (const key of SPREADSHEET_KEYS) {
      const link = changes.spreadsheets?.[key];
      if (link === undefined) continue;
      const id = parseSpreadsheetLink(key, link);
      if (id !== spreadsheetIds[key]) {
        changed[key] = id;
        spreadsheetIds[key] = id;
      }
    }
    rejectSameSpreadsheetTwice(spreadsheetIds);
    rejectReusedSpreadsheets(changed, others);
    await this.checkTabs(changed);

    const sheets: NonNullable<LeagueSeasonUpdate["sheets"]> = [];
    const updatedSheets = {} as Pick<LeagueSeasonRecord, SheetLink>;
    for (const link of SHEET_LINK_KEYS) {
      const spec = SHEET_LINKS[link];
      const row = season[link];
      const updated = {
        ...row,
        spreadsheetId: spreadsheetIds[spec.spreadsheet],
      };
      updatedSheets[link] = updated;
      if (updated.spreadsheetId !== row.spreadsheetId || name !== season.name) {
        sheets.push({
          id: row.id,
          name: `${name} ${spec.label}`,
          spreadsheetId: updated.spreadsheetId,
        });
      }
    }

    const update: LeagueSeasonUpdate = {};
    if (name !== season.name) update.name = name;
    if (changes.dates && Object.values(changes.dates).some(Boolean)) {
      update.dates = changes.dates;
    }
    if (sheets.length) update.sheets = sheets;
    if (Object.keys(update).length) {
      await this.db.updateLeagueSeason(season.id, update);
    }
    return {
      ...season,
      ...updatedSheets,
      name,
      signupStartDate: dates.signupStartDate.toISOString(),
      signupPrioEndDate: dates.signupPrioEndDate.toISOString(),
      signupEndDate: dates.signupEndDate.toISOString(),
      startDate: dates.startDate.toISOString(),
    };
  }

  /** Checks the service account can open each spreadsheet and its tabs. */
  private async checkTabs(
    spreadsheetIds: Partial<Record<SeasonSpreadsheetKey, string>>,
  ): Promise<void> {
    for (const key of SPREADSHEET_KEYS) {
      const id = spreadsheetIds[key];
      if (id === undefined) continue;
      const spec: SpreadsheetSpec = SPREADSHEET_SPECS[key];
      let tabs: string[];
      try {
        tabs = await this.sheets.getSheetTitles(id);
      } catch (err) {
        throw new SeasonSetupError(
          `The service account can't open the ${spec.label} spreadsheet. Check the link, and share the spreadsheet with the service account as an Editor. (${(err as Error).message})`,
        );
      }
      const missing = spec.requiredTabs.filter((tab) => !tabs.includes(tab));
      if (missing.length) {
        throw new SeasonSetupError(
          `The ${spec.label} spreadsheet is missing tab(s): ${missing.join(", ")}. Was it copied from the right template?`,
        );
      }
    }
  }
}

// Spreadsheet IDs are URL-safe base64-ish; Google's are 44 characters, but
// don't depend on the exact length.
const SPREADSHEET_ID = /^[A-Za-z0-9_-]{20,}$/;
const SPREADSHEET_URL = /\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]+)/;

/**
 * The spreadsheet ID from a Google Sheets link
 * (https://docs.google.com/spreadsheets/d/<id>/edit..., or /u/1/d/<id>) or a bare ID.
 */
export function parseSpreadsheetId(link: string): string | null {
  const trimmed = link.trim();
  const fromUrl = SPREADSHEET_URL.exec(trimmed)?.[1];
  if (fromUrl) {
    return fromUrl;
  }
  return SPREADSHEET_ID.test(trimmed) ? trimmed : null;
}

function parseSpreadsheetLink(
  key: SeasonSpreadsheetKey,
  link: string | undefined,
): string {
  const id = parseSpreadsheetId(link ?? "");
  if (!id) {
    throw new SeasonSetupError(
      `The ${SPREADSHEET_SPECS[key].label} link isn't a Google Sheets link.`,
    );
  }
  return id;
}

function rejectSameSpreadsheetTwice(
  ids: Record<SeasonSpreadsheetKey, string>,
): void {
  for (const [i, a] of SPREADSHEET_KEYS.entries()) {
    for (const b of SPREADSHEET_KEYS.slice(i + 1)) {
      if (ids[a] === ids[b]) {
        throw new SeasonSetupError(
          `The ${SPREADSHEET_SPECS[a].label} and ${SPREADSHEET_SPECS[b].label} links are the same spreadsheet.`,
        );
      }
    }
  }
}

function currentSpreadsheetIds(
  season: LeagueSeasonRecord,
): Record<SeasonSpreadsheetKey, string> {
  const ids = {} as Record<SeasonSpreadsheetKey, string>;
  for (const link of SHEET_LINK_KEYS) {
    ids[SHEET_LINKS[link].spreadsheet] = season[link].spreadsheetId;
  }
  return ids;
}

function checkName(name: string, others: LeagueSeasonRecord[]): void {
  if (!name) {
    throw new SeasonSetupError("Season name is required.");
  }
  const duplicate = others.find(
    (s) => s.name.toLowerCase() === name.toLowerCase(),
  );
  if (duplicate) {
    throw new SeasonSetupError(
      `A season named ${duplicate.name} already exists.`,
    );
  }
}

function checkOverlap(
  dates: LeagueSeasonDates,
  others: LeagueSeasonRecord[],
): void {
  const overlapping = others.find((s) =>
    windowsOverlap(dates, {
      start: new Date(s.signupStartDate),
      end: new Date(s.signupEndDate),
    }),
  );
  if (overlapping) {
    throw new SeasonSetupError(
      `Signups would overlap ${overlapping.name} (${formatDate(overlapping.signupStartDate)} to ${formatDate(overlapping.signupEndDate)}). ` +
        "The bot and website only use one season with open signups at a time.",
    );
  }
}

/** Catches pasting last season's link: each season has its own copies. */
function rejectReusedSpreadsheets(
  ids: Partial<Record<SeasonSpreadsheetKey, string>>,
  seasons: LeagueSeasonRecord[],
): void {
  for (const season of seasons) {
    const used = [
      season.signupSheet,
      season.subSheet,
      season.rosterChangeSheet,
      season.rosterSheet,
    ].map((sheet) => sheet.spreadsheetId);
    for (const [key, id] of Object.entries(ids) as [
      SeasonSpreadsheetKey,
      string,
    ][]) {
      if (used.includes(id)) {
        throw new SeasonSetupError(
          `The ${SPREADSHEET_SPECS[key].label} spreadsheet is already linked to ${season.name}. Copy a fresh one from the template.`,
        );
      }
    }
  }
}

function validateDates(dates: LeagueSeasonDates): void {
  const keys: (keyof LeagueSeasonDates)[] = [
    "signupStartDate",
    "signupPrioEndDate",
    "signupEndDate",
    "startDate",
  ];
  for (const key of keys) {
    const value = dates[key];
    if (!(value instanceof Date) || isNaN(value.getTime())) {
      throw new SeasonSetupError(`${key} is not a valid date.`);
    }
  }
  if (dates.signupPrioEndDate < dates.signupStartDate) {
    throw new SeasonSetupError("Prio signups can't end before signups open.");
  }
  if (dates.signupEndDate < dates.signupPrioEndDate) {
    throw new SeasonSetupError("Signups can't close before prio signups end.");
  }
  if (dates.startDate <= dates.signupStartDate) {
    throw new SeasonSetupError("The season must start after signups open.");
  }
}

function windowsOverlap(
  dates: LeagueSeasonDates,
  other: { start: Date; end: Date },
): boolean {
  return (
    dates.signupStartDate <= other.end && other.start <= dates.signupEndDate
  );
}

function formatDate(iso: string): string {
  return iso.slice(0, 10);
}
