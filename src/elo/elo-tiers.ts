/**
 * Rating tier bands — the single source of truth for tier names, thresholds,
 * and colors. Used by both the scrims leaderboard and the rating-explanation
 * panel so they can never drift apart.
 *
 * Thresholds are percentile cuts of the real distribution (S22–S31 rated
 * player-seasons, mean ~1511, sd ~128 at expectationScale 600 / carryover
 * 0.8): Elite ~top 3%, Expert ~top 11%, Veteran ~top 25%, Skilled ~top half,
 * Novice ~top 80%. They keep the shares the 800-scale tiers had. Re-cut them
 * from scripts/eval data if expectationScale or ratingCarryover changes.
 */
export interface EloTier {
  name: string;
  /** Inclusive lower bound; the first tier a rating meets (top-down) wins. */
  min: number;
  color: string;
}

/** Ordered highest tier first. */
export const ELO_TIERS: EloTier[] = [
  { name: "Elite", min: 1750, color: "#ffd77a" },
  { name: "Expert", min: 1675, color: "#b48aff" },
  { name: "Veteran", min: 1600, color: "#ff2c5c" },
  { name: "Skilled", min: 1500, color: "#3d9bff" },
  { name: "Novice", min: 1400, color: "#00d4ff" },
  { name: "Rookie", min: -Infinity, color: "#9a9aad" },
];

export function tierFor(elo: number): EloTier {
  return ELO_TIERS.find((t) => elo >= t.min) ?? ELO_TIERS[ELO_TIERS.length - 1];
}

/** Display range for a tier, e.g. "1800+", "1500–1599", "< 1400". */
export function tierRangeLabel(tier: EloTier): string {
  const index = ELO_TIERS.indexOf(tier);
  if (index === 0) return `${tier.min}+`;
  if (tier.min === -Infinity) return `< ${ELO_TIERS[index - 1].min}`;
  return `${tier.min}–${ELO_TIERS[index - 1].min - 1}`;
}
