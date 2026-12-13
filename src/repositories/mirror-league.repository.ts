import { AlertSink } from "../types/notifications";
import {
  LeagueDataRepository,
  RosterChangeData,
  SignupData,
  SignupResult,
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
 * Reads (getRosterDiscordIds) are served from the primary only.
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

  async getRosterDiscordIds(): Promise<Map<string, string>> {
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
