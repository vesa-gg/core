import { DiscordUserRef } from "../types/discord-ref";
import {
  LeaguePlayer,
  SheetsPlayer,
  VesaDivision,
} from "../models/league-models";
import {
  PreparedLeagueApplication,
  validateLeagueApplication,
} from "../models/league-application";
import {
  LeagueDataRepository,
  SignupResult,
  StoredTeamSignup,
} from "../repositories/league-data.repository";
import { OverstatService } from "./overstat";
import {
  LeagueApplicationAccessError,
  LeagueApplicationStateError,
} from "./league-application";

export { SheetsPlayer, SignupResult, StoredTeamSignup };

/** A team's signup as its own players see it, to edit it. */
export interface TeamSignupView extends StoredTeamSignup {
  /** Whether the team can edit it now: pending review, before the priority deadline. */
  editable: boolean;
}

/** A team's signup as edited: every field, as it should now be. */
export interface TeamSignupEdit {
  teamName: string;
  teamNoDays: string;
  teamCompKnowledge: string;
  players: [SheetsPlayer, SheetsPlayer, SheetsPlayer];
  additionalComments: string;
  /** Unchecked answers to the team's form; leave out to keep the saved ones. */
  answers?: unknown;
}

const NOT_ON_TEAM = "Only the team's players can see or edit its signup";
const STALE_SIGNUP_EDIT =
  "Someone changed this signup while you were editing it. Reload to see their changes, then edit again.";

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

  /** A team's signup, for one of its three players to edit. */
  async getTeamSignup(
    actor: DiscordUserRef,
    teamId: string,
    now: Date = new Date(),
  ): Promise<TeamSignupView> {
    const team = await this.requireOwnTeam(actor, teamId);
    let editable = true;
    try {
      this.checkEditable(team, now);
    } catch {
      editable = false;
    }
    return { ...team, editable };
  }

  /**
   * Edits a team's signup: team details, roster and, when given, the
   * application answers. Every rule a signup goes through is checked again,
   * before anything is saved:
   * - The editor must be one of the team's players, before and after the edit.
   * - Three different players.
   * - The team has an application (so the edit can be guarded), hasn't
   *   dropped, is still pending review, and the season's priority window
   *   hasn't ended: after it, placements start and admins must approve
   *   changes.
   * - Answers are checked against the team's form.
   * - Overstat links must be valid and match any stored link (see
   *   resolvePlayerOverstatLinks).
   * - No player may be on another team this season (checked as it saves).
   *
   * `loadedUpdatedAt` is the application's updatedAt as loaded: the edit is
   * refused if a teammate saved, or a review landed, since. Returns the new
   * updatedAt and the players as written.
   */
  async editSignup(
    teamId: string,
    edit: TeamSignupEdit,
    editedBy: DiscordUserRef,
    loadedUpdatedAt: string,
    now: Date = new Date(),
  ): Promise<{
    updatedAt: string;
    players: [SheetsPlayer, SheetsPlayer, SheetsPlayer];
  }> {
    const previous = await this.requireOwnTeam(editedBy, teamId);
    const application = this.checkEditable(previous, now);
    const ids = edit.players.map((player) => player.discordId);
    if (new Set(ids).size !== 3) {
      throw Error("A team needs three different players");
    }
    if (!ids.includes(editedBy.id)) {
      throw Error(
        "You can't take yourself off the team. Ask one of the other players to make that change.",
      );
    }
    const answers =
      edit.answers === undefined
        ? application.answers
        : validateLeagueApplication(application.form.questions, edit.answers);
    if (application.updatedAt !== loadedUpdatedAt) {
      throw new LeagueApplicationStateError(STALE_SIGNUP_EDIT);
    }
    const players = (await this.overstatService.resolvePlayerOverstatLinks(
      edit.players,
    )) as [SheetsPlayer, SheetsPlayer, SheetsPlayer];
    const { updatedAt } = await this.repository.updateSignup({
      previous,
      teamName: edit.teamName,
      teamNoDays: edit.teamNoDays,
      teamCompKnowledge: edit.teamCompKnowledge,
      player1: players[0],
      player2: players[1],
      player3: players[2],
      additionalComments: edit.additionalComments,
      answers,
      loadedUpdatedAt,
    });
    if (!updatedAt) {
      // Changed between the read above and the write.
      throw new LeagueApplicationStateError(STALE_SIGNUP_EDIT);
    }
    return { updatedAt, players };
  }

  private async requireOwnTeam(
    actor: DiscordUserRef,
    teamId: string,
  ): Promise<StoredTeamSignup> {
    const team = await this.repository.getTeamSignup(teamId);
    // Same answer for "no such team" and "not your team".
    if (
      !team ||
      !team.players.some((player) => player.discordId === actor.id)
    ) {
      throw new LeagueApplicationAccessError(NOT_ON_TEAM);
    }
    return team;
  }

  /** The team's application, when its signup can be edited now; throws why not otherwise. */
  private checkEditable(
    team: StoredTeamSignup,
    now: Date,
  ): NonNullable<StoredTeamSignup["application"]> {
    if (!team.application) {
      throw new LeagueApplicationStateError(
        "This team signed up without an application, so its signup can't be edited here. Ask a League admin in Discord.",
      );
    }
    if (team.status === "dropped") {
      throw new LeagueApplicationStateError(
        "This team has dropped, so its signup can't be edited",
      );
    }
    // Placements start after the priority window, so from then on a team
    // can't change its own signup; admins have to approve changes.
    if (now > new Date(team.signupPrioEndDate)) {
      throw new LeagueApplicationStateError(
        "The priority signup window has ended, so changes to your signup need a League admin's approval. Reach out in Discord.",
      );
    }
    if (team.application.reviewStatus !== "pending") {
      throw new LeagueApplicationStateError(
        "This application has already been reviewed, so the signup can't be edited",
      );
    }
    return team.application;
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
