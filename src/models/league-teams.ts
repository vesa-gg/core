import type { ApplicationReviewStatus } from "./league-application";

/** A team in a season that hasn't dropped, with its players. */
export interface LeagueTeamRoster {
  teamId: string;
  teamName: string;
  /** Null when the team signed up without an application. */
  reviewStatus: ApplicationReviewStatus | null;
  players: { discordId: string; name: string | null }[];
}

/** A league team as scrim prio tells them apart. Names aren't unique, so match by id. */
export interface LeagueRosterTeam {
  id: string;
  name: string;
}
