import { DiscordUserRef, Actor } from "../types/discord-ref";
import { Player, PlayerInsert } from "../models/Player";
import { DB } from "../db/db";
import { ScrimSignupsWithPlayers } from "../db/table.interfaces";
import { Scrim, ScrimSignup } from "../models/Scrims";
import { PrioService } from "./prio";
import { AuthService } from "./auth";
import { ScrimNotifier, AlertSink } from "../types/notifications";
import { BannedPlayerSignup, BanService } from "./ban";
import { ScrimService } from "./scrim-service";
import { StaticValueService } from "./static-values";
import { OVERSTAT_LINK_CHANNEL_URL } from "../utility/utility";
import { inclusiveEasternRange } from "../utility/time";

export interface ScrimBanResult {
  /** When the ban starts. */
  startDate: Date;
  /** When the ban ends: 11:59:59 PM Eastern on the last day picked. */
  endDate: Date;
  /** One ban id per user, in the order the users were given. */
  banIds: string[];
  /** Signups removed because a banned player is on the roster. */
  removed: BannedPlayerSignup[];
  /** Signups that should have been removed but couldn't be. */
  failed: { signup: BannedPlayerSignup; error: string }[];
  /** True when signups couldn't be checked at all; admins must check by hand. */
  signupCheckFailed: boolean;
}

export interface SeededTeam {
  team: ScrimSignup;
  /** Which lobby the team is seeded into, counted from 1. */
  lobby: number;
  /** True when the team has no players or any player has no known rating. */
  missingRating: boolean;
  /** The average rating of the players whose rating is known, or 0 if none is. */
  teamRating: number;
  /** Each player's rating, in roster order; undefined when unknown. */
  playerRatings: (number | undefined)[];
}

export interface LobbySeeding {
  /** Teams per lobby. */
  lobbySize: number;
  /** The main list seeded into lobbies, or null with fewer than two full lobbies. */
  seeded: SeededTeam[] | null;
  /** Teams playing, in prio-then-signup order. */
  mainList: ScrimSignup[];
  waitList: ScrimSignup[];
}

export interface MmrSeededTeam {
  team: ScrimSignup;
  /** Which lobby the team is seeded into, counted from 1. */
  lobby: number;
  /** True when the team has no players or any player has no known MMR. */
  missingMmr: boolean;
  /** The average MMR of the players whose MMR is known, or 0 if none is. */
  teamMmr: number;
  /** Each player's MMR, in roster order; undefined when unknown. */
  playerMmrs: (number | undefined)[];
}

export class SignupService {
  constructor(
    private db: DB,
    private prioService: PrioService,
    private authService: AuthService,
    private scrimNotifier: ScrimNotifier,
    private banService: BanService,
    private scrimService: ScrimService,
    private alertService: AlertSink,
    private staticValueService: StaticValueService,
    private lobbySize: number,
  ) {}

  async addTeam(
    discordChannelID: string,
    teamName: string,
    actor: Actor,
    players: DiscordUserRef[],
  ): Promise<ScrimSignup> {
    const scrim = await this.scrimService.getScrim(discordChannelID);
    if (!scrim) {
      throw Error("No scrim found for that channel");
    }
    if (players.length !== 3) {
      throw Error("Exactly three players must be provided");
    } else if (
      players[0].id === players[1].id ||
      players[0].id === players[2].id ||
      players[1].id === players[2].id
    ) {
      throw Error("Duplicate player");
    }

    const scrimSignups = await this.getRawSignups(scrim);
    // yes this is a three deep for loop, this is a cry for help, please optimize this
    for (const team of scrimSignups) {
      if (team.teamName === teamName) {
        throw Error("Duplicate team name");
      }
      for (const id of team.players.map((player) => player.discordId)) {
        for (const player of players) {
          if (player.id === id) {
            throw Error(
              `Player already signed up on different team: ${player.displayName} <@${id}> on team ${team.teamName}`,
            );
          }
        }
      }
    }
    const playersToInsert = [actor, ...players];
    const convertedPlayers: PlayerInsert[] = playersToInsert.map(
      (discordUser) => ({
        discordId: discordUser.id,
        displayName: discordUser.displayName,
      }),
    );
    const insertedPlayers = await this.db.insertPlayers(convertedPlayers);
    await this.checkForBans(scrim, insertedPlayers.slice(1));
    await this.checkForMissingOverstat(insertedPlayers.slice(1), actor.roleIds);
    const signupDate = new Date();
    const signupId = await this.db.addScrimSignup(
      teamName,
      scrim.id,
      insertedPlayers[0].id,
      insertedPlayers[1].id,
      insertedPlayers[2].id,
      insertedPlayers[3].id,
      signupDate,
    );
    const scrimSignup: ScrimSignup = {
      teamName: teamName,
      players: insertedPlayers.slice(1),
      signupPlayer: insertedPlayers[0],
      signupId,
      date: signupDate,
    };
    scrimSignups.push(scrimSignup);
    this.updateScrimSignupCount(scrim);
    return scrimSignup;
  }

  /**
   * Scrim bans players and removes the signups they're already on. Use this,
   * not BanService.addBans, whenever a ban is issued: bans are only checked at
   * signup and sub time, so without this a team that signed up before the ban
   * keeps the banned player.
   *
   * Requires `scrim_admin`; throws UnauthorizedError otherwise.
   *
   * Throws if the bans can't be added. Once they are, a failure to clear
   * signups is reported (alert plus `signupCheckFailed`) instead of thrown,
   * so the caller can still confirm the ban.
   *
   * The ban runs from `startDate` (now, if not given) through the whole of
   * `lastDay` in Eastern time.
   */
  async banPlayers(
    actor: Actor,
    users: DiscordUserRef[],
    ban: { lastDay: Date; startDate?: Date | null; reason: string },
  ): Promise<ScrimBanResult> {
    await this.authService.requirePermission(actor, "scrim_admin");
    const { startDate, endDate } = inclusiveEasternRange(
      ban.lastDay,
      ban.startDate,
    );
    const reason = ban.reason;
    const banIds = await this.banService.addBans(
      actor,
      users,
      startDate,
      endDate,
      reason,
    );
    try {
      const { removed, failed } = await this.removeSignupsWithBannedPlayers(
        actor,
        users,
        startDate,
        endDate,
      );
      return {
        startDate,
        endDate,
        banIds,
        removed,
        failed,
        signupCheckFailed: false,
      };
    } catch (e) {
      await this.alertService.warn(
        `Unable to check signups for newly scrim banned players: ${e}`,
      );
      return {
        startDate,
        endDate,
        banIds,
        removed: [],
        failed: [],
        signupCheckFailed: true,
      };
    }
  }

  /**
   * Bans are checked at signup and sub time, so a team that signed up before
   * a ban was issued keeps the banned player. Called when a ban is added, this
   * removes every signup for an active scrim inside the ban window that has a
   * banned player on its roster. One failed removal doesn't stop the rest.
   */
  async removeSignupsWithBannedPlayers(
    actor: Actor,
    bannedUsers: DiscordUserRef[],
    startDate: Date,
    endDate: Date,
  ): Promise<{
    removed: BannedPlayerSignup[];
    failed: { signup: BannedPlayerSignup; error: string }[];
  }> {
    await this.authService.requirePermission(actor, "scrim_admin");
    const affected = await this.banService.findSignupsWithBannedPlayers(
      actor,
      bannedUsers,
      startDate,
      endDate,
    );
    const removed: BannedPlayerSignup[] = [];
    const failed: { signup: BannedPlayerSignup; error: string }[] = [];
    for (const signup of affected) {
      try {
        await this.db.removeScrimSignup(signup.teamName, signup.scrimId);
        removed.push(signup);
      } catch (e) {
        failed.push({ signup, error: String(e) });
      }
    }
    const channels = new Set(removed.map((signup) => signup.discordChannel));
    // The removals already happened: a failed count update must not hide them.
    for (const channel of channels) {
      try {
        const scrim = await this.scrimService.getScrim(channel);
        if (scrim) {
          await this.updateScrimSignupCount(scrim);
        }
      } catch (e) {
        await this.alertService.warn(
          `Unable to update scrim signup count for channel ${channel} after removing banned players' signups: ${e}`,
        );
      }
    }
    return { removed, failed };
  }

  private async checkForMissingOverstat(players: Player[], roleIds: string[]) {
    if (!(await this.staticValueService.requireOverstatForSignup())) {
      return;
    }
    if (await this.authService.can({ roleIds }, "scrim_admin")) {
      return;
    }
    for (const player of players) {
      if (!player.overstatId) {
        throw Error(
          `No overstat linked for ${player.displayName}. Use /link-overstat in ${OVERSTAT_LINK_CHANNEL_URL}. Don't have an overstat? Create a https://discord.com/channels/1043350338574495764/1335824833757450263 and let an admin know your signup information so they can complete it for you`,
        );
      }
    }
  }

  private async checkForBans(scrim: Scrim, players: Player[]) {
    const ban = await this.banService.teamHasBan(scrim, players);
    if (ban.hasBan) {
      throw Error(`One or more players are scrim banned. ${ban.reason}`);
    }
  }

  async getSignups(
    discordChannelID: string,
    discordIdsWithScrimPass?: string[],
  ): Promise<{ mainList: ScrimSignup[]; waitList: ScrimSignup[] }> {
    const scrim = await this.scrimService.getScrim(discordChannelID);
    if (!scrim) {
      throw Error("No scrim found for that channel");
    }
    const teams = await this.getRawSignups(scrim);
    await this.prioService.getTeamPrioForScrim(
      scrim,
      teams,
      discordIdsWithScrimPass ?? [],
    );
    return this.sortTeams(teams);
  }

  private sortTeams(teams: ScrimSignup[]): {
    mainList: ScrimSignup[];
    waitList: ScrimSignup[];
  } {
    const lobbySize = this.lobbySize;
    const waitlistCutoff =
      lobbySize * Math.floor(teams.length / lobbySize) || lobbySize;
    const sortedTeams = [...teams].sort((teamA, teamB) => {
      const prioResult = (teamB.prio?.amount ?? 0) - (teamA.prio?.amount ?? 0);
      if (prioResult !== 0) {
        return prioResult;
      }
      return teamA.date.valueOf() - teamB.date.valueOf();
    });
    return {
      mainList: sortedTeams.splice(0, waitlistCutoff),
      waitList: sortedTeams,
    };
  }

  /**
   * Seeds main-list teams into lobbies by team rating, strongest first. A
   * team's rating is the average of its players' known ratings. Teams with a
   * missing rating go first so admins place them by hand. Returns null when
   * there are fewer than two full lobbies, since there's nothing to split.
   *
   * Works with any per-player rating keyed by Overstat id: ELO from
   * EloService.getEloMap or MMR from MmrService.getMmrMap.
   */
  seedLobbies(
    teams: ScrimSignup[],
    ratings: Map<string, number>,
  ): SeededTeam[] | null {
    if (teams.length < this.lobbySize * 2) {
      return null;
    }
    return teams
      .map((team) => {
        const playerRatings = team.players.map((player) =>
          player.overstatId ? ratings.get(player.overstatId) : undefined,
        );
        const known = playerRatings.filter(
          (rating): rating is number => rating !== undefined,
        );
        return {
          team,
          missingRating:
            team.players.length === 0 || known.length < playerRatings.length,
          teamRating:
            known.length > 0
              ? known.reduce((sum, rating) => sum + rating, 0) / known.length
              : 0,
          playerRatings,
        };
      })
      .sort((a, b) => {
        if (a.missingRating !== b.missingRating) {
          return a.missingRating ? -1 : 1;
        }
        return b.teamRating - a.teamRating;
      })
      .map((seeded, index) => ({
        ...seeded,
        lobby: Math.floor(index / this.lobbySize) + 1,
      }));
  }

  /**
   * seedLobbies with MMR field names, for the bot's MMR seeding CSV.
   *
   * @param mmrMap player MMR by Overstat id, from MmrService.getMmrMap
   */
  seedLobbiesByMmr(
    teams: ScrimSignup[],
    mmrMap: Map<string, number>,
  ): MmrSeededTeam[] | null {
    return (
      this.seedLobbies(teams, mmrMap)?.map((seeded) => ({
        team: seeded.team,
        lobby: seeded.lobby,
        missingMmr: seeded.missingRating,
        teamMmr: seeded.teamRating,
        playerMmrs: seeded.playerRatings,
      })) ?? null
    );
  }

  /**
   * A scrim's signups with the main list seeded into lobbies by rating, for
   * the scrim admin screen. Prio still decides who makes the main list; the
   * rating only decides which lobby each main-list team plays in.
   *
   * Requires `scrim_admin`; throws UnauthorizedError otherwise.
   *
   * @param ratings player rating by Overstat id, usually EloService.getEloMap
   * @param discordIdsWithScrimPass as for getSignups
   */
  async getLobbySeeding(
    actor: Actor,
    discordChannelID: string,
    ratings: Map<string, number>,
    discordIdsWithScrimPass?: string[],
  ): Promise<LobbySeeding> {
    await this.authService.requirePermission(actor, "scrim_admin");
    const { mainList, waitList } = await this.getSignups(
      discordChannelID,
      discordIdsWithScrimPass,
    );
    return {
      lobbySize: this.lobbySize,
      seeded: this.seedLobbies(mainList, ratings),
      mainList,
      waitList,
    };
  }

  static convertDbToScrimSignup(
    dbTeamData: ScrimSignupsWithPlayers,
  ): ScrimSignup {
    const convertedTeamData = this.convertToPlayers(dbTeamData);
    return {
      signupId: "for now we dont get the id",
      teamName: dbTeamData.team_name,
      players: convertedTeamData.players,
      signupPlayer: convertedTeamData.signupPlayer,
      date: new Date(dbTeamData.date_time),
    };
  }

  static convertToPlayers(dbTeamData: ScrimSignupsWithPlayers): {
    signupPlayer: Player;
    players: Player[];
  } {
    return {
      signupPlayer: {
        id: dbTeamData.signup_player_id,
        displayName: dbTeamData.signup_player_display_name,
        discordId: dbTeamData.signup_player_discord_id,
        overstatId: undefined,
        elo: undefined,
      },
      players: [
        {
          id: dbTeamData.player_one_id,
          displayName: dbTeamData.player_one_display_name,
          discordId: dbTeamData.player_one_discord_id,
          overstatId: dbTeamData.player_one_overstat_id,
          elo: dbTeamData.player_one_elo,
        },
        {
          id: dbTeamData.player_two_id,
          displayName: dbTeamData.player_two_display_name,
          discordId: dbTeamData.player_two_discord_id,
          overstatId: dbTeamData.player_two_overstat_id,
          elo: dbTeamData.player_two_elo,
        },
        {
          id: dbTeamData.player_three_id,
          displayName: dbTeamData.player_three_display_name,
          discordId: dbTeamData.player_three_discord_id,
          overstatId: dbTeamData.player_three_overstat_id,
          elo: dbTeamData.player_three_elo,
        },
      ],
    };
  }

  async getRawSignups(scrim: Scrim): Promise<ScrimSignup[]> {
    const scrimData = await this.db.getScrimSignupsWithPlayers(scrim.id);
    const teams: ScrimSignup[] = [];
    for (const signupData of scrimData) {
      const teamData: ScrimSignup =
        SignupService.convertDbToScrimSignup(signupData);
      teams.push(teamData);
    }
    return teams;
  }

  private async updateScrimSignupCount(scrim: Scrim) {
    const signups = await this.getRawSignups(scrim);
    const count = signups.length;
    try {
      await this.scrimNotifier.updateSignupPostDescription(scrim, count);
    } catch (e) {
      await this.alertService.warn(
        `Unable to update scrim signup count for scrim ${scrim.id} channel ${scrim.discordChannel}: ${e}`,
      );
    }
  }
}
