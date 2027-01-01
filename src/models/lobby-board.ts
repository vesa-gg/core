/**
 * League lobby board: League admins sort a season's teams into lobbies by
 * skill, the strongest first, several at once. Rules: docs/specs/lobby-board.md.
 *
 * This file holds the shapes and the pure rules the service and the website
 * share: rounds, team lists, rank arithmetic, lobby defaults and seeding.
 */
import { ApplicationReviewStatus, ReviewBoardRow } from "./league-application";
import {
  LEAGUE_DIVISIONS,
  LeagueDivisionName,
  matchDayName,
} from "./league-schedule";

export type LobbyBoardStatus = "draft" | "published";

export type LobbyBoardAction =
  "round" | "move" | "undo" | "seed" | "lobbies" | "publish" | "reopen";

/** A round for each placement day, then one for the final divisions. */
export type LobbyRoundKind = "placement" | "divisions";

/** Gap between neighbouring ranks when a lobby is written from scratch. */
export const RANK_STEP = 1024;
/** Below this gap a lobby is renumbered instead of halving again. */
export const MIN_RANK_GAP = 1e-6;
/** Teams in an Apex custom lobby. */
export const LOBBY_SIZE = 20;
export const MAX_LOBBIES = 50;
export const MAX_LOBBY_NAME = 40;
/** How long a claim lasts without being renewed. */
export const CLAIM_SECONDS = 30;

export interface LobbyBoardPlayer {
  playerId: string;
  displayName: string;
  discordId: string;
  /** The player's current ELO, not the one saved at signup. Null when they have none. */
  elo: number | null;
  apexRank: string | null;
  platform: string | null;
  prevSeasonDivision: string | null;
  prevSeasonTeamName: string | null;
  overstatId: string | null;
}

/**
 * A team on the board, with everything core has about it except its answers,
 * review note and comments, which load when its application is opened.
 */
export interface LobbyBoardTeam {
  teamId: string;
  teamName: string;
  /** league_teams.status: "pending", or "dropped" when the team left. */
  teamStatus: string;
  /**
   * The application's review. Null when the team has no application, and for
   * every team in a season without an application form.
   */
  reviewStatus: ApplicationReviewStatus | null;
  /** Reviewers' overall score for the application, admin-only. */
  affinityScore: number | null;
  /** The three players' ELO added up, scaled up from the known ones; null when none is known. */
  combinedElo: number | null;
  /** How many of the players have a known ELO. */
  eloKnown: number;
  /** averagePreviousDivision of the players: 1 is the strongest, null when nobody has played before. */
  averagePreviousDivision: number | null;
  /** How many of the players have been on a VESA roster before. */
  returningPlayers: number;
  players: LobbyBoardPlayer[];
  submittedAt: string;
  /** The team's scheduling conflicts, in its own words. "Open schedule" when it left them blank. */
  teamNoDays: string;
  teamCompKnowledge: string;
  additionalComments: string;
  /** Its row in the review list. Null whenever reviewStatus is. */
  review: ReviewBoardRow | null;
  /**
   * Its lobby in every published round, in round order, from each round's
   * latest publish record. A round it wasn't placed in is left out. For the
   * ones before a round, see earlierLobbies.
   */
  publishedLobbies: PublishedLobby[];
}

/** The lobby a team was in when a round was last published. */
export interface PublishedLobby extends Pick<
  LobbyRound,
  "boardId" | "kind" | "label"
> {
  lobbyId: string;
  /** The lobby's name and division when it was published. */
  lobbyName: string;
  division: LeagueDivisionName;
}

/** The lists teams are in while they aren't in a lobby, in the order shown. */
export const TEAM_LISTS = [
  "unsorted",
  "waitlist",
  "pending",
  "rejected",
  "dropped",
] as const;
export type TeamList = (typeof TEAM_LISTS)[number];

/**
 * Which list a team belongs to. A team with no review status (it has no
 * application, or its season has no form) counts as accepted.
 */
export function teamList(
  team: Pick<LobbyBoardTeam, "teamStatus" | "reviewStatus">,
): TeamList {
  if (team.teamStatus === "dropped") {
    return "dropped";
  }
  switch (team.reviewStatus) {
    case "waitlisted":
      return "waitlist";
    case "pending":
    case "rejected":
      return team.reviewStatus;
    default:
      return "unsorted";
  }
}

/** The teams the suggested lobby count and seeding are for. */
function isAcceptedOrPending(
  team: Pick<LobbyBoardTeam, "teamStatus" | "reviewStatus">,
): boolean {
  return ["unsorted", "pending"].includes(teamList(team));
}

/** Whether a team can be put in a lobby: every team but rejected and dropped ones. */
export function isPlaceable(
  team: Pick<LobbyBoardTeam, "teamStatus" | "reviewStatus">,
): boolean {
  const list = teamList(team);
  return list !== "rejected" && list !== "dropped";
}

/** One of a round's lobbies. The first is the strongest. */
export interface BoardLobby {
  lobbyId: string;
  /** Orders the lobbies, lowest first; fractional, like a placement's. */
  rank: number;
  name: string;
  /** The division the lobby counts as. */
  division: LeagueDivisionName;
}

/** A lobby to add. The database gives it its id. */
export type NewLobby = Omit<BoardLobby, "lobbyId">;

export interface LobbyPlacement {
  teamId: string;
  lobbyId: string;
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
  /** Null when the team wasn't in a lobby. */
  fromLobbyId: string | null;
  /** The lobby's name when this happened. */
  fromLobbyName: string | null;
  fromRank: number | null;
  toLobbyId: string | null;
  toLobbyName: string | null;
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
  /**
   * Identifies the round within its season, counting them as they were
   * started. Not their order: a placement day added late comes before rounds
   * started earlier.
   */
  round: number;
  kind: LobbyRoundKind;
  /** The placement day a placement round is for. */
  matchDayId: string | null;
  /** The placement day's name in the schedule, or "Final divisions". */
  label: string;
  status: LobbyBoardStatus;
}

/** The round Head of League can start next. */
export interface NextLobbyRound extends Pick<
  LobbyRound,
  "kind" | "matchDayId" | "label"
> {
  /** The round it starts as a copy of, once published. Null for a season's first round. */
  copies: Pick<LobbyRound, "boardId" | "round" | "label" | "status"> | null;
  /** A round after it has started: its placement day was added to the schedule late. */
  late: boolean;
}

/** One round's board as it stands. */
export interface LobbyBoardState extends LobbyRound {
  seasonId: string;
  publishedAt: string | null;
  publishedByName: string | null;
  updatedAt: string;
  /** Strongest first. */
  lobbies: BoardLobby[];
  placements: LobbyPlacement[];
  claims: LobbyClaim[];
}

/** The parts of the page that change while admins sort, sent live. */
export interface LobbyBoardLive extends LobbyBoardState {
  /** Every round of the season, in order: by placement day, then the final divisions. */
  rounds: LobbyRound[];
  /** What comes after the last round; null after the final divisions. */
  nextRound: NextLobbyRound | null;
  /** Newest first. */
  log: LobbyBoardLogEntry[];
}

/** The season's teams, sent live so a saved review shows on the board. */
export interface LobbyBoardSeasonTeams {
  seasonName: string;
  /** Whether the season has an application form, and so review statuses. */
  takesApplications: boolean;
  /** Every team that signed up, in signup order. */
  teams: LobbyBoardTeam[];
}

/** Everything the board page loads. */
export interface LobbyBoardView extends LobbyBoardLive, LobbyBoardSeasonTeams {
  /** The server's clock when this was read, so a browser can judge claim expiry. */
  serverTime: string;
}

/** A team's division for the rules that need one, from the lobby board. */
export interface TeamLobbyDivision {
  division: LeagueDivisionName;
  lobbyName: string;
  /** A placement lobby only stands in for a division. */
  kind: LobbyRoundKind;
  roundLabel: string;
  publishedAt: string;
}

export const FINAL_DIVISIONS = "Final divisions";

export function roundLabel(
  kind: LobbyRoundKind,
  dayNumber: number | null,
): string {
  return kind === "divisions" || dayNumber === null
    ? FINAL_DIVISIONS
    : matchDayName({ type: "placement", number: dayNumber }, []);
}

/**
 * The round to start next: the first placement day in the schedule that has
 * no round yet, else the final divisions. Null once they all have one.
 * `rounds` are in order: by placement day, then the final divisions.
 *
 * A round copies the one before it. A placement day added late comes before
 * rounds that have started; with none before it, it copies the one after it.
 */
export function nextLobbyRound(
  rounds: LobbyRound[],
  placementDays: { id: string; number: number }[],
): NextLobbyRound | null {
  const days = [...placementDays].sort((a, b) => a.number - b.number);
  const day = days.find(
    ({ id }) => !rounds.some((round) => round.matchDayId === id),
  );
  if (!day) {
    return rounds.some((round) => round.kind === "divisions")
      ? null
      : {
          kind: "divisions",
          matchDayId: null,
          label: FINAL_DIVISIONS,
          copies: rounds.at(-1) ?? null,
          late: false,
        };
  }
  // Every day before this one has a round, since this is the first without.
  const before = days.indexOf(day);
  return {
    kind: "placement",
    matchDayId: day.id,
    label: roundLabel("placement", day.number),
    copies: rounds[before - 1] ?? rounds[0] ?? null,
    late: rounds.length > before,
  };
}

/** A team's published lobbies from the rounds before this one. `rounds` are in order. */
export function earlierLobbies(
  team: Pick<LobbyBoardTeam, "publishedLobbies">,
  rounds: LobbyRound[],
  boardId: string,
): PublishedLobby[] {
  const order = rounds.map((round) => round.boardId);
  const earlier = order.slice(0, Math.max(order.indexOf(boardId), 0));
  return team.publishedLobbies.filter((lobby) =>
    earlier.includes(lobby.boardId),
  );
}

/** The Nth lobby counts as Division N, and any past the lowest as the lowest. */
export function defaultDivision(position: number): LeagueDivisionName {
  return LEAGUE_DIVISIONS[Math.min(position, LEAGUE_DIVISIONS.length) - 1];
}

const LOBBY_WORD: Record<LobbyRoundKind, string> = {
  placement: "Lobby",
  divisions: "Division",
};

/**
 * What a new lobby at `position` (from 1) is called: "Lobby N" in a placement
 * round, "Division N" in the final one. When it goes between others and that
 * name is taken, the next free number, since the others keep their names.
 */
export function defaultLobbyName(
  kind: LobbyRoundKind,
  position: number,
  taken: string[],
): string {
  let number = position;
  while (taken.includes(`${LOBBY_WORD[kind]} ${number}`)) {
    number++;
  }
  return `${LOBBY_WORD[kind]} ${number}`;
}

/**
 * A lobby's name in a round copied from another. "Lobby 2" becomes
 * "Division 2" in the final divisions, and the other way round when a
 * placement round copies those; a name Head of League chose stays.
 */
export function copiedLobbyName(
  name: string,
  from: LobbyRoundKind,
  to: LobbyRoundKind,
): string {
  const [word, number, ...rest] = name.split(" ");
  return word === LOBBY_WORD[from] && /^\d+$/.test(number) && !rest.length
    ? `${LOBBY_WORD[to]} ${number}`
    : name;
}

/** Orders by rank, then id for ties. */
export function sortLobbies<T extends { rank: number; lobbyId: string }>(
  lobbies: T[],
): T[] {
  return [...lobbies].sort(
    (a, b) => a.rank - b.rank || (a.lobbyId < b.lobbyId ? -1 : 1),
  );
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
  T extends { lobbyId: string; rank: number; teamId: string },
>(placements: T[], lobbyId: string): T[] {
  return placements
    .filter((placement) => placement.lobbyId === lobbyId)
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
 * `oldRank` is reused when it's still right for that spot.
 *
 * Returns the moved team's rank, plus new ranks for the whole lobby when it
 * had to be renumbered (`renumbered`, in order, including the moved team).
 */
export function placeInLobby(
  lobbyTeams: { teamId: string; rank: number }[],
  movingTeamId: string,
  afterTeamId: string | null,
  beforeTeamId: string | null = null,
  oldRank: number | null = null,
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
  const oldRankFits =
    oldRank !== null &&
    (before === null || before < oldRank) &&
    (after === null || oldRank < after);
  const rank = oldRankFits ? oldRank : rankBetween(before, after);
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

/**
 * Lowest average previous division first, Division 1 being the strongest;
 * teams with no returning players last. Ties go in signup order.
 */
export function compareTeamsByPreviousDivision(
  a: LobbyBoardTeam,
  b: LobbyBoardTeam,
): number {
  if (a.averagePreviousDivision !== b.averagePreviousDivision) {
    if (a.averagePreviousDivision === null) return 1;
    if (b.averagePreviousDivision === null) return -1;
    return a.averagePreviousDivision - b.averagePreviousDivision;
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

export interface SeedPlacement {
  teamId: string;
  lobbyId: string;
  rank: number;
}

/** Re-sorts a round by combined ELO (rules: seedLobbies). `noElo` counts the teams left out for having none. */
export function seedByElo(
  teams: LobbyBoardTeam[],
  lobbies: BoardLobby[],
  placements: { teamId: string; lobbyId: string; rank: number }[],
): {
  placements: SeedPlacement[];
  added: number;
  left: number;
  noElo: number;
} {
  const { unrated, ...seed } = seedLobbies(
    teams,
    lobbies,
    placements,
    (team) => team.combinedElo !== null,
    compareTeamsBySkill,
  );
  return { ...seed, noElo: unrated };
}

/**
 * Re-sorts a round by average previous division (rules: seedLobbies).
 * `noReturning` counts the teams left out for having no returning players.
 */
export function seedByPreviousDivision(
  teams: LobbyBoardTeam[],
  lobbies: BoardLobby[],
  placements: { teamId: string; lobbyId: string; rank: number }[],
): {
  placements: SeedPlacement[];
  added: number;
  left: number;
  noReturning: number;
} {
  const { unrated, ...seed } = seedLobbies(
    teams,
    lobbies,
    placements,
    (team) => team.averagePreviousDivision !== null,
    compareTeamsByPreviousDivision,
  );
  return { ...seed, noReturning: unrated };
}

/**
 * Re-sorts a round with the strongest teams, by `compare`, in the first lobby,
 * LOBBY_SIZE to a lobby.
 *
 * - Teams already in a lobby keep a place, whatever their status, but may
 *   move. With more of them than the lobbies hold, the last lobby overfills.
 * - Accepted and pending teams that aren't in one take the spots left,
 *   strongest first; `left` counts those that don't fit. Teams that aren't
 *   rated (no ELO, say) are left out, for admins to place by hand; `unrated`
 *   counts them.
 * - A placed team that isn't rated stays in its lobby, at the same place in it as
 *   far as possible; the others are sorted around it.
 */
function seedLobbies(
  teams: LobbyBoardTeam[],
  lobbies: BoardLobby[],
  placements: { teamId: string; lobbyId: string; rank: number }[],
  isRated: (team: LobbyBoardTeam) => boolean,
  compare: (a: LobbyBoardTeam, b: LobbyBoardTeam) => number,
): {
  placements: SeedPlacement[];
  added: number;
  left: number;
  unrated: number;
} {
  const byId = new Map(teams.map((team) => [team.teamId, team]));
  const placed = new Set(placements.map((p) => p.teamId));
  const order = sortLobbies(lobbies);
  const pinned = order.map(({ lobbyId }) =>
    lobbyOrder(placements, lobbyId).flatMap(({ teamId }, index) => {
      const team = byId.get(teamId);
      return team && !isRated(team) ? [{ teamId, index }] : [];
    }),
  );
  const pinnedIds = new Set(pinned.flat().map((p) => p.teamId));
  const room = pinned.map((stay) => Math.max(0, LOBBY_SIZE - stay.length));
  const movable = teams.filter(
    (team) => placed.has(team.teamId) && !pinnedIds.has(team.teamId),
  );
  const spots = room.reduce((sum, n) => sum + n, 0) - movable.length;
  const unplaced = teams.filter(
    (team) => !placed.has(team.teamId) && isAcceptedOrPending(team),
  );
  const waiting = unplaced.filter(isRated).sort(compare);
  const added = waiting.slice(0, Math.max(0, spots));
  const queue = [...movable, ...added].sort(compare).map((team) => team.teamId);

  const seeded = order.flatMap(({ lobbyId }, i) => {
    const last = i === order.length - 1;
    const ids = queue.splice(0, last ? queue.length : room[i]);
    for (const { teamId, index } of pinned[i]) {
      ids.splice(Math.min(index, ids.length), 0, teamId);
    }
    return ids.map((teamId, place) => ({
      teamId,
      lobbyId,
      rank: (place + 1) * RANK_STEP,
    }));
  });
  return {
    placements: seeded,
    added: added.length,
    left: waiting.length - added.length,
    unrated: unplaced.length - waiting.length,
  };
}

/**
 * The lobby count to start a season with: as many full lobbies as the
 * accepted and pending teams fill, at least one. Only a starting point; Head
 * of League sets the real count, usually lower, to keep a healthy waitlist.
 */
export function suggestedLobbyCount(
  teams: Pick<LobbyBoardTeam, "teamStatus" | "reviewStatus">[],
): number {
  const counted = teams.filter(isAcceptedOrPending).length;
  return Math.min(MAX_LOBBIES, Math.max(1, Math.floor(counted / LOBBY_SIZE)));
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
