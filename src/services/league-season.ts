import {
  DB,
  GoogleSheetInsert,
  LeagueSeasonDates,
  LeagueSeasonRecord,
  LeagueSeasonUpdate,
} from "../db/db";
import { SheetsClient } from "../google/sheets-client";
import { LeagueApplicationRepository } from "../repositories/league-application.repository";
import {
  LobbyBoardRepository,
  violates,
} from "../repositories/lobby-board.repository";
import {
  DEFAULT_SEASON_RULES,
  LEAGUE_DIVISIONS,
  LeagueDivisionName,
  LeagueMatchDay,
  LeagueSeasonRules,
} from "../models/league-schedule";
import { Actor } from "../types/discord-ref";
import { AuthService } from "./auth";
import {
  MatchDayInput,
  NumberedMatchDay,
  numberMatchDays,
  refuseRemovingDaysWithRounds,
  sameSchedule,
  SeasonSetupError,
  validateRules,
  validateSchedule,
  validateScheduleEdit,
  validateSeasonSpan,
} from "./league-schedule-rules";

export { SeasonSetupError };
export type { MatchDayInput };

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
const DATE_KEYS: (keyof LeagueSeasonDates)[] = [
  "signupStartDate",
  "signupPrioEndDate",
  "signupEndDate",
  "startDate",
  "endDate",
];
const RULE_KEYS: (keyof LeagueSeasonRules)[] = [
  "rosterChangeLimit",
  "reviewCutoff",
];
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
  /** The league application form teams fill in; left out or null for none. */
  applicationFormId?: string | null;
  /** The match days, in the order they're played; core numbers them. */
  schedule: MatchDayInput[];
  /** Left out, or any left out of it: the defaults. */
  rules?: Partial<LeagueSeasonRules>;
}

export interface CreatedSeason {
  seasonId: string;
  name: string;
  dates: LeagueSeasonDates;
  /** The spreadsheet ID parsed from each link. */
  spreadsheetIds: Record<SeasonSpreadsheetKey, string>;
  applicationFormId: string | null;
  rules: LeagueSeasonRules;
}

/** What to change on a season; anything left out stays as it is. */
export interface SeasonChanges {
  name?: string;
  dates?: Partial<LeagueSeasonDates>;
  /** New links (or IDs) for any of the season's spreadsheets. */
  spreadsheets?: Partial<Record<SeasonSpreadsheetKey, string>>;
  /** A form id, or null to remove the season's form. */
  applicationFormId?: string | null;
  rules?: Partial<LeagueSeasonRules>;
  schedule?: {
    /**
     * Every match day as it should now be, in order. A stored day that isn't
     * here is removed, and later days of its type are renumbered.
     */
    matchDays: MatchDayInput[];
    /**
     * The schedule as the admin loaded it. If it has changed since, the edit
     * is refused, so it can't undo another admin's change.
     */
    loaded: LeagueMatchDay[];
  };
}

/** A field updateSeason can change. */
export type SeasonField =
  | "name"
  | keyof LeagueSeasonDates
  | "schedule"
  | keyof LeagueSeasonRules
  | SeasonSpreadsheetKey
  | "applicationForm";

export interface UpdatedSeason {
  season: LeagueSeasonRecord;
  /**
   * What actually changed, in a fixed order. Values equal to the current ones
   * aren't listed (and aren't written), so it is empty when nothing changed.
   */
  changed: SeasonField[];
}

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
  private forms: LeagueApplicationRepository;
  private lobbyBoards: LobbyBoardRepository;

  constructor(
    private db: DB,
    private authService: AuthService,
    private sheets: SheetsClient,
    forms?: LeagueApplicationRepository,
  ) {
    this.forms = forms ?? new LeagueApplicationRepository(db);
    this.lobbyBoards = new LobbyBoardRepository(db);
  }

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
    const schedule = numberMatchDays(
      (input.schedule ?? []).map(({ type, startTimes }) => ({
        type,
        startTimes,
      })),
    );
    validateSchedule(schedule);
    validateSeasonSpan(input, schedule, false);
    const rules = mergeRules(DEFAULT_SEASON_RULES, input.rules);
    validateRules(rules);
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
    const applicationFormId = normalizeFormId(input.applicationFormId) ?? null;
    if (applicationFormId) {
      await this.requireForm(applicationFormId);
    }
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
      endDate: input.endDate,
    };
    const seasonId = await this.db.insertLeagueSeason({
      name,
      ...dates,
      applicationFormId,
      rules,
      schedule,
      signupSheet: sheetLink("signupSheet"),
      subSheet: sheetLink("subSheet"),
      rosterChangeSheet: sheetLink("rosterChangeSheet"),
      rosterSheet: sheetLink("rosterSheet"),
    });
    return { seasonId, name, dates, spreadsheetIds, applicationFormId, rules };
  }

  /**
   * Edits a season, found by name: its name, dates, schedule, rule settings
   * and spreadsheet links. The result is checked like a new season (date order,
   * schedule, overlap, duplicate name, and each new spreadsheet's link, sharing and
   * tabs). The sheets' tab names and ranges come from the templates and
   * aren't editable. Changing a spreadsheet only moves where the bot writes
   * from now on; rows already in the old one stay there.
   *
   * Once the season has started, its start date can't change and its first
   * match day can't be removed, only postponed. Nor can a placement day that
   * has a round on the lobby board.
   */
  async updateSeason(
    actor: Actor,
    seasonName: string,
    changes: SeasonChanges,
    now: Date = new Date(),
  ): Promise<UpdatedSeason> {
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
      endDate: changes.dates?.endDate ?? new Date(season.endDate),
    };
    validateDates(dates);
    const hasStarted = new Date(season.startDate) <= now;
    if (
      hasStarted &&
      dates.startDate.getTime() !== new Date(season.startDate).getTime()
    ) {
      throw new SeasonSetupError(
        "The season has started, so its start date can't change.",
      );
    }
    const schedule = editedSchedule(season.schedule, changes.schedule);
    validateScheduleEdit(schedule, season.schedule, hasStarted);
    validateSchedule(schedule);
    validateSeasonSpan(dates, schedule, hasStarted);
    const scheduleUpdate = scheduleChanges(season.schedule, schedule);
    const removedDayIds = scheduleUpdate?.removeIds ?? [];
    if (removedDayIds.length) {
      refuseRemovingDaysWithRounds(
        season.schedule,
        await this.lobbyBoards.matchDaysWithRounds(removedDayIds),
      );
    }
    const rules = mergeRules(season.rules, changes.rules);
    validateRules(rules);
    const changedRules: Partial<LeagueSeasonRules> = {};
    if (rules.rosterChangeLimit !== season.rules.rosterChangeLimit) {
      changedRules.rosterChangeLimit = rules.rosterChangeLimit;
    }
    if (rules.reviewCutoff !== season.rules.reviewCutoff) {
      changedRules.reviewCutoff = rules.reviewCutoff;
    }
    checkOverlap(dates, others);
    const changedDates: Partial<LeagueSeasonDates> = {};
    for (const key of DATE_KEYS) {
      if (dates[key].getTime() !== new Date(season[key]).getTime()) {
        changedDates[key] = dates[key];
      }
    }

    const requestedFormId = normalizeFormId(changes.applicationFormId);
    const applicationFormId =
      requestedFormId === undefined
        ? season.applicationFormId
        : requestedFormId;
    const formChanged = applicationFormId !== season.applicationFormId;
    if (formChanged && applicationFormId) {
      await this.requireForm(applicationFormId);
    }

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
      const relinked = spreadsheetIds[spec.spreadsheet] !== row.spreadsheetId;
      // A new spreadsheet is a copy of the template, so it gets the
      // template's tab and range; older seasons' rows may name other tabs.
      const updated = relinked
        ? {
            ...row,
            spreadsheetId: spreadsheetIds[spec.spreadsheet],
            tabName: spec.tabName,
            rangeStart: spec.rangeStart,
          }
        : row;
      updatedSheets[link] = updated;
      if (relinked || name !== season.name) {
        sheets.push({
          id: row.id,
          name: `${name} ${spec.label}`,
          spreadsheetId: updated.spreadsheetId,
          tabName: updated.tabName,
          rangeStart: updated.rangeStart,
        });
      }
    }

    const update: LeagueSeasonUpdate = {};
    const fields: SeasonField[] = [];
    if (name !== season.name) {
      update.name = name;
      fields.push("name");
    }
    if (Object.keys(changedDates).length) {
      update.dates = changedDates;
      fields.push(...DATE_KEYS.filter((key) => key in changedDates));
    }
    if (scheduleUpdate) {
      update.schedule = scheduleUpdate;
      fields.push("schedule");
    }
    if (Object.keys(changedRules).length) {
      update.rules = changedRules;
      fields.push(...RULE_KEYS.filter((key) => key in changedRules));
    }
    fields.push(...SPREADSHEET_KEYS.filter((key) => key in changed));
    if (formChanged) {
      update.applicationFormId = applicationFormId;
      fields.push("applicationForm");
    }
    if (sheets.length) update.sheets = sheets;
    const { newMatchDayIds } = Object.keys(update).length
      ? await this.saveSeason(season, update, removedDayIds)
      : { newMatchDayIds: [] };
    return {
      season: {
        ...season,
        ...updatedSheets,
        rules,
        schedule: scheduleUpdate
          ? savedSchedule(schedule, newMatchDayIds)
          : season.schedule,
        name,
        ...Object.fromEntries(
          Object.entries(changedDates).map(([key, date]) => [
            key,
            date.toISOString(),
          ]),
        ),
        applicationFormId,
      },
      changed: fields,
    };
  }

  private async saveSeason(
    season: LeagueSeasonRecord,
    update: LeagueSeasonUpdate,
    removedDayIds: string[],
  ): Promise<{ newMatchDayIds: string[] }> {
    try {
      return await this.db.updateLeagueSeason(season.id, update);
    } catch (err) {
      // A round started on a removed day since it was checked.
      if (violates(err, "league_lobby_boards_match_day_id_fkey")) {
        refuseRemovingDaysWithRounds(
          season.schedule,
          await this.lobbyBoards.matchDaysWithRounds(removedDayIds),
        );
      }
      throw err;
    }
  }

  private async requireForm(formId: string): Promise<void> {
    if (!(await this.forms.getForm(formId))) {
      throw new SeasonSetupError("That application form doesn't exist.");
    }
  }

  /**
   * Checks the service account can open and edit each spreadsheet, and that
   * it has the tabs the bot uses.
   */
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
      let editable: boolean;
      try {
        editable = await this.sheets.canEdit(id);
      } catch (err) {
        throw new SeasonSetupError(
          `Couldn't check edit access to the ${spec.label} spreadsheet. (${(err as Error).message})`,
        );
      }
      if (!editable) {
        throw new SeasonSetupError(
          `The service account can only view the ${spec.label} spreadsheet. Share it with the service account as an Editor.`,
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

/** Blank means no form: the web form may send "" rather than null. */
function normalizeFormId(
  formId: string | null | undefined,
): string | null | undefined {
  if (typeof formId === "string") {
    return formId.trim() || null;
  }
  return formId;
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
  for (const key of DATE_KEYS) {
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

/** A setting left out, or undefined, keeps its value from `base`. */
function mergeRules(
  base: LeagueSeasonRules,
  changes: Partial<LeagueSeasonRules> | undefined,
): LeagueSeasonRules {
  return {
    rosterChangeLimit: changes?.rosterChangeLimit ?? base.rosterChangeLimit,
    reviewCutoff: changes?.reviewCutoff ?? base.reviewCutoff,
  };
}

/** The season's schedule after an edit, or as stored when it isn't edited. */
function editedSchedule(
  stored: LeagueMatchDay[],
  edit: SeasonChanges["schedule"],
): NumberedMatchDay[] {
  if (!edit) {
    return stored.map((day) => ({
      ...day,
      startTimes: Object.fromEntries(
        LEAGUE_DIVISIONS.map((division) => [
          division,
          new Date(day.startTimes[division]),
        ]),
      ) as Record<LeagueDivisionName, Date>,
    }));
  }
  if (!sameSchedule(edit.loaded, stored)) {
    throw new SeasonSetupError(
      "Someone changed this season's schedule while you were editing it. Reload to see their changes, then edit again.",
    );
  }
  return numberMatchDays(edit.matchDays);
}

/** What to write to get from the stored schedule to `days`; null for nothing. */
function scheduleChanges(
  stored: LeagueMatchDay[],
  days: NumberedMatchDay[],
): NonNullable<LeagueSeasonUpdate["schedule"]> | null {
  const save = days.filter((day) => {
    const current = stored.find((s) => s.id === day.id);
    return (
      !current ||
      current.number !== day.number ||
      LEAGUE_DIVISIONS.some(
        (division) =>
          new Date(current.startTimes[division]).getTime() !==
          day.startTimes[division].getTime(),
      )
    );
  });
  const removeIds = stored
    .filter((s) => !days.some((day) => day.id === s.id))
    .map((s) => s.id);
  return save.length || removeIds.length ? { save, removeIds } : null;
}

/** The schedule as stored after a save; new days take Nhost's ids in order. */
function savedSchedule(
  days: NumberedMatchDay[],
  newIds: string[],
): LeagueMatchDay[] {
  const ids = [...newIds];
  return days.map((day) => ({
    id: day.id ?? (ids.shift() as string),
    type: day.type,
    number: day.number,
    startTimes: Object.fromEntries(
      LEAGUE_DIVISIONS.map((division) => [
        division,
        day.startTimes[division].toISOString(),
      ]),
    ) as LeagueMatchDay["startTimes"],
  }));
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
