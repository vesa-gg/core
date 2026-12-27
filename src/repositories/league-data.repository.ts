import { DiscordUserRef } from "../types/discord-ref";
import { LeagueSeasonRecord } from "../db/db";
import { LeaguePlayer, SheetsPlayer } from "../models/league-models";
import {
  LeagueApplicationAnswers,
  LeagueApplicationForm,
  PreparedLeagueApplication,
} from "../models/league-application";
import {
  SignupChangeSource,
  SignupHistoryEntry,
  SignupSnapshot,
} from "../models/league-signup-history";
import {
  LeagueTeamRef,
  LeagueTeamRoster,
  PlayerOnOtherTeam,
} from "../models/league-teams";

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
  /**
   * The team was told which of its players are on another active team and is
   * signing up anyway. Without it, such a signup throws PlayersOnOtherTeamsError.
   */
  confirmPlayersOnOtherTeams?: boolean;
}

export interface SignupResult {
  rowNumber: number | null;
  /**
   * league_teams.id of the new team, from repositories that write Nhost
   * (LeagueDbRepository). Through MirrorLeagueRepository it's there only
   * when Nhost is the primary, as on the website.
   */
  teamId?: string;
  /** Players who are now on another active team too; also from Nhost only. */
  playersOnOtherTeams?: PlayerOnOtherTeam[];
  seasonInfo: {
    signupPrioEndDate: string;
    startDate: string;
  };
}

export interface SubRequestData {
  /** From findRequestSeason, so every repository writes to the same one. */
  season: LeagueSeasonRecord;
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
  /** From findRequestSeason, so every repository writes to the same one. */
  season: LeagueSeasonRecord;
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
  /** The season's start. From then on, changes are sub requests and roster changes. */
  startDate: string;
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
  /**
   * Sets the application's review back to pending: a team changed a signup
   * that had been reviewed, before the priority deadline. Not set when an
   * admin approves a requested change.
   */
  resetReview?: boolean;
  /** The league_team_signup_history row, written with the change. */
  history: SignupHistoryWrite;
  /**
   * The pending edit request this change applies: it's marked approved (by
   * `history.approvedBy`) in the same transaction, and the change is made
   * only if that took. Not mirrored to the sheet, which has no requests.
   */
  approveRequest?: { requestId: string; note: string | null };
}

/** A change history row as the service describes it, before it's stored. */
export interface SignupHistoryWrite {
  source: SignupChangeSource;
  /** The team's player who made or asked for the change. */
  changedBy: DiscordUserRef;
  /** For an approved request: the request and the admin who approved it. */
  requestId?: string;
  approvedBy?: DiscordUserRef;
  before: Partial<SignupSnapshot>;
  after: Partial<SignupSnapshot>;
  changedFields: string[];
  reviewStatusBefore: string;
  reviewStatusAfter: string;
}

export interface SignupEditResult {
  /** The application's new updatedAt; null when a teammate got there first and nothing changed. */
  updatedAt: string | null;
}

export interface LeagueDataRepository {
  /**
   * Every active league team each player is on, by Discord ID. A player is on
   * more than one while moving between teams.
   */
  getRosterDiscordIds(): Promise<Map<string, LeagueTeamRef[]>>;
  writeSignup(data: SignupData): Promise<SignupResult | null>;
  /** Null when there's no such team, or this repository can't look teams up by ID. */
  getTeamSignup(teamId: string): Promise<StoredTeamSignup | null>;
  /** Throws when another active team this season has the same three players. */
  updateSignup(data: SignupEditData): Promise<SignupEditResult>;
  /** The season a request is for, by its team's name. Throws if there's no telling. */
  findRequestSeason(teamName: string): Promise<LeagueSeasonRecord>;
  writeSubRequest(data: SubRequestData): Promise<WriteResult>;
  writeRosterChange(data: RosterChangeData): Promise<WriteResult>;
}

/** A team's signup as it asks for it to be: what an edit request stores. */
export interface SignupEditProposal {
  teamName: string;
  teamNoDays: string;
  teamCompKnowledge: string;
  players: [SheetsPlayer, SheetsPlayer, SheetsPlayer];
  additionalComments: string;
  /** Checked against the team's form when the request was made. */
  answers: LeagueApplicationAnswers;
}

export type SignupEditRequestStatus =
  | "pending"
  | "approved"
  | "denied"
  | "withdrawn"
  /** The team changed the request: a newer one took its place. */
  | "replaced";

/** A change a team asked for after the priority deadline. */
export interface SignupEditRequest {
  id: string;
  teamId: string;
  teamName: string;
  seasonId: string;
  requestedBy: { discordId: string; name: string | null };
  requestedAt: string;
  /** The signup as it was when the request was made. */
  previous: SignupSnapshot;
  proposed: SignupEditProposal;
  /** The application's updatedAt the request was made against. */
  baseUpdatedAt: string;
  status: SignupEditRequestStatus;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
}

/** Where signup edit requests are kept (Nhost; the sheet has no place for them). */
export interface SignupEditRequestStore {
  /** Every team in a season that hasn't dropped, to find players on two of them. */
  listTeamRosters(seasonId: string): Promise<LeagueTeamRoster[]>;
  /** Stores a request, marking the team's pending one, if any, replaced. Returns its ID. */
  createSignupEditRequest(request: {
    teamId: string;
    requestedBy: DiscordUserRef;
    previous: SignupSnapshot;
    proposed: SignupEditProposal;
    baseUpdatedAt: string;
  }): Promise<string>;
  getSignupEditRequest(id: string): Promise<SignupEditRequest | null>;
  /** The team's requests, newest first. */
  listTeamSignupEditRequests(teamId: string): Promise<SignupEditRequest[]>;
  /** The team's open request, if any. */
  getPendingSignupEditRequest(
    teamId: string,
  ): Promise<SignupEditRequest | null>;
  listSignupEditRequests(
    seasonId: string,
    status?: SignupEditRequestStatus,
  ): Promise<SignupEditRequest[]>;
  /**
   * Moves a request from one status to another. False when it wasn't in
   * `from`: someone else decided or withdrew it first.
   */
  setSignupEditRequestStatus(
    id: string,
    from: SignupEditRequestStatus,
    to: SignupEditRequestStatus,
    decision: { decidedBy: DiscordUserRef | null; note: string | null },
  ): Promise<boolean>;
  /** The team's change history, oldest first; only changes after `after` when given. */
  listSignupHistory(
    teamId: string,
    after?: string,
  ): Promise<SignupHistoryEntry[]>;
}
