import { DiscordUserRef } from "../types/discord-ref";
import { LeaguePlayer, SheetsPlayer } from "../models/league-models";
import {
  LeagueDataRepository,
  SignupResult,
} from "../repositories/league-data.repository";
import { OverstatService } from "./overstat";

export { SheetsPlayer, SignupResult };

/**
 * When a team signed up, relative to the season:
 * - "on_time": during the priority window
 * - "after_prio_window": after the priority window but before the season
 * - "season_started": the season has begun, so the team goes on the waitlist
 */
export type LeagueSignupTiming =
  "on_time" | "after_prio_window" | "season_started";

export interface LeagueSignupResult extends SignupResult {
  timing: LeagueSignupTiming;
}

export class LeagueService {
  constructor(
    private repository: LeagueDataRepository,
    private overstatService: OverstatService,
  ) {}

  // Every league write settles players' overstat links first, so the bot and
  // the Worker apply the same rules. See resolvePlayerOverstatLinks.

  async signup(
    teamName: string,
    teamNoDays: string,
    teamCompKnowledge: string,
    player1: SheetsPlayer,
    player2: SheetsPlayer,
    player3: SheetsPlayer,
    additionalComments: string,
  ): Promise<LeagueSignupResult | null> {
    const [resolved1, resolved2, resolved3] =
      await this.overstatService.resolvePlayerOverstatLinks([
        player1,
        player2,
        player3,
      ]);
    const result = await this.repository.writeSignup({
      teamName,
      teamNoDays,
      teamCompKnowledge,
      player1: resolved1,
      player2: resolved2,
      player3: resolved3,
      additionalComments,
    });
    if (!result || result.rowNumber === null) {
      return null;
    }
    return { ...result, timing: this.signupTiming(result.seasonInfo) };
  }

  private signupTiming(
    seasonInfo: SignupResult["seasonInfo"],
  ): LeagueSignupTiming {
    const now = new Date();
    if (new Date(seasonInfo.startDate) < now) {
      return "season_started";
    }
    if (new Date(seasonInfo.signupPrioEndDate) < now) {
      return "after_prio_window";
    }
    return "on_time";
  }

  async subRequest(
    teamDivision: string,
    teamName: string,
    weekNumber: string,
    playerOut: LeaguePlayer,
    playerIn: LeaguePlayer,
    playerInDivision: string,
    commandUser: DiscordUserRef,
    additionalComments: string,
  ): Promise<{
    rowNumber: number | null;
    sheetUrl: string | null;
    tabName: string | null;
  }> {
    const [resolvedOut, resolvedIn] =
      await this.overstatService.resolvePlayerOverstatLinks([
        playerOut,
        playerIn,
      ]);
    const result = await this.repository.writeSubRequest({
      teamDivision,
      teamName,
      weekNumber,
      playerOut: resolvedOut,
      playerIn: resolvedIn,
      playerInDivision,
      commandUser,
      additionalComments,
    });
    return {
      rowNumber: result.rowNumber,
      sheetUrl: result.url,
      tabName: result.tabName,
    };
  }

  async rosterChange(
    teamDivision: string,
    teamName: string,
    playerOut: LeaguePlayer,
    playerIn: LeaguePlayer,
    commandUser: DiscordUserRef,
    additionalComments: string,
  ): Promise<{
    rowNumber: number | null;
    sheetUrl: string | null;
    tabName: string | null;
  }> {
    const [resolvedOut, resolvedIn] =
      await this.overstatService.resolvePlayerOverstatLinks([
        playerOut,
        playerIn,
      ]);
    const result = await this.repository.writeRosterChange({
      teamDivision,
      teamName,
      playerOut: resolvedOut,
      playerIn: resolvedIn,
      commandUser,
      additionalComments,
    });
    return {
      rowNumber: result.rowNumber,
      sheetUrl: result.url,
      tabName: result.tabName,
    };
  }

  async getRosterDiscordIds(): Promise<Map<string, string>> {
    return this.repository.getRosterDiscordIds();
  }
}
