import {
  Platform,
  PlayerRank,
  SheetsPlayer,
  VesaDivision,
} from "../models/league-models";
import { LeagueSignupEditRequestRow } from "../db/table.interfaces";
import { SignupSnapshot } from "../models/league-signup-history";
import {
  SignupEditProposal,
  SignupEditRequest,
} from "./league-data.repository";

// Signup edit requests (league_signup_edit_requests) between their stored
// rows and the domain shape. Shared by LeagueDbRepository, which keeps them,
// and LeagueApplicationRepository, which shows reviewers the open ones.

/** A numeric enum's value from its stored name ("Gold" -> PlayerRank.Gold). */
export function enumFromName<E extends Record<string, string | number>>(
  enumObject: E,
  name: string,
  what: string,
): E[keyof E] {
  const value = Object.prototype.hasOwnProperty.call(enumObject, name)
    ? enumObject[name as keyof E]
    : undefined;
  if (typeof value !== "number") {
    throw new Error(`Unknown stored ${what}: ${name}`);
  }
  return value;
}

/**
 * A proposal as stored in league_signup_edit_requests.proposed: rank,
 * platform and division by name ("Gold", "pc", "Division2"), like
 * league_team_players, so reordering an enum can't change what an old
 * request says.
 */
export function storedProposal(proposal: SignupEditProposal): unknown {
  return {
    ...proposal,
    players: proposal.players.map((player) => ({
      ...player,
      rank: PlayerRank[player.rank],
      platform: Platform[player.platform],
      previous_season_vesa_division:
        VesaDivision[player.previous_season_vesa_division],
    })),
  };
}

/** A stored proposal back as the service uses it (see storedProposal). */
function proposalFromStored(stored: unknown): SignupEditProposal {
  const proposal = stored as Omit<SignupEditProposal, "players"> & {
    players: (Omit<
      SheetsPlayer,
      "rank" | "platform" | "previous_season_vesa_division"
    > & {
      rank: string;
      platform: string;
      previous_season_vesa_division: string;
    })[];
  };
  return {
    ...proposal,
    players: proposal.players.map((player) => ({
      ...player,
      rank: enumFromName(PlayerRank, player.rank, "rank"),
      platform: enumFromName(Platform, player.platform, "platform"),
      previous_season_vesa_division: enumFromName(
        VesaDivision,
        player.previous_season_vesa_division,
        "division",
      ),
    })) as SignupEditProposal["players"],
  };
}

export function toSignupEditRequest(
  row: LeagueSignupEditRequestRow,
): SignupEditRequest {
  return {
    id: row.id,
    teamId: row.teamId,
    teamName: row.teamName,
    seasonId: row.seasonId,
    requestedBy: {
      discordId: row.requestedByDiscordId,
      name: row.requestedByName,
    },
    requestedAt: row.requestedAt,
    previous: row.previous as SignupSnapshot,
    proposed: proposalFromStored(row.proposed),
    baseUpdatedAt: row.baseUpdatedAt,
    status: row.status,
    decidedBy: row.decidedByName,
    decidedAt: row.decidedAt,
    decisionNote: row.decisionNote,
  };
}
