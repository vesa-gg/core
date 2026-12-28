import { assertDateRange, inclusiveEasternRange } from "../utility/time";
import { DB } from "../db/db";
import { Actor, DiscordUserRef } from "../types/discord-ref";
import { Scrim, ScrimSignup, ScrimType } from "../models/Scrims";
import { ExpungedPlayerPrio, PlayerMap, PlayerPrio } from "../models/Prio";
import { Player } from "../models/Player";
import { LeagueRosterTeam } from "../models/league-teams";
import { LeagueService } from "./league";
import { AlertSink } from "../types/notifications";
import { AuthService } from "./auth";

export class PrioService {
  constructor(
    private db: DB,
    private leagueService: LeagueService,
    private alertService: AlertSink,
    private authService: AuthService,
  ) {}

  /**
   * Gives players prio from `startDate` (now, if not given) through the whole
   * of `lastDay` in Eastern time.
   */
  async addPrio(
    actor: Actor,
    prioUsers: DiscordUserRef[],
    prio: {
      lastDay: Date;
      startDate?: Date | null;
      amount: number;
      reason: string;
    },
  ): Promise<{ prioIds: string[]; startDate: Date; endDate: Date }> {
    await this.authService.requirePermission(actor, "scrim_admin");
    const { startDate, endDate } = inclusiveEasternRange(
      prio.lastDay,
      prio.startDate,
    );
    const prioIds = await this.insertPrio(
      prioUsers,
      startDate,
      endDate,
      prio.amount,
      prio.reason,
    );
    return { prioIds, startDate, endDate };
  }

  async setPlayerPrio(
    actor: Actor,
    prioUsers: DiscordUserRef[],
    startDate: Date,
    endDate: Date,
    amount: number,
    reason: string,
  ): Promise<string[]> {
    await this.authService.requirePermission(actor, "scrim_admin");
    assertDateRange(startDate, endDate);
    return this.insertPrio(prioUsers, startDate, endDate, amount, reason);
  }

  async expungePlayerPrio(
    actor: Actor,
    prioIds: string[],
  ): Promise<ExpungedPlayerPrio[]> {
    await this.authService.requirePermission(actor, "scrim_admin");
    return await this.db.expungePrio(prioIds);
  }

  private async insertPrio(
    prioUsers: DiscordUserRef[],
    startDate: Date,
    endDate: Date,
    amount: number,
    reason: string,
  ): Promise<string[]> {
    const playerIds = await this.getPlayerIds(prioUsers);
    return await this.db.setPrio(playerIds, startDate, endDate, amount, reason);
  }

  // changes teams in place and returns the teams, does NOT sort
  async getTeamPrioForScrim(
    scrim: Scrim,
    teams: ScrimSignup[],
    discordIdsWithScrimPass: string[],
  ): Promise<ScrimSignup[]> {
    if (scrim.scrimType === ScrimType.tournament) {
      return teams;
    }
    if (scrim.scrimType === ScrimType.league) {
      try {
        const rosterMap = await this.leagueService.getRosterDiscordIds();
        for (const team of teams) {
          const { tier, reason } = getLeagueTierInfo(team.players, rosterMap);
          team.prio = { amount: tier, reasons: reason };
        }
      } catch (e) {
        await this.alertService.warn(
          `Failed to fetch league roster, defaulting to date-only sort: ${e}`,
        );
      }
      // Positive regular prio is ignored for league scrims, but low prio still applies
      const playersWithPrio = await this.db.getPrio(scrim.dateTime);
      const playerMap = this.generatePlayerMap(playersWithPrio, []);
      for (const team of teams) {
        const lowPrioReasons: string[] = [];
        for (const player of team.players) {
          const prioEntry = playerMap.get(player.discordId);
          if (prioEntry && prioEntry.amount < 0) {
            lowPrioReasons.push(`${player.displayName}: ${prioEntry.reason}`);
          }
        }
        if (lowPrioReasons.length > 0) {
          const leagueReasons = team.prio?.reasons ?? "";
          team.prio = {
            amount: -1,
            reasons:
              lowPrioReasons.join("; ") +
              (leagueReasons ? "; " + leagueReasons : ""),
          };
        }
      }
      return teams;
    }
    const playersWithPrio = await this.db.getPrio(scrim.dateTime);
    const playerMap = this.generatePlayerMap(
      playersWithPrio,
      discordIdsWithScrimPass,
    );
    this.setTeamPrioFromPlayerPrio(teams, playerMap);
    return teams;
  }

  private async getPlayerIds(prioUsers: DiscordUserRef[]): Promise<string[]> {
    const insertedPlayers = await this.db.insertPlayers(
      prioUsers.map((user) => ({
        discordId: user.id,
        displayName: user.displayName,
      })),
    );
    return insertedPlayers.map((player) => player.id);
  }

  private generatePlayerMap(
    playersIdsWithPrio: PlayerPrio[],
    discordIdsWithScrimPass: string[],
  ): PlayerMap {
    const playerMap: Map<string, { amount: number; reason: string }> =
      new Map();
    // use discord id of player here
    for (const player of playersIdsWithPrio) {
      const playerPrio = playerMap.get(player.discordId);
      if (!playerPrio) {
        playerMap.set(player.discordId, {
          amount: player.amount,
          reason: player.reason,
        });
        // if new entry is negative override all prio to be negative
      } else if (player.amount < 0) {
        playerMap.set(player.discordId, {
          amount: player.amount,
          reason: playerPrio.reason + ", " + player.reason,
        });
        // if new entry is positive let previous (potentially negative) prio override new amount
      } else if (player.amount >= 0) {
        playerMap.set(player.discordId, {
          amount: playerPrio.amount,
          reason: playerPrio.reason + ", " + player.reason,
        });
      }
    }

    // we only add scrim pass prio if they do not have low prio
    for (const id of discordIdsWithScrimPass) {
      const playerPrio = playerMap.get(id);
      if (!playerPrio) {
        playerMap.set(id, {
          amount: 1,
          reason: "Scrim pass",
        });
      } else if (playerPrio.amount < 0) {
        playerMap.set(id, {
          amount: -1,
          reason: playerPrio.reason + ", " + "Scrim pass",
        });
      } else if (playerPrio.amount > 0) {
        playerMap.set(id, {
          amount: 1,
          reason: playerPrio.reason + ", " + "Scrim pass",
        });
      }
    }
    return playerMap;
  }

  private setTeamPrioFromPlayerPrio(
    teams: ScrimSignup[],
    playerMap: PlayerMap,
  ) {
    for (const team of teams) {
      let containsHighPrio = false;
      let containsLowPrio = false;
      const reason: string[] = [];
      team.players.forEach((player) => {
        const playerPrioEntry = playerMap.get(player.discordId);
        if (playerPrioEntry) {
          containsHighPrio = containsHighPrio
            ? containsHighPrio
            : playerPrioEntry.amount > 0;
          containsLowPrio = containsLowPrio
            ? containsLowPrio
            : playerPrioEntry.amount < 0;
          reason.push(`${player.displayName}: ${playerPrioEntry.reason}`);
          player.prio = {
            amount: playerPrioEntry.amount,
            reason: playerPrioEntry.reason,
          };
        }
      });
      // Per sly, prio does not stack. Anyone on low prio overrides whole team to be on low prio
      let amount = 0;
      if (containsLowPrio) {
        amount = -1;
      } else if (containsHighPrio) {
        amount = 1;
      }
      team.prio = {
        amount,
        reasons: reason.join("; "),
      };
    }
  }
}

/**
 * The best tier any of the players' league teams allow
 * (docs/specs/players-on-two-teams.md#league-scrim-prio).
 */
function getLeagueTierInfo(
  players: Player[],
  rosterMap: Map<string, LeagueRosterTeam[]>,
): { tier: number; reason: string } {
  // In name order, so the team a reason names doesn't change between runs.
  const teamsOf = players.map((player) =>
    [...(rosterMap.get(player.discordId) ?? [])].sort(byNameThenId),
  );
  const teams = [
    ...new Map(teamsOf.flat().map((team) => [team.id, team])).values(),
  ].sort(byNameThenId);
  const isOn = (playerTeams: LeagueRosterTeam[], team: LeagueRosterTeam) =>
    playerTeams.some(({ id }) => id === team.id);

  let best: { tier: number; reason: string } | null = null;
  for (const team of teams) {
    const onTeam = teamsOf.filter((playerTeams) => isOn(playerTeams, team));
    if (onTeam.length >= 3) {
      return { tier: 5, reason: `3/3 players from ${team.name}` };
    }
    if (onTeam.length === 2) {
      const other = teamsOf.find(
        (playerTeams) => playerTeams.length > 0 && !isOn(playerTeams, team),
      )?.[0];
      const tier = other ? 4 : 3;
      if (!best || tier > best.tier) {
        best = {
          tier,
          reason: other
            ? `2/3 players from ${team.name}, 1 from ${other.name}`
            : `2/3 players from ${team.name}, 1 not in league`,
        };
      }
    }
  }
  if (best) {
    return best;
  }
  if (teamsOf.length === 3 && teamsOf.every((t) => t.length > 0)) {
    return {
      tier: 2,
      reason: `all 3 players from different league teams: ${teamsOf.map(([team]) => team.name).join(", ")}`,
    };
  }
  return { tier: 1, reason: "fewer than 2 players from same league team" };
}

function byNameThenId(a: LeagueRosterTeam, b: LeagueRosterTeam): number {
  return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}
