/**
 * League lobby sorting board: admins sort a season's accepted teams into
 * lobbies by skill, lobby 1 the strongest. Several admins work on one board
 * at once, so every change is one small write (a team's lobby and rank), a
 * team is held ("claimed") while someone drags it, and the board is sorted
 * as a draft and then published, which freezes it.
 *
 * This file holds the shapes and the pure rules the service and the website
 * share: rank arithmetic, lobby order and ELO seeding.
 */
import { ApplicationReviewStatus } from "./league-application";

export type LobbyBoardStatus = "draft" | "published";

export type LobbyBoardAction =
  | "round"
  | "move"
  | "undo"
  | "seed"
  | "lobbies"
  | "publish"
  | "reopen"
  | "waitlist"
  | "accept";

/** Placement days come first; the last round sets the final divisions. */
export type LobbyRoundKind = "placement" | "divisions";

/** Gap between neighbouring ranks when a lobby is written from scratch. */
export const RANK_STEP = 1024;
/** Below this gap a lobby is renumbered instead of halving again. */
export const MIN_RANK_GAP = 1e-6;
/** Teams in an Apex custom lobby. */
export const LOBBY_SIZE = 20;
export const MAX_LOBBIES = 50;
/** How long a claim lasts without being renewed. */
export const CLAIM_SECONDS = 30;

export interface LobbyBoardPlayer {
  playerId: string;
  displayName: string;
  discordId: string;
  /** ELO recorded at signup, else the player's current ELO, else null. */
  elo: number | null;
  apexRank: string | null;
  platform: string | null;
  prevSeasonDivision: string | null;
}

/** A team the board can show, with what admins sort by. */
export interface LobbyBoardTeam {
  teamId: string;
  teamName: string;
  /** league_teams.status: "pending", or "dropped" when the team left. */
  teamStatus: string;
  /** The application review, or null when the team has no application. */
  reviewStatus: ApplicationReviewStatus | null;
  /** Reviewers' overall score for the application, admin-only. */
  affinityScore: number | null;
  /**
   * Whether the team belongs on the board: not dropped, and accepted or
   * waitlisted when the season takes applications. A placed team that stops
   * being eligible stays where it is, flagged, until an admin moves it out.
   */
  eligible: boolean;
  /**
   * The application is waitlisted. A waitlisted team can still be placed in
   * a lobby (to evaluate it on a placement day); this is about the team, not
   * where it sits.
   */
  waitlisted: boolean;
  /** The three players' ELO added up, scaled up from the known ones; null when none is known. */
  combinedElo: number | null;
  /** How many of the players have a known ELO. */
  eloKnown: number;
  players: LobbyBoardPlayer[];
  submittedAt: string;
}

export interface LobbyPlacement {
  teamId: string;
  lobby: number;
  rank: number;
  placedByName: string;
  updatedAt: string;
}

export interface LobbyClaim {
  teamId: string;
  claimedByDiscordId: string;
  claimedByName: string;
  expiresAt: string;
}

export interface LobbyBoardLogEntry {
  id: string;
  action: LobbyBoardAction;
  teamId: string | null;
  teamName: string | null;
  fromLobby: number | null;
  fromRank: number | null;
  toLobby: number | null;
  toRank: number | null;
  details: Record<string, unknown> | null;
  /** The entry this one undid. */
  undoesId: string | null;
  actorDiscordId: string;
  actorName: string;
  createdAt: string;
}

/** One round of a season's sorting. */
export interface LobbyRound {
  boardId: string;
  round: number;
  kind: LobbyRoundKind;
  /** "Placement day 2", "Final divisions". */
  label: string;
  status: LobbyBoardStatus;
  lobbyCount: number;
}

/** The parts of a board that change while admins sort. */
export interface LobbyBoardState {
  boardId: string;
  seasonId: string;
  round: number;
  kind: LobbyRoundKind;
  label: string;
  lobbyCount: number;
  status: LobbyBoardStatus;
  publishedAt: string | null;
  publishedByName: string | null;
  updatedAt: string;
  placements: LobbyPlacement[];
  claims: LobbyClaim[];
}

/** Everything the board page loads once; changes then stream in. */
export interface LobbyBoardView extends LobbyBoardState {
  seasonName: string;
  /** Every round of the season, in order. */
  rounds: LobbyRound[];
  /** True when the season has an application form: only accepted and waitlisted teams are eligible. */
  requiresAcceptance: boolean;
  teams: LobbyBoardTeam[];
  /** Newest first. */
  log: LobbyBoardLogEntry[];
  /** The server's clock when this was read, so a browser can judge claim expiry. */
  serverTime: string;
  /**
   * Until when the caller's browser may read the board through Hasura, or
   * null when no grant was asked for. Renew it with keepViewing.
   */
  viewerExpiresAt: string | null;
}

/**
 * A rank between two neighbours (either may be missing: top or bottom of
 * the lobby, or an empty lobby). Null when the gap is too small to split,
 * and the lobby should be renumbered.
 */
export function rankBetween(
  before: number | null,
  after: number | null,
): number | null {
  if (before === null && after === null) {
    return RANK_STEP;
  }
  if (before === null) {
    return after! - RANK_STEP;
  }
  if (after === null) {
    return before + RANK_STEP;
  }
  if (after - before < MIN_RANK_GAP * 2) {
    return null;
  }
  return before + (after - before) / 2;
}

/** Placements in one lobby, in board order (rank, then team id for ties). */
export function lobbyOrder<
  T extends { lobby: number; rank: number; teamId: string },
>(placements: T[], lobby: number): T[] {
  return placements
    .filter((placement) => placement.lobby === lobby)
    .sort(comparePlacements);
}

export function comparePlacements(
  a: { rank: number; teamId: string },
  b: { rank: number; teamId: string },
): number {
  return (
    a.rank - b.rank || (a.teamId < b.teamId ? -1 : a.teamId > b.teamId ? 1 : 0)
  );
}

/**
 * Where a team lands: in `lobby`, straight after `afterTeamId` (null for the
 * top). Falls back to straight before `beforeTeamId`, then to the bottom of
 * the lobby, when the neighbour the admin dropped next to has moved since.
 *
 * Returns the moved team's rank, plus new ranks for the whole lobby when it
 * had to be renumbered (`renumbered`, in order, including the moved team).
 */
export function placeInLobby(
  lobbyTeams: { teamId: string; rank: number }[],
  movingTeamId: string,
  afterTeamId: string | null,
  beforeTeamId: string | null = null,
): { rank: number; renumbered: { teamId: string; rank: number }[] | null } {
  const order = [...lobbyTeams]
    .filter((team) => team.teamId !== movingTeamId)
    .sort(comparePlacements);
  let index: number;
  const afterIndex =
    afterTeamId === null
      ? -1
      : order.findIndex((t) => t.teamId === afterTeamId);
  const beforeIndex =
    beforeTeamId === null
      ? -1
      : order.findIndex((t) => t.teamId === beforeTeamId);
  if (afterTeamId === null) {
    index = 0;
  } else if (afterIndex >= 0) {
    index = afterIndex + 1;
  } else if (beforeIndex >= 0) {
    index = beforeIndex;
  } else {
    index = order.length;
  }
  const before = index > 0 ? order[index - 1].rank : null;
  const after = index < order.length ? order[index].rank : null;
  const rank = rankBetween(before, after);
  if (rank !== null) {
    return { rank, renumbered: null };
  }
  const ids = order.map((team) => team.teamId);
  ids.splice(index, 0, movingTeamId);
  const renumbered = ids.map((teamId, i) => ({
    teamId,
    rank: (i + 1) * RANK_STEP,
  }));
  return {
    rank: renumbered[index].rank,
    renumbered,
  };
}

/**
 * Strongest first: higher combined ELO, unknown ELO last. Ties, and teams
 * with no ELO, go in signup order, since ELO may not be filled in when
 * sorting starts.
 */
export function compareTeamsBySkill(
  a: LobbyBoardTeam,
  b: LobbyBoardTeam,
): number {
  if (a.combinedElo !== b.combinedElo) {
    if (a.combinedElo === null) return 1;
    if (b.combinedElo === null) return -1;
    return b.combinedElo - a.combinedElo;
  }
  return compareSignupOrder(a, b);
}

/** Signup order: first to sign up first. */
export function compareSignupOrder(
  a: { submittedAt: string; teamName: string },
  b: { submittedAt: string; teamName: string },
): number {
  return (
    a.submittedAt.localeCompare(b.submittedAt) ||
    a.teamName.localeCompare(b.teamName)
  );
}

/**
 * A starting draft for the lobbies Head of League chose: eligible teams
 * that aren't waitlisted, strongest first, LOBBY_SIZE to a lobby, lobby 1
 * the strongest. Teams beyond the lobbies stay unsorted, and waitlisted
 * teams stay on the waitlist; admins then adjust by hand.
 */
export function seedByElo(
  teams: LobbyBoardTeam[],
  lobbyCount: number,
): {
  placements: { teamId: string; lobby: number; rank: number }[];
  /** Accepted teams that didn't fit in the lobbies. */
  left: number;
} {
  const ordered = teams
    .filter((team) => team.eligible && !team.waitlisted)
    .sort(compareTeamsBySkill);
  const seats = lobbyCount * LOBBY_SIZE;
  const placements = ordered.slice(0, seats).map((team, i) => ({
    teamId: team.teamId,
    lobby: Math.floor(i / LOBBY_SIZE) + 1,
    rank: ((i % LOBBY_SIZE) + 1) * RANK_STEP,
  }));
  return { placements, left: Math.max(0, ordered.length - seats) };
}

/**
 * The lobby count to start a season with: as many full lobbies as the
 * eligible teams fill, at least one. Only a starting point; Head of League
 * sets the real count, usually lower, to keep a healthy waitlist.
 */
export function suggestedLobbyCount(eligibleTeams: number): number {
  return Math.min(
    MAX_LOBBIES,
    Math.max(1, Math.floor(eligibleTeams / LOBBY_SIZE)),
  );
}

/**
 * The three players' ELO added up. With a player's ELO unknown, the known
 * ones are scaled up to three players, so a team isn't sorted low just
 * because a player has no rating yet; `eloKnown` says how many were known.
 */
export function combinedElo(elos: (number | null)[]): {
  combinedElo: number | null;
  eloKnown: number;
} {
  const known = elos.filter(
    (elo): elo is number => typeof elo === "number" && Number.isFinite(elo),
  );
  if (known.length === 0) {
    return { combinedElo: null, eloKnown: 0 };
  }
  const total = known.reduce((sum, elo) => sum + elo, 0);
  const players = Math.max(elos.length, 3);
  return {
    combinedElo: Math.round((total / known.length) * players),
    eloKnown: known.length,
  };
}

/** Whether a claim is still held at `now`. */
export function claimIsLive(claim: LobbyClaim, now: Date): boolean {
  return new Date(claim.expiresAt).getTime() > now.getTime();
}
