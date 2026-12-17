import { DB } from "../db/db";
import { GqlInput } from "../db/graphql-literal";
import {
  LeagueTeamSignupHistoryInsert,
  LeagueTeamSignupHistoryRow,
} from "../db/table.interfaces";
import { SignupHistoryEntry } from "../models/league-signup-history";
import { SignupHistoryWrite } from "./league-data.repository";

// Signup change history (league_team_signup_history) between its stored rows
// and the domain shape. Shared by the repositories that write it in the same
// request as the change it records: LeagueDbRepository (signup edits and
// approved requests) and LeagueApplicationRepository (answers-only edits).

export function toSignupHistoryEntry(
  row: LeagueTeamSignupHistoryRow,
): SignupHistoryEntry {
  return {
    id: row.id,
    teamId: row.teamId,
    changedAt: row.changedAt,
    changedBy: { discordId: row.changedByDiscordId, name: row.changedByName },
    source: row.source,
    requestId: row.requestId,
    approvedBy: row.approvedByName,
    before: row.before as SignupHistoryEntry["before"],
    after: row.after as SignupHistoryEntry["after"],
    changedFields: row.changedFields,
    reviewStatusBefore: row.reviewStatusBefore,
    reviewStatusAfter: row.reviewStatusAfter,
  };
}

/** A change history row as stored: the people as player IDs, the snapshots as JSON. */
export async function signupHistoryInsert(
  db: DB,
  history: SignupHistoryWrite,
): Promise<LeagueTeamSignupHistoryInsert> {
  const changedBy = await db.insertPlayerIfNotExists(
    history.changedBy.id,
    history.changedBy.displayName,
  );
  const approvedBy = history.approvedBy
    ? await db.insertPlayerIfNotExists(
        history.approvedBy.id,
        history.approvedBy.displayName,
      )
    : null;
  return {
    changedByPlayerId: changedBy.id,
    source: history.source,
    requestId: history.requestId ?? null,
    approvedByPlayerId: approvedBy?.id ?? null,
    before: asJson(history.before),
    after: asJson(history.after),
    changedFields: history.changedFields,
    reviewStatusBefore: history.reviewStatusBefore,
    reviewStatusAfter: history.reviewStatusAfter,
  };
}

/** Through JSON, so optional fields left undefined are dropped. */
export function asJson(value: unknown): GqlInput {
  return JSON.parse(JSON.stringify(value)) as GqlInput;
}
