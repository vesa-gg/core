import {
  Platform,
  PlayerRank,
  SheetsPlayer,
  VesaDivision,
} from "./league-models";
import { LeagueApplicationAnswers } from "./league-application";

/** A player as a signup snapshot records them: what a change can touch. */
export interface SignupSnapshotPlayer {
  discordId: string;
  name: string;
  rank: string;
  platform: string;
  previousSeasonDivision: string;
  previousSeasonTeamName: string | null;
  overstatId: string | null;
}

/**
 * A team's signup at one moment, as the change history and change requests
 * record it. An answers-only edit records just `answers`.
 */
export interface SignupSnapshot {
  teamName: string;
  teamNoDays: string;
  teamCompKnowledge: string;
  additionalComments: string;
  players: [SignupSnapshotPlayer, SignupSnapshotPlayer, SignupSnapshotPlayer];
  answers: LeagueApplicationAnswers;
}

export type PartialSignupSnapshot = Partial<SignupSnapshot>;

export type SignupChangeSource = "team_edit" | "approved_request";

/** One row of league_team_signup_history. */
export interface SignupHistoryEntry {
  id: string;
  teamId: string;
  changedAt: string;
  changedBy: { discordId: string; name: string | null };
  source: SignupChangeSource;
  requestId: string | null;
  approvedBy: string | null;
  before: PartialSignupSnapshot;
  after: PartialSignupSnapshot;
  /** Keys as flattenSignupSnapshot names them: teamName, player2, answers.goals, ... */
  changedFields: string[];
  reviewStatusBefore: string;
  reviewStatusAfter: string;
}

/**
 * What changed in an application since it was last reviewed, compared
 * against the version that was reviewed. Null when nothing has.
 */
export interface SignupChangesSinceReview {
  /** The review status the application had when it was first changed after its review. */
  previousReviewStatus: string;
  /** When the first change after the review was made. */
  since: string;
  /** How many changes have been made since the review. */
  changeCount: number;
  /** Fields that differ from the reviewed version, with its value and the current one. */
  fields: { field: string; reviewed: string | null; current: string | null }[];
}

/** A signup player as a snapshot records them. */
export function snapshotPlayer(player: SheetsPlayer): SignupSnapshotPlayer {
  return {
    discordId: player.discordId,
    name: player.name,
    rank: PlayerRank[player.rank],
    platform: Platform[player.platform],
    previousSeasonDivision: VesaDivision[player.previous_season_vesa_division],
    previousSeasonTeamName: player.previous_season_team_name?.trim() || null,
    overstatId: overstatIdFromLink(player.overstatLink),
  };
}

/** A whole signup as a snapshot records it. */
export function signupSnapshot(signup: {
  teamName: string;
  teamNoDays: string;
  teamCompKnowledge: string;
  additionalComments: string;
  players: [SheetsPlayer, SheetsPlayer, SheetsPlayer];
  answers: LeagueApplicationAnswers;
}): SignupSnapshot {
  return {
    teamName: signup.teamName,
    teamNoDays: signup.teamNoDays,
    teamCompKnowledge: signup.teamCompKnowledge,
    additionalComments: signup.additionalComments,
    players: signup.players.map(snapshotPlayer) as SignupSnapshot["players"],
    answers: signup.answers,
  };
}

/**
 * A snapshot as field name -> comparable text. Players are compared by who
 * they are and what they entered, not by display name, which Discord can
 * change on its own.
 */
export function flattenSignupSnapshot(
  snapshot: PartialSignupSnapshot,
): Map<string, string> {
  const fields = new Map<string, string>();
  for (const key of [
    "teamName",
    "teamNoDays",
    "teamCompKnowledge",
    "additionalComments",
  ] as const) {
    if (snapshot[key] !== undefined) {
      fields.set(key, snapshot[key]);
    }
  }
  snapshot.players?.forEach((player, i) => {
    fields.set(
      `player${i + 1}`,
      JSON.stringify([
        player.discordId,
        player.rank,
        player.platform,
        player.previousSeasonDivision,
        player.previousSeasonTeamName,
        player.overstatId,
      ]),
    );
  });
  if (snapshot.answers) {
    for (const [key, value] of Object.entries(snapshot.answers)) {
      fields.set(`answers.${key}`, answerText(value));
    }
  }
  return fields;
}

/** The fields that differ between two snapshots, in a stable order. */
export function changedSignupFields(
  before: PartialSignupSnapshot,
  after: PartialSignupSnapshot,
): string[] {
  const a = flattenSignupSnapshot(before);
  const b = flattenSignupSnapshot(after);
  // Answers can only be compared when both sides have them; an empty answer
  // is left out of the stored answers.
  const keys = new Set([...a.keys(), ...b.keys()]);
  return [...keys]
    .filter((key) => {
      if (key.startsWith("answers.") && (!before.answers || !after.answers)) {
        return false;
      }
      return (a.get(key) ?? "") !== (b.get(key) ?? "");
    })
    .sort(fieldOrder);
}

/**
 * Compares the application as it is now against the version that was
 * reviewed. `sinceReview` is the team's history after the review, oldest
 * first: the first entry to touch a field holds its reviewed value, the last
 * its current one.
 */
export function signupChangesSinceReview(
  sinceReview: SignupHistoryEntry[],
): SignupChangesSinceReview | null {
  if (sinceReview.length === 0) {
    return null;
  }
  const reviewed = new Map<string, string>();
  const current = new Map<string, string>();
  for (const entry of sinceReview) {
    const before = flattenSignupSnapshot(entry.before);
    const after = flattenSignupSnapshot(entry.after);
    for (const field of entry.changedFields) {
      if (!reviewed.has(field)) {
        reviewed.set(field, before.get(field) ?? "");
      }
      current.set(field, after.get(field) ?? "");
    }
  }
  const fields = [...reviewed.entries()]
    .filter(([field, value]) => value !== current.get(field))
    .sort(([a], [b]) => fieldOrder(a, b))
    .map(([field, value]) => ({
      field,
      reviewed: value === "" ? null : value,
      current: current.get(field) || null,
    }));
  return {
    previousReviewStatus: sinceReview[0].reviewStatusBefore,
    since: sinceReview[0].changedAt,
    changeCount: sinceReview.length,
    fields,
  };
}

function answerText(value: string | string[]): string {
  return Array.isArray(value) ? value.join(", ") : value;
}

const FIELD_ORDER = [
  "teamName",
  "teamNoDays",
  "teamCompKnowledge",
  "player1",
  "player2",
  "player3",
  "additionalComments",
];

function fieldOrder(a: string, b: string): number {
  const rank = (field: string) => {
    const i = FIELD_ORDER.indexOf(field);
    return i === -1 ? FIELD_ORDER.length : i;
  };
  return rank(a) - rank(b) || a.localeCompare(b);
}

/** The player ID in an overstat.gg player link, or the link as given. */
function overstatIdFromLink(link: string | undefined): string | null {
  if (!link?.trim()) {
    return null;
  }
  const match = /overstat\.gg\/player\/(\d+)/.exec(link);
  return match ? match[1] : link.trim();
}
