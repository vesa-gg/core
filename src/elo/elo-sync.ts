/**
 * Plans a sync of generated ELO ratings into players.elo: what would change,
 * and whether it is safe to write. Pure (no I/O) so it can be tested and
 * dry-run anywhere; EloService does the reading and writing.
 *
 * Ratings are matched to players by Overstat ID. A player with an elo but no
 * rating is set back to null, so stale or test values don't linger.
 */

/** One generated rating, keyed by Overstat player ID. */
export interface EloRating {
  overstatId: string;
  elo: number;
  /** YYYY-MM-DD of the player's last scrim, for the future-date check. */
  lastPlayed?: string;
}

/** The players row fields a sync reads. */
export interface EloSyncPlayer {
  id: string;
  displayName: string | null;
  overstatId: string | null;
  elo: number | null;
}

export interface EloSyncChange {
  playerId: string;
  name: string;
  from: number | null;
  to: number | null;
}

export interface EloSyncLimits {
  /** Every rating must be within [minElo, maxElo]. */
  minElo: number;
  maxElo: number;
  /** The ratings must cover at least this many players. */
  minRatedPlayers: number;
  /** At most this share of existing values may be cleared. */
  maxClearedShare: number;
  /** Existing values may move at most this much on average. */
  maxMeanShift: number;
}

export const DEFAULT_ELO_SYNC_LIMITS: EloSyncLimits = {
  minElo: 800,
  maxElo: 2600,
  minRatedPlayers: 1000,
  maxClearedShare: 0.1,
  maxMeanShift: 150,
};

/** Share and mean-shift checks only apply past this many rows. */
const MIN_ROWS_FOR_SHARE_CHECKS = 20;

export interface EloSyncPlan {
  changes: EloSyncChange[];
  counts: {
    ratings: number;
    checked: number;
    matched: number;
    added: number;
    changed: number;
    cleared: number;
    unchanged: number;
  };
  /** Mean absolute move of values that change from one number to another. */
  meanShift: number;
  /** Range of the values players will hold after the sync, or null if none. */
  valueRange: { min: number; median: number; max: number } | null;
  /** Failed checks. A write should not happen unless this is empty. */
  failures: string[];
}

/**
 * @param today YYYY-MM-DD; a lastPlayed more than a day after it fails the
 *   future-date check (a misdated scrim file).
 */
export function planEloSync(
  ratings: EloRating[],
  players: EloSyncPlayer[],
  today: string,
  limits: EloSyncLimits = DEFAULT_ELO_SYNC_LIMITS,
): EloSyncPlan {
  const failures: string[] = [];

  const outOfRange = ratings.filter(
    (r) => !(r.elo >= limits.minElo && r.elo <= limits.maxElo),
  );
  if (outOfRange.length > 0) {
    failures.push(
      `${outOfRange.length} rating(s) outside ${limits.minElo}–${limits.maxElo}, e.g. ${outOfRange[0].overstatId}: ${outOfRange[0].elo}`,
    );
  }
  const tomorrow = addDays(today, 1);
  const future = ratings.filter((r) => r.lastPlayed && r.lastPlayed > tomorrow);
  if (future.length > 0) {
    failures.push(
      `${future.length} player(s) last played after ${today}, e.g. ${future[0].overstatId} on ${future[0].lastPlayed}; a scrim file is misdated`,
    );
  }
  if (ratings.length < limits.minRatedPlayers) {
    failures.push(
      `only ${ratings.length} rated players (expected at least ${limits.minRatedPlayers})`,
    );
  }

  const ratingOf = new Map<string, number>();
  for (const r of ratings) {
    ratingOf.set(r.overstatId, Math.round(r.elo));
  }
  const targetFor = (p: EloSyncPlayer): number | null =>
    (p.overstatId ? ratingOf.get(p.overstatId) : undefined) ?? null;

  const changes: EloSyncChange[] = [];
  const after: number[] = [];
  let matched = 0;
  let unchanged = 0;
  for (const p of players) {
    const target = targetFor(p);
    if (target !== null) {
      matched++;
      after.push(target);
    }
    const current = p.elo === null ? null : Number(p.elo);
    if (current === target) {
      unchanged++;
      continue;
    }
    changes.push({
      playerId: p.id,
      name: p.displayName ?? p.overstatId ?? p.id,
      from: current,
      to: target,
    });
  }

  const existing = players.filter((p) => p.elo !== null).length;
  const cleared = changes.filter((c) => c.to === null).length;
  const moved = changes.filter((c) => c.from !== null && c.to !== null);
  const meanShift =
    moved.length > 0
      ? moved.reduce((sum, c) => sum + Math.abs(c.to! - c.from!), 0) /
        moved.length
      : 0;

  if (
    existing >= MIN_ROWS_FOR_SHARE_CHECKS &&
    cleared / existing > limits.maxClearedShare
  ) {
    failures.push(
      `would clear ${cleared} of ${existing} existing values (over ${limits.maxClearedShare * 100}%)`,
    );
  }
  if (
    moved.length >= MIN_ROWS_FOR_SHARE_CHECKS &&
    meanShift > limits.maxMeanShift
  ) {
    failures.push(
      `existing values would move ${meanShift.toFixed(0)} points on average (limit ${limits.maxMeanShift})`,
    );
  }

  after.sort((a, b) => a - b);
  return {
    changes,
    counts: {
      ratings: ratings.length,
      checked: players.length,
      matched,
      added: changes.filter((c) => c.from === null).length,
      changed: moved.length,
      cleared,
      unchanged,
    },
    meanShift,
    valueRange:
      after.length > 0
        ? {
            min: after[0],
            median: after[Math.floor(after.length / 2)],
            max: after[after.length - 1],
          }
        : null,
    failures,
  };
}

/** A short Markdown report of a plan, for logs and job summaries. */
export function formatEloSyncReport(plan: EloSyncPlan, title: string): string {
  const { counts } = plan;
  const sign = (n: number) => (n > 0 ? `+${n}` : `${n}`);
  const cell = (s: string) => s.replace(/\|/g, "\\|");
  const lines = [
    `## ${title}`,
    "",
    `${counts.ratings} rated players.`,
    "",
    "| | Players |",
    "|---|---:|",
    `| Checked (have an Overstat ID or an elo) | ${counts.checked} |`,
    `| Matched to a rating | ${counts.matched} |`,
    `| New value (was empty) | ${counts.added} |`,
    `| Changed value | ${counts.changed} |`,
    `| Cleared (no rating) | ${counts.cleared} |`,
    `| Unchanged | ${counts.unchanged} |`,
    "",
  ];
  if (plan.valueRange) {
    const { min, median, max } = plan.valueRange;
    lines.push(
      `Values after sync: min ${min}, median ${median}, max ${max}.`,
      "",
    );
  }
  const moved = plan.changes
    .filter((c) => c.from !== null && c.to !== null)
    .sort((a, b) => b.to! - b.from! - (a.to! - a.from!));
  if (moved.length > 0) {
    lines.push(
      `Changed values moved ${plan.meanShift.toFixed(1)} points on average. Biggest moves:`,
      "",
      "| Player | From | To | Change |",
      "|---|---:|---:|---:|",
    );
    const shown = [...moved.slice(0, 5), ...moved.slice(-5).reverse()].filter(
      (c, i, all) => all.indexOf(c) === i,
    );
    for (const c of shown) {
      lines.push(
        `| ${cell(c.name)} | ${c.from} | ${c.to} | ${sign(c.to! - c.from!)} |`,
      );
    }
    lines.push("");
  }
  lines.push(
    plan.failures.length > 0
      ? `**Checks failed:**\n${plan.failures.map((f) => `- ${f}`).join("\n")}`
      : "All checks passed.",
  );
  return lines.join("\n");
}

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
