import { LeagueSeasonRecord } from "../db/db";
import { LeagueRosterTeam } from "../models/league-teams";
import { AlertSink } from "../types/notifications";
import {
  LeagueDataRepository,
  RosterChangeData,
  SignupData,
  SignupEditData,
  SignupEditResult,
  SignupResult,
  StoredTeamSignup,
  SubRequestData,
  WriteResult,
} from "./league-data.repository";

/**
 * Mirrors every write to a primary repository, then to a shadow repository.
 *
 * - Primary failure  → the error is rethrown and the shadow is not written, so a write
 *                      the primary refused (e.g. an invalid application) never reaches the shadow.
 * - Shadow failure   → the error is swallowed and reported via AlertSink; the command succeeds.
 *
 * Reads (getRosterDiscordIds, getTeamSignup, findRequestSeason) are served from the primary only.
 * An edit the primary didn't make (updatedAt null: someone else saved first)
 * isn't mirrored.
 */
export class MirrorLeagueRepository implements LeagueDataRepository {
  constructor(
    private primary: LeagueDataRepository,
    private shadow: LeagueDataRepository,
    private alertService: AlertSink,
  ) {}

  async writeSignup(data: SignupData): Promise<SignupResult | null> {
    return this.runMirrored(
      "writeSignup",
      () => this.primary.writeSignup(data),
      () => this.shadow.writeSignup(data),
    );
  }

  async findRequestSeason(teamName: string): Promise<LeagueSeasonRecord> {
    return this.primary.findRequestSeason(teamName);
  }

  async writeSubRequest(data: SubRequestData): Promise<WriteResult> {
    return this.runMirrored(
      "writeSubRequest",
      () => this.primary.writeSubRequest(data),
      () => this.shadow.writeSubRequest(data),
    );
  }

  async writeRosterChange(data: RosterChangeData): Promise<WriteResult> {
    return this.runMirrored(
      "writeRosterChange",
      () => this.primary.writeRosterChange(data),
      () => this.shadow.writeRosterChange(data),
    );
  }

  async updateSignup(data: SignupEditData): Promise<SignupEditResult> {
    const result = await this.primary.updateSignup(data);
    if (result.updatedAt === null) {
      return result;
    }
    return this.runMirrored(
      "updateSignup",
      async () => result,
      () => this.shadow.updateSignup(data),
    );
  }

  async getTeamSignup(teamId: string): Promise<StoredTeamSignup | null> {
    return this.primary.getTeamSignup(teamId);
  }

  async getRosterDiscordIds(): Promise<Map<string, LeagueRosterTeam[]>> {
    return this.primary.getRosterDiscordIds();
  }

  private async runMirrored<T>(
    opName: string,
    primary: () => Promise<T>,
    shadow: () => Promise<T>,
  ): Promise<T> {
    const result = await primary();

    try {
      await shadow();
    } catch (error) {
      const reason =
        error instanceof Error ? (error.stack ?? error.message) : String(error);
      try {
        await this.alertService.error(
          `MirrorLeagueRepository: shadow ${opName} failed: ${reason}`,
        );
      } catch {
        // Alert failure must not mask the primary result
      }
    }

    return result;
  }
}

/** Brings a team's signup sheet row up to date with Nhost after a change. */
export interface SignupSheetSync {
  syncTeam(teamId: string): Promise<void>;
}

/**
 * Copies a team's signup as Nhost stores it to its row in the signup sheet,
 * for changes that don't go through MirrorLeagueRepository (answers edited on
 * their own). Like the mirror, a sheet failure is reported via AlertSink and
 * never fails the change, which Nhost has already made.
 */
export class SignupSheetMirror implements SignupSheetSync {
  constructor(
    private primary: LeagueDataRepository,
    private sheet: { syncSignupRow(team: StoredTeamSignup): Promise<void> },
    private alertService: AlertSink,
  ) {}

  async syncTeam(teamId: string): Promise<void> {
    try {
      const team = await this.primary.getTeamSignup(teamId);
      if (team) {
        await this.sheet.syncSignupRow(team);
      }
    } catch (error) {
      const reason =
        error instanceof Error ? (error.stack ?? error.message) : String(error);
      try {
        await this.alertService.error(
          `SignupSheetMirror: sheet sync for team ${teamId} failed: ${reason}`,
        );
      } catch {
        // Alert failure must not fail the change
      }
    }
  }
}
