import { DiscordUserRef } from "../types/discord-ref";
import { LeaguePlayer, SheetsPlayer } from "../models/league-models";
import { PreparedLeagueApplication } from "../models/league-application";

export interface SignupData {
  teamName: string;
  teamNoDays: string;
  teamCompKnowledge: string;
  player1: SheetsPlayer;
  player2: SheetsPlayer;
  player3: SheetsPlayer;
  additionalComments: string;
  /**
   * The team's league application, from
   * LeagueApplicationService.prepareSignupApplication. Required when the
   * season has an application form.
   */
  application?: PreparedLeagueApplication;
  /** Discord ID of the signed-in player who submitted; must be one of the three. */
  submittedByDiscordId?: string;
}

export interface SignupResult {
  rowNumber: number | null;
  /**
   * league_teams.id of the new team, from repositories that write Nhost
   * (LeagueDbRepository). Through MirrorLeagueRepository it's there only
   * when Nhost is the primary, as on the website.
   */
  teamId?: string;
  seasonInfo: {
    signupPrioEndDate: string;
    startDate: string;
  };
}

export interface SubRequestData {
  teamDivision: string;
  teamName: string;
  weekNumber: string;
  playerOut: LeaguePlayer;
  playerIn: LeaguePlayer;
  playerInDivision: string;
  commandUser: DiscordUserRef;
  additionalComments: string;
}

export interface RosterChangeData {
  teamDivision: string;
  teamName: string;
  playerOut: LeaguePlayer;
  playerIn: LeaguePlayer;
  commandUser: DiscordUserRef;
  additionalComments: string;
}

export interface WriteResult {
  rowNumber: number | null;
  url: string | null;
  tabName: string | null;
}

export interface LeagueDataRepository {
  getRosterDiscordIds(): Promise<Map<string, string>>;
  writeSignup(data: SignupData): Promise<SignupResult | null>;
  writeSubRequest(data: SubRequestData): Promise<WriteResult>;
  writeRosterChange(data: RosterChangeData): Promise<WriteResult>;
}
