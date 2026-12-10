import { DB } from "../db/db";
import {
  DEFAULT_ELO_SYNC_LIMITS,
  EloRating,
  EloSyncLimits,
  EloSyncPlan,
  planEloSync,
} from "../elo/elo-sync";

export interface EloSyncOptions {
  /** Apply the plan. Without it, only plan (a dry run). */
  write?: boolean;
  /** Write even if a check failed. */
  force?: boolean;
  /** YYYY-MM-DD; defaults to today (UTC). */
  today?: string;
  limits?: EloSyncLimits;
}

export interface EloSyncResult {
  plan: EloSyncPlan;
  /** Rows updated; 0 for a dry run or when a check blocked the write. */
  written: number;
  /** True when checks failed and the write was skipped. */
  blocked: boolean;
}

/**
 * VESA's own ELO, computed from scrim history (src/elo/elo-engine.ts) and
 * stored in players.elo. Runs alongside MmrService's ApexAPM MMR: same key
 * (the player's Overstat ID), same Map shape, so seeding can show both.
 *
 * Runtime-neutral: works in Node (scrim-bot) and Cloudflare Workers.
 */
export class EloService {
  constructor(private db: DB) {}

  /** Overstat ID → elo for every player that has one. */
  async getEloMap(): Promise<Map<string, number>> {
    const players = await this.db.getPlayersForEloSync();
    const map = new Map<string, number>();
    for (const p of players) {
      if (p.overstatId && p.elo !== null) {
        map.set(p.overstatId, p.elo);
      }
    }
    return map;
  }

  /**
   * Compares ratings with players.elo and, with `write`, applies the
   * difference. Checks in planEloSync() block the write unless `force`.
   */
  async sync(
    ratings: EloRating[],
    options: EloSyncOptions = {},
  ): Promise<EloSyncResult> {
    const today = options.today ?? new Date().toISOString().slice(0, 10);
    const players = await this.db.getPlayersForEloSync();
    const plan = planEloSync(
      ratings,
      players,
      today,
      options.limits ?? DEFAULT_ELO_SYNC_LIMITS,
    );

    if (!options.write || plan.changes.length === 0) {
      return { plan, written: 0, blocked: false };
    }
    if (plan.failures.length > 0 && !options.force) {
      return { plan, written: 0, blocked: true };
    }
    const written = await this.db.setPlayerElos(
      plan.changes.map((c) => ({ playerId: c.playerId, elo: c.to })),
    );
    if (written !== plan.changes.length) {
      throw new Error(
        `ELO sync expected ${plan.changes.length} updates, the database reported ${written}`,
      );
    }
    return { plan, written, blocked: false };
  }
}
