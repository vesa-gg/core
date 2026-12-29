export enum PlayerRank {
  Bronze,
  Silver,
  Gold,
  Plat,
  LowDiamond,
  HighDiamond,
  Masters,
  Pred,
}

export enum VesaDivision {
  None,
  Division1,
  Division2,
  Division3,
  Division4,
  Division5,
  Division6,
  Division7,
  Division8,
  // Division9,
  // Division10,
}

/** How many of a team's players have been on a VESA roster before, from their previous divisions. */
export function countReturningPlayers(
  previousDivisions: VesaDivision[],
): number {
  return previousDivisions.filter((division) => division !== VesaDivision.None)
    .length;
}

/**
 * A team's average previous division, over its returning players only: 1 is the
 * strongest. Not rounded, so teams sort on the exact value. Null when nobody
 * has played before.
 */
export function averagePreviousDivision(
  previousDivisions: VesaDivision[],
): number | null {
  const returning = previousDivisions.filter(
    (division) => division !== VesaDivision.None,
  );
  if (returning.length === 0) {
    return null;
  }
  return (
    returning.reduce((sum, division) => sum + division, 0) / returning.length
  );
}

export enum Platform {
  pc,
  playstation,
  xbox,
  switch,
}

export interface LeaguePlayer {
  name: string;
  discordId: string;
  overstatLink?: string;
}

export interface SheetsPlayer extends LeaguePlayer {
  elo: number | undefined;
  rank: PlayerRank;
  previous_season_vesa_division: VesaDivision;
  /** Team the player was on last VESA season, if any. */
  previous_season_team_name?: string;
  platform: Platform;
}
