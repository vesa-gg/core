type uuid = string;

export interface ScrimSignupsWithPlayers {
  scrim_id: uuid;
  date_time: string;
  team_name: string;
  signup_player_id: uuid;
  signup_player_discord_id: string;
  signup_player_display_name: string;
  player_one_id: uuid;
  player_one_discord_id: string;
  player_one_display_name: string;
  player_one_overstat_id: string;
  player_one_elo: number;
  player_two_id: uuid;
  player_two_discord_id: string;
  player_two_display_name: string;
  player_two_overstat_id: string;
  player_two_elo: number;
  player_three_id: uuid;
  player_three_discord_id: string;
  player_three_display_name: string;
  player_three_overstat_id: string;
  player_three_elo: number;
}

export interface Scrims {
  id: uuid;
  date_time_field: string;
  discord_channel: string;
  active: boolean;
  overstat_id?: string;
  scrim_type: string;
}

export interface LeagueTeamPlayerInsert {
  playerId: string;
  slot: number;
  apexRank: string;
  platform: string;
  prevSeasonDivision: string;
  prevSeasonTeamName?: string | null;
  elo: number | null;
}

/** A league team as signed up, for editing its signup (see DB.getLeagueTeamSignup). */
export interface LeagueTeamSignupRow {
  teamId: string;
  seasonId: string;
  teamName: string;
  daysUnableToPlay: string;
  compKnowledge: string;
  additionalComments: string | null;
  /** league_teams.status: "pending", or "dropped" when the team left. */
  status: string;
  /** The season's signup_end_date. */
  signupEndDate: string;
  /** The season's signup_prio_end_date. */
  signupPrioEndDate: string;
  /** The season's start_date. */
  startDate: string;
  /** In slot order. */
  players: {
    slot: number;
    apexRank: string;
    platform: string;
    prevSeasonDivision: string;
    prevSeasonTeamName: string | null;
    elo: number | null;
    playerId: string;
    discordId: string;
    displayName: string | null;
    overstatId: string | null;
  }[];
  /** Null for a season that took signups without an application. */
  application: {
    formId: string;
    answers: Record<string, string | string[]>;
    updatedAt: string;
    reviewStatus: string;
  } | null;
}

export type LeagueSignupEditRequestStatus =
  "pending" | "approved" | "denied" | "withdrawn" | "replaced";

/** A row of league_signup_edit_requests, with the team's name and season. */
export interface LeagueSignupEditRequestRow {
  id: string;
  teamId: string;
  teamName: string;
  seasonId: string;
  requestedByPlayerId: string;
  requestedByDiscordId: string;
  requestedByName: string | null;
  requestedAt: string;
  /** As stored: the caller knows the shapes. */
  previous: unknown;
  proposed: unknown;
  baseUpdatedAt: string;
  status: LeagueSignupEditRequestStatus;
  decidedByPlayerId: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
}

/** A league_team_signup_history row to insert. */
export interface LeagueTeamSignupHistoryInsert {
  changedByPlayerId: string;
  source: "team_edit" | "approved_request";
  requestId: string | null;
  approvedByPlayerId: string | null;
  before: unknown;
  after: unknown;
  changedFields: string[];
  reviewStatusBefore: string;
  reviewStatusAfter: string;
}

/** A league_team_signup_history row, with names. */
export interface LeagueTeamSignupHistoryRow {
  id: string;
  teamId: string;
  changedAt: string;
  changedByDiscordId: string;
  changedByName: string | null;
  source: "team_edit" | "approved_request";
  requestId: string | null;
  approvedByName: string | null;
  before: unknown;
  after: unknown;
  changedFields: string[];
  reviewStatusBefore: string;
  reviewStatusAfter: string;
}

export interface LeagueSubRequestInsert {
  seasonId: string;
  teamId: string | null;
  teamName: string;
  division: string;
  weekNumber: string;
  playerOutId: string;
  playerInId: string;
  playerInDivision: string;
  requestedById: string;
  additionalComments: string | null;
}

export interface LeagueRosterChangeInsert {
  seasonId: string;
  teamId: string | null;
  teamName: string;
  division: string;
  playerOutId: string;
  playerInId: string;
  requestedById: string;
  additionalComments: string | null;
}
