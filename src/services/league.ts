import { DiscordUserRef } from "../types/discord-ref";
import {
  LeaguePlayer,
  SheetsPlayer,
  VesaDivision,
} from "../models/league-models";
import { PreparedLeagueApplication } from "../models/league-application";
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
  /** The players as written, with their overstat links resolved. */
  players: [SheetsPlayer, SheetsPlayer, SheetsPlayer];
}

/** What a sub request or roster change wrote, and where. */
export interface LeagueChangeResult {
  rowNumber: number | null;
  sheetUrl: string | null;
  tabName: string | null;
  /** The players as written, with their overstat links resolved. */
  playerOut: LeaguePlayer;
  playerIn: LeaguePlayer;
}

export class LeagueService {
  constructor(
    private repository: LeagueDataRepository,
    private overstatService: OverstatService,
  ) {}

  // Every league write applies the league rules and settles each player's
  // overstat link (see resolvePlayerOverstatLinks) before writing, throwing a
  // message fit for the user when a rule fails. Results carry the players as
  // written, so callers can show the resolved links.

  /**
   * Signs a team up. Checked before any link is saved or the sheet written:
   * - `signedUpBy` must be one of the team's three players.
   * - Overstat links must be valid and match any stored link (see
   *   resolvePlayerOverstatLinks).
   *
   * Returns null when the sheet's response can't be read; otherwise the row,
   * the signup's timing and the players as written.
   */
  async signup(
    teamName: string,
    teamNoDays: string,
    teamCompKnowledge: string,
    player1: SheetsPlayer,
    player2: SheetsPlayer,
    player3: SheetsPlayer,
    additionalComments: string,
    signedUpBy: DiscordUserRef,
    // From the website: the team's application, checked with
    // LeagueApplicationService.prepareSignupApplication.
    application?: PreparedLeagueApplication,
  ): Promise<LeagueSignupResult | null> {
    if (
      ![player1, player2, player3].some(
        (player) => player.discordId === signedUpBy.id,
      )
    ) {
      throw Error("Whoever signs a team up must be one of its players");
    }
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
      ...(application && {
        application,
        submittedByDiscordId: signedUpBy.id,
      }),
    });
    if (!result || result.rowNumber === null) {
      return null;
    }
    return {
      ...result,
      timing: this.signupTiming(result.seasonInfo),
      players: [resolved1, resolved2, resolved3],
    };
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

  /**
   * Requests a sub. Checked in order, before any link is saved or the sheet
   * written:
   * - `teamDivision` and `playerInDivision` must be VesaDivision names
   *   ("Division1", "None", ...); anything else throws "Unknown division".
   * - The team must be in a real division, not "None".
   * - The player subbing in can't be from a higher division than the team.
   *   A player with no division ("None") can sub into any team.
   * - Overstat links must be valid and match any stored link (see
   *   resolvePlayerOverstatLinks), and the player subbing out needs a link,
   *   given or stored, unless the request says they have none.
   *
   * Returns where the request was written, and the players as written.
   */
  async subRequest(
    teamDivision: string,
    teamName: string,
    weekNumber: string,
    playerOut: LeaguePlayer,
    playerIn: LeaguePlayer,
    playerInDivision: string,
    commandUser: DiscordUserRef,
    additionalComments: string,
  ): Promise<LeagueChangeResult> {
    const teamRank = this.teamDivisionRank(teamName, teamDivision);
    const playerInRank = this.divisionRank(playerInDivision);
    if (playerInRank !== VesaDivision.None && playerInRank < teamRank) {
      throw Error(
        `${playerIn.name} is in ${playerInDivision}, a higher division than the team's (${teamDivision})`,
      );
    }
    const [resolvedOut, resolvedIn] =
      await this.overstatService.resolvePlayerOverstatLinks(
        [playerOut, playerIn],
        { requireLinkFor: [playerOut.discordId] },
      );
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
      playerOut: resolvedOut,
      playerIn: resolvedIn,
    };
  }

  /**
   * Requests a roster change. Checked in order, before any link is saved or
   * the sheet written:
   * - `teamDivision` must be a VesaDivision name ("Division1", ...); anything
   *   else throws "Unknown division".
   * - The team must be in a real division, not "None".
   * - Overstat links must be valid and match any stored link (see
   *   resolvePlayerOverstatLinks), and the player leaving needs a link, given
   *   or stored, unless the request says they have none.
   *
   * Returns where the change was written, and the players as written.
   */
  async rosterChange(
    teamDivision: string,
    teamName: string,
    playerOut: LeaguePlayer,
    playerIn: LeaguePlayer,
    commandUser: DiscordUserRef,
    additionalComments: string,
  ): Promise<LeagueChangeResult> {
    this.teamDivisionRank(teamName, teamDivision);
    const [resolvedOut, resolvedIn] =
      await this.overstatService.resolvePlayerOverstatLinks(
        [playerOut, playerIn],
        { requireLinkFor: [playerOut.discordId] },
      );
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
      playerOut: resolvedOut,
      playerIn: resolvedIn,
    };
  }

  // A team always plays in a real division; only a player can have none.
  private teamDivisionRank(teamName: string, division: string): VesaDivision {
    const rank = this.divisionRank(division);
    if (rank === VesaDivision.None) {
      throw Error(`${teamName} must be in a division, not ${division}`);
    }
    return rank;
  }

  // The VesaDivision value for a division name ("Division1", "None", ...).
  // A lower value is a higher division. Throws "Unknown division" for any
  // other string, including numbers and inherited property names.
  private divisionRank(division: string): VesaDivision {
    // Own name keys only: a numeric enum also maps numbers back to names
    // ("0" -> "None"), and plain lookups reach inherited properties
    // ("toString", "__proto__").
    const rank = Object.prototype.hasOwnProperty.call(VesaDivision, division)
      ? VesaDivision[division as keyof typeof VesaDivision]
      : undefined;
    if (typeof rank !== "number") {
      throw Error(`Unknown division: ${division}`);
    }
    return rank;
  }

  async getRosterDiscordIds(): Promise<Map<string, string>> {
    return this.repository.getRosterDiscordIds();
  }
}
