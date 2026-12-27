import type { ApplicationReviewStatus } from "./league-application";

/**
 * Players on two league teams (docs/specs/players-on-two-teams.md): being on
 * another active team is a flag, not a refusal. The one refusal is two
 * active teams with the same three players.
 */

/** A team in a season that hasn't dropped, with its players. */
export interface LeagueTeamRoster {
  teamId: string;
  teamName: string;
  /** Null when the team signed up without an application. */
  reviewStatus: ApplicationReviewStatus | null;
  players: { discordId: string; name: string | null }[];
}

/** One player on another active team this season. */
export interface PlayerOnOtherTeam {
  player: { discordId: string; name: string | null };
  team: {
    teamId: string;
    teamName: string;
    reviewStatus: ApplicationReviewStatus | null;
  };
}

/** As PlayerOnOtherTeam, for teams, who don't see each other's review status. */
export interface PlayerOnOtherTeamView {
  player: { discordId: string; name: string | null };
  teamName: string;
}

/** A league team as scrim prio tells them apart. Names aren't unique, so match by id. */
export interface LeagueTeamRef {
  id: string;
  name: string;
}

/**
 * Saving would put a player on two active teams, and whoever is saving hasn't
 * confirmed that yet. Show them `players` and save again, confirmed.
 */
export class PlayersOnOtherTeamsError extends Error {
  constructor(readonly players: PlayerOnOtherTeam[]) {
    super(`${describePlayersOnOtherTeams(players)} this season.`);
    this.name = "PlayersOnOtherTeamsError";
  }
}

/** Whether a team that hasn't dropped is still in the season: not rejected. */
function isActive(team: LeagueTeamRoster): boolean {
  return team.reviewStatus !== "rejected";
}

function otherActiveTeams(
  teams: LeagueTeamRoster[],
  exceptTeamId: string | null,
): LeagueTeamRoster[] {
  return teams.filter((team) => isActive(team) && team.teamId !== exceptTeamId);
}

/** Which of these players are on an active team other than `exceptTeamId`. */
export function findPlayersOnOtherTeams(
  teams: LeagueTeamRoster[],
  discordIds: string[],
  exceptTeamId: string | null,
): PlayerOnOtherTeam[] {
  const wanted = new Set(discordIds);
  return otherActiveTeams(teams, exceptTeamId).flatMap((team) =>
    team.players
      .filter((player) => wanted.has(player.discordId))
      .map((player) => ({
        player,
        team: {
          teamId: team.teamId,
          teamName: team.teamName,
          reviewStatus: team.reviewStatus,
        },
      })),
  );
}

/** The active team other than `exceptTeamId` with exactly these players, if any. */
export function findTeamWithSamePlayers(
  teams: LeagueTeamRoster[],
  discordIds: string[],
  exceptTeamId: string | null,
): LeagueTeamRoster | null {
  const wanted = new Set(discordIds);
  return (
    otherActiveTeams(teams, exceptTeamId).find(
      (team) =>
        team.players.length === wanted.size &&
        team.players.every((player) => wanted.has(player.discordId)),
    ) ?? null
  );
}

/** Why two teams with the same three players are refused, naming the other one. */
export function sameTeamMessage(other: { teamName: string }): string {
  return `${other.teamName} already has the same three players this season.`;
}

/** "Ace is already on Hawks; Bo is already on Owls". */
export function describePlayersOnOtherTeams(
  players: PlayerOnOtherTeam[],
): string {
  return players
    .map(
      ({ player, team }) =>
        `${player.name ?? "A player"} is already on ${team.teamName}`,
    )
    .join("; ");
}

export function toTeamPlayersOnOtherTeams(
  players: PlayerOnOtherTeam[],
): PlayerOnOtherTeamView[] {
  return players.map(({ player, team }) => ({
    player,
    teamName: team.teamName,
  }));
}
