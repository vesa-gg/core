import { DB } from "../db/db";
import { Scrim, ScrimSignup, ScrimType } from "../models/Scrims";
import { Actor } from "../types/discord-ref";
import { AuthService } from "./auth";
import { buildMmrMap, fetchMmrFromNhost } from "./mmr-data";
import { PrioService } from "./prio";
import { seedLobbies, SignupService, splitSignups } from "./signups";

/** An active scrim, for the admin screen's scrim picker. */
export interface ScrimSummary {
  id: string;
  discordChannel: string;
  /** ISO timestamp. */
  dateTime: string;
  scrimType: ScrimType;
  signupCount: number;
}

export interface SeedingPlayer {
  id: string;
  discordId: string;
  displayName: string;
  overstatId?: string;
  /** VESA ELO (players.elo); undefined when the player has none. */
  elo?: number;
  /** ApexAPM MMR; undefined when unknown or when MMR couldn't be loaded. */
  mmr?: number;
}

export interface SeedingTeam {
  /** Stable within one response; signups have no exposed id yet. */
  key: string;
  teamName: string;
  /** ISO timestamp of the signup. */
  signedUpAt: string;
  prio?: { amount: number; reasons: string };
  players: SeedingPlayer[];
  /** Average ELO of the players who have one, or 0 if none do. */
  elo: number;
  /** True when the team has no players or any player has no ELO. */
  missingElo: boolean;
  /** Average MMR of the players who have one, or 0 if none do. */
  mmr: number;
  /** True when the team has no players or any player has no MMR. */
  missingMmr: boolean;
  /** Suggested lobby, counted from 1; null for wait-listed teams. */
  lobby: number | null;
}

export interface ScrimSeeding {
  scrim: Omit<ScrimSummary, "signupCount">;
  lobbySize: number;
  /** Lobbies the main list fills. */
  lobbyCount: number;
  /** The rating the suggested lobbies are seeded by. */
  seededBy: "elo";
  /** The main list in suggested order: lobby 1 first. */
  teams: SeedingTeam[];
  /** In prio-then-signup order. */
  waitList: SeedingTeam[];
  /** Set when MMR couldn't be loaded; every team is then missing MMR. */
  mmrError?: string;
}

/**
 * The scrim admin screen's lobby seeding: a scrim's signups, split into main
 * and wait lists by prio exactly as the bot's /get-signups does, with the
 * main list seeded into lobbies by ELO and each player's ELO and MMR so
 * admins can check and move teams.
 *
 * Runtime-neutral (for VESAWeb's Worker). Every method requires
 * `scrim_admin`: MMR is private, see auth-design.md.
 */
export class ScrimSeedingService {
  constructor(
    private db: DB,
    private authService: AuthService,
    private prioService: PrioService,
    private lobbySize: number,
  ) {}

  /** Active scrims, soonest first, with their signup counts. */
  async listActiveScrims(actor: Actor): Promise<ScrimSummary[]> {
    await this.authService.requirePermission(actor, "scrim_admin");
    const scrims = await this.db.getActiveScrims();
    const summaries = await Promise.all(
      scrims.map(async (scrim) => ({
        id: scrim.id,
        discordChannel: scrim.discordChannel,
        dateTime: new Date(scrim.dateTimeField).toISOString(),
        scrimType: scrim.scrimType,
        signupCount: (await this.db.getScrimSignupsWithPlayers(scrim.id))
          .length,
      })),
    );
    return summaries.sort((a, b) => a.dateTime.localeCompare(b.dateTime));
  }

  /**
   * @param scrimId an active scrim's id
   * @param discordIdsWithScrimPass members holding the scrim pass role, as
   *   for SignupService.getSignups
   */
  async getScrimSeeding(
    actor: Actor,
    scrimId: string,
    discordIdsWithScrimPass: string[] = [],
  ): Promise<ScrimSeeding> {
    await this.authService.requirePermission(actor, "scrim_admin");
    const dbScrim = (await this.db.getActiveScrims()).find(
      (s) => s.id === scrimId,
    );
    if (!dbScrim) {
      throw new Error("No active scrim with that id");
    }
    const scrim: Scrim = {
      id: dbScrim.id,
      active: true,
      dateTime: new Date(dbScrim.dateTimeField),
      discordChannel: dbScrim.discordChannel,
      scrimType: dbScrim.scrimType,
    };

    const signups = (await this.db.getScrimSignupsWithPlayers(scrim.id)).map(
      (row) => SignupService.convertDbToScrimSignup(row),
    );
    await this.prioService.getTeamPrioForScrim(
      scrim,
      signups,
      discordIdsWithScrimPass,
    );
    const { mainList, waitList } = splitSignups(signups, this.lobbySize);

    let mmrMap = new Map<string, number>();
    let mmrError: string | undefined;
    try {
      mmrMap = buildMmrMap(await fetchMmrFromNhost(this.db));
    } catch (e) {
      mmrError = e instanceof Error ? e.message : String(e);
    }

    // players.elo comes with each signup row, so ELO needs no extra query.
    const eloMap = new Map<string, number>();
    for (const team of signups) {
      for (const player of team.players) {
        if (
          player.overstatId &&
          player.elo !== undefined &&
          player.elo !== null
        ) {
          eloMap.set(player.overstatId, Number(player.elo));
        }
      }
    }

    let keyIndex = 0;
    const toTeam = (team: ScrimSignup, lobby: number | null): SeedingTeam => {
      const players: SeedingPlayer[] = team.players.map((p) => ({
        id: p.id,
        discordId: p.discordId,
        displayName: p.displayName,
        overstatId: p.overstatId,
        elo: p.overstatId ? eloMap.get(p.overstatId) : undefined,
        mmr: p.overstatId ? mmrMap.get(p.overstatId) : undefined,
      }));
      const elo = average(players.map((p) => p.elo));
      const mmr = average(players.map((p) => p.mmr));
      return {
        key: String(keyIndex++),
        teamName: team.teamName,
        signedUpAt: team.date.toISOString(),
        prio: team.prio,
        players,
        elo: elo.value,
        missingElo: elo.missing,
        mmr: mmr.value,
        missingMmr: mmr.missing,
        lobby,
      };
    };

    // Fewer than two lobbies: nothing to split, everyone plays in lobby 1.
    const seeded = seedLobbies(mainList, eloMap, this.lobbySize);
    const teams = seeded
      ? seeded.map((s) => toTeam(s.team, s.lobby))
      : mainList.map((team) => toTeam(team, 1));

    return {
      scrim: {
        id: scrim.id,
        discordChannel: scrim.discordChannel,
        dateTime: scrim.dateTime.toISOString(),
        scrimType: scrim.scrimType,
      },
      lobbySize: this.lobbySize,
      lobbyCount: Math.max(1, Math.ceil(mainList.length / this.lobbySize)),
      seededBy: "elo",
      teams,
      waitList: waitList.map((team) => toTeam(team, null)),
      mmrError,
    };
  }
}

function average(values: (number | undefined)[]): {
  value: number;
  missing: boolean;
} {
  const known = values.filter((v): v is number => v !== undefined);
  return {
    value:
      known.length > 0
        ? known.reduce((sum, v) => sum + v, 0) / known.length
        : 0,
    missing: values.length === 0 || known.length < values.length,
  };
}
