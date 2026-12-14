import { DiscordUserRef } from "../types/discord-ref";
import { LeaguePlayer, SheetsPlayer } from "../models/league-models";
import {
  LeagueApplicationAnswers,
  LeagueApplicationForm,
  PreparedLeagueApplication,
} from "../models/league-application";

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

/** A signed-up team as stored, for checking and making an edit to its signup. */
export interface StoredTeamSignup {
  teamId: string;
  seasonId: string;
  teamName: string;
  teamNoDays: string;
  teamCompKnowledge: string;
  additionalComments: string;
  /** league_teams.status: "pending", or "dropped" when the team left. */
  status: string;
  /** The season's signup end. */
  signupEndDate: string;
  /**
   * The end of the season's priority window: the team can edit its signup
   * itself until then. Afterwards placements start, so changes go to admins.
   */
  signupPrioEndDate: string;
  /** In slot order, with overstat links from the players table. */
  players: [SheetsPlayer, SheetsPlayer, SheetsPlayer];
  /** Null for a season that took signups without an application. */
  application: {
    form: LeagueApplicationForm;
    answers: LeagueApplicationAnswers;
    /** Guards edits: passed back unchanged by whoever loaded it. */
    updatedAt: string;
    reviewStatus: string;
  } | null;
}

/** A team's edited signup, every field as it should now be. */
export interface SignupEditData {
  /** The team before the edit. The sheet finds the team's row by it. */
  previous: StoredTeamSignup;
  teamName: string;
  teamNoDays: string;
  teamCompKnowledge: string;
  player1: SheetsPlayer;
  player2: SheetsPlayer;
  player3: SheetsPlayer;
  additionalComments: string;
  /** Checked against `form`; the stored answers when they didn't change. */
  answers: LeagueApplicationAnswers;
  /** The application's updatedAt as the editor loaded it. */
  loadedUpdatedAt: string;
}

export interface SignupEditResult {
  /** The application's new updatedAt; null when a teammate or a review got there first and nothing changed. */
  updatedAt: string | null;
}

export interface LeagueDataRepository {
  getRosterDiscordIds(): Promise<Map<string, string>>;
  writeSignup(data: SignupData): Promise<SignupResult | null>;
  /** Null when there's no such team, or this repository can't look teams up by ID. */
  getTeamSignup(teamId: string): Promise<StoredTeamSignup | null>;
  updateSignup(data: SignupEditData): Promise<SignupEditResult>;
  writeSubRequest(data: SubRequestData): Promise<WriteResult>;
  writeRosterChange(data: RosterChangeData): Promise<WriteResult>;
}
