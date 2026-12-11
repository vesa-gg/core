import {
  DB,
  GoogleSheetInsert,
  LeagueSeasonDates,
  LeagueSeasonRecord,
} from "../db/db";
import {
  DriveClient,
  DriveFile,
  SPREADSHEET_MIME_TYPE,
} from "../google/drive-client";
import { SheetsClient } from "../google/sheets-client";
import { Actor } from "../types/discord-ref";
import { AuthService } from "./auth";

/**
 * The templates admins keep in the "COPY THESE FOR NEW SEASON" folder, found
 * by name: a spreadsheet whose name starts with "S##" and contains the
 * keyword. "S##" is replaced with the season name in the copy's name.
 */
export const SEASON_TEMPLATE_PREFIX = "S##";

interface TemplateSpec {
  keyword: string;
  /** Tabs the bot and website write to or read from; checked before copying. */
  requiredTabs: string[];
}

const TEMPLATE_SPECS = {
  signups: { keyword: "Signups", requiredTabs: ["Discord Submittals"] },
  subLog: {
    keyword: "Sub Input Log",
    requiredTabs: ["Roster Change Requests", "DIV 1 Log"],
  },
  rosters: { keyword: "Rosters", requiredTabs: ["DIV 1"] },
} satisfies Record<string, TemplateSpec>;

type TemplateKey = keyof typeof TEMPLATE_SPECS;

/** Where each season sheet link points inside the copied spreadsheets. */
const SHEET_LINKS: Record<
  "signupSheet" | "subSheet" | "rosterChangeSheet" | "rosterSheet",
  { template: TemplateKey; tabName: string; rangeStart: string; label: string }
> = {
  signupSheet: {
    template: "signups",
    tabName: "Discord Submittals",
    rangeStart: "A1",
    label: "signup sheet",
  },
  // Sub requests go to "DIV n Log" by division (LeagueSheetRepository); the
  // stored tab name is only a default.
  subSheet: {
    template: "subLog",
    tabName: "DIV 1 Log",
    rangeStart: "A1",
    label: "sub request",
  },
  rosterChangeSheet: {
    template: "subLog",
    tabName: "Roster Change Requests",
    rangeStart: "A1",
    label: "roster change",
  },
  // Rosters are read from every "DIV n" tab (getRosterDiscordIds).
  rosterSheet: {
    template: "rosters",
    tabName: "DIV 1",
    rangeStart: "A2",
    label: "roster",
  },
};

export interface SeasonTemplateConfig {
  /** The "COPY THESE FOR NEW SEASON" folder. */
  templateFolderId: string;
  /** Where copies go; defaults to the template folder's parent (League Ops). */
  destinationFolderId?: string;
}

/**
 * Who may create a season or change its dates: holders of any of these
 * Discord roles (e.g. Head of League Operations) plus these Discord users.
 * The caller passes it in (VESAWeb reads it from Worker vars), so it can
 * change without a core release.
 */
export interface SeasonCreators {
  roleIds: string[];
  discordIds: string[];
}

/** Thrown when someone outside SeasonCreators tries to create or edit a season. */
export class NotSeasonCreatorError extends Error {
  constructor() {
    super("Only Head of League Operations can create or change a season.");
    this.name = "NotSeasonCreatorError";
  }
}

export interface CreateSeasonInput extends LeagueSeasonDates {
  /** e.g. "S16"; also replaces "S##" in the copied file names. */
  name: string;
}

export interface CreatedSeason {
  seasonId: string;
  name: string;
  dates: LeagueSeasonDates;
  spreadsheets: Record<TemplateKey, DriveFile>;
  /**
   * Other "S##" files in the template folder (e.g. Google Forms) that can't
   * be set up automatically: copying a form doesn't link it to a response
   * sheet, so an admin does those by hand.
   */
  manualTemplates: DriveFile[];
}

export class SeasonSetupError extends Error {}

/**
 * Season setup for the website's league admin page. Any `league_admin` (or
 * season creator) can list seasons; only SeasonCreators can create a season
 * or change its dates.
 */
export class LeagueSeasonService {
  /**
   * @param drive the service account (`GoogleDriveClient.fromServiceAccount`);
   *   the template folder and destination must be in a Shared Drive it's a
   *   member of
   * @param sheets the same service account, which writes the rows; used to
   *   check it can read the templates (and so the copies)
   * @param creators who may create a season or change its dates
   */
  constructor(
    private db: DB,
    private authService: AuthService,
    private drive: DriveClient,
    private sheets: SheetsClient,
    private config: SeasonTemplateConfig,
    private creators: SeasonCreators,
  ) {}

  /** Whether the actor may create a season or change its dates. */
  canCreateSeasons(actor: Actor): boolean {
    return (
      this.creators.discordIds.includes(actor.id) ||
      actor.roleIds.some((role) => this.creators.roleIds.includes(role))
    );
  }

  async getSeasons(actor: Actor): Promise<LeagueSeasonRecord[]> {
    if (!this.canCreateSeasons(actor)) {
      await this.authService.requirePermission(actor, "league_admin");
    }
    return this.db.getLeagueSeasons();
  }

  private requireCreator(actor: Actor): void {
    if (!this.canCreateSeasons(actor)) {
      throw new NotSeasonCreatorError();
    }
  }

  async createSeason(
    actor: Actor,
    input: CreateSeasonInput,
  ): Promise<CreatedSeason> {
    this.requireCreator(actor);
    const name = input.name.trim();
    if (!name) {
      throw new SeasonSetupError("Season name is required.");
    }
    validateDates(input);

    const existing = await this.db.getLeagueSeasons();
    const duplicate = existing.find(
      (s) => s.name.toLowerCase() === name.toLowerCase(),
    );
    if (duplicate) {
      throw new SeasonSetupError(
        `A season named ${duplicate.name} already exists.`,
      );
    }
    const overlapping = existing.find((s) =>
      windowsOverlap(input, {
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

    const { templates, manualTemplates } = await this.findTemplates();
    await this.checkTemplateTabs(templates);
    const destinationFolderId = await this.getDestinationFolderId();

    const copies: Partial<Record<TemplateKey, DriveFile>> = {};
    try {
      for (const key of Object.keys(TEMPLATE_SPECS) as TemplateKey[]) {
        const template = templates[key];
        copies[key] = await this.drive.copyFile(
          template.id,
          template.name.replace(SEASON_TEMPLATE_PREFIX, name),
          destinationFolderId,
        );
      }
      const spreadsheets = copies as Record<TemplateKey, DriveFile>;

      const sheetLink = (link: keyof typeof SHEET_LINKS): GoogleSheetInsert => {
        const spec = SHEET_LINKS[link];
        return {
          name: `${name} ${spec.label}`,
          spreadsheetId: spreadsheets[spec.template].id,
          tabName: spec.tabName,
          rangeStart: spec.rangeStart,
        };
      };
      const seasonId = await this.db.insertLeagueSeason({
        name,
        signupStartDate: input.signupStartDate,
        signupPrioEndDate: input.signupPrioEndDate,
        signupEndDate: input.signupEndDate,
        startDate: input.startDate,
        signupSheet: sheetLink("signupSheet"),
        subSheet: sheetLink("subSheet"),
        rosterChangeSheet: sheetLink("rosterChangeSheet"),
        rosterSheet: sheetLink("rosterSheet"),
      });

      return {
        seasonId,
        name,
        dates: {
          signupStartDate: input.signupStartDate,
          signupPrioEndDate: input.signupPrioEndDate,
          signupEndDate: input.signupEndDate,
          startDate: input.startDate,
        },
        spreadsheets,
        manualTemplates,
      };
    } catch (err) {
      // Don't leave orphaned copies behind; trash is recoverable for 30 days.
      await Promise.allSettled(
        Object.values(copies).map((file) => this.drive.trashFile(file!.id)),
      );
      throw err;
    }
  }

  /** Changes any of a season's dates, by season name. */
  async updateSeasonDates(
    actor: Actor,
    seasonName: string,
    dates: Partial<LeagueSeasonDates>,
  ): Promise<LeagueSeasonRecord> {
    this.requireCreator(actor);
    const seasons = await this.db.getLeagueSeasons();
    const season = seasons.find(
      (s) => s.name.toLowerCase() === seasonName.trim().toLowerCase(),
    );
    if (!season) {
      throw new SeasonSetupError(`No season named ${seasonName}.`);
    }
    const merged: LeagueSeasonDates = {
      signupStartDate:
        dates.signupStartDate ?? new Date(season.signupStartDate),
      signupPrioEndDate:
        dates.signupPrioEndDate ?? new Date(season.signupPrioEndDate),
      signupEndDate: dates.signupEndDate ?? new Date(season.signupEndDate),
      startDate: dates.startDate ?? new Date(season.startDate),
    };
    validateDates(merged);
    const overlapping = seasons.find(
      (s) =>
        s.id !== season.id &&
        windowsOverlap(merged, {
          start: new Date(s.signupStartDate),
          end: new Date(s.signupEndDate),
        }),
    );
    if (overlapping) {
      throw new SeasonSetupError(
        `Signups would overlap ${overlapping.name} (${formatDate(overlapping.signupStartDate)} to ${formatDate(overlapping.signupEndDate)}).`,
      );
    }
    await this.db.updateLeagueSeasonDates(season.id, dates);
    return {
      ...season,
      signupStartDate: merged.signupStartDate.toISOString(),
      signupPrioEndDate: merged.signupPrioEndDate.toISOString(),
      signupEndDate: merged.signupEndDate.toISOString(),
      startDate: merged.startDate.toISOString(),
    };
  }

  private async findTemplates(): Promise<{
    templates: Record<TemplateKey, DriveFile>;
    manualTemplates: DriveFile[];
  }> {
    const files = (
      await this.drive.listFolder(this.config.templateFolderId)
    ).filter((f) => f.name.startsWith(SEASON_TEMPLATE_PREFIX));
    const spreadsheets = files.filter(
      (f) => f.mimeType === SPREADSHEET_MIME_TYPE,
    );

    const templates = {} as Record<TemplateKey, DriveFile>;
    for (const [key, spec] of Object.entries(TEMPLATE_SPECS) as [
      TemplateKey,
      TemplateSpec,
    ][]) {
      const matches = spreadsheets.filter((f) =>
        f.name.toLowerCase().includes(spec.keyword.toLowerCase()),
      );
      if (matches.length !== 1) {
        throw new SeasonSetupError(
          `Expected one "${SEASON_TEMPLATE_PREFIX} … ${spec.keyword} …" spreadsheet in the template folder, found ${matches.length}` +
            (matches.length
              ? `: ${matches.map((m) => m.name).join(", ")}`
              : "") +
            ".",
        );
      }
      templates[key] = matches[0];
    }

    const used = new Set(Object.values(templates).map((t) => t.id));
    return {
      templates,
      manualTemplates: files.filter((f) => !used.has(f.id)),
    };
  }

  private async checkTemplateTabs(
    templates: Record<TemplateKey, DriveFile>,
  ): Promise<void> {
    for (const [key, spec] of Object.entries(TEMPLATE_SPECS) as [
      TemplateKey,
      TemplateSpec,
    ][]) {
      let tabs: string[];
      try {
        tabs = await this.sheets.getSheetTitles(templates[key].id);
      } catch (err) {
        throw new SeasonSetupError(
          `The service account can't open "${templates[key].name}". Add it to the league Shared Drive as a Content manager. (${(err as Error).message})`,
        );
      }
      const missing = spec.requiredTabs.filter((tab) => !tabs.includes(tab));
      if (missing.length) {
        throw new SeasonSetupError(
          `"${templates[key].name}" is missing tab(s): ${missing.join(", ")}.`,
        );
      }
    }
  }

  private async getDestinationFolderId(): Promise<string> {
    if (this.config.destinationFolderId) {
      return this.config.destinationFolderId;
    }
    const folder = await this.drive.getFile(this.config.templateFolderId);
    const parent = folder.parents?.[0];
    if (!parent) {
      throw new SeasonSetupError(
        "Can't tell where to put the copies: the template folder has no parent folder.",
      );
    }
    return parent;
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
