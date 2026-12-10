import { DB } from "../db/db";
import { Actor, DiscordUserRef } from "../types/discord-ref";
import { Scrim } from "../models/Scrims";
import { Player } from "../models/Player";
import { AuthService } from "./auth";
import { assertDateRange } from "../utility/time";

export interface BannedPlayerSignup {
  scrimId: string;
  discordChannel: string;
  scrimDate: Date;
  teamName: string;
  bannedPlayers: DiscordUserRef[];
}

export class BanService {
  constructor(
    private db: DB,
    private authService: AuthService,
  ) {}

  async addBans(
    actor: Actor,
    usersToBan: DiscordUserRef[],
    startDate: Date,
    endDate: Date,
    reason: string,
  ): Promise<string[]> {
    await this.authService.requirePermission(actor, "scrim_admin");
    assertDateRange(startDate, endDate);
    const playerIds = await this.getPlayerIds(usersToBan);
    return await this.db.addBans(playerIds, startDate, endDate, reason);
  }

  async expungeBans(
    actor: Actor,
    banIds: string[],
  ): Promise<
    { playerDiscordId: string; playerDisplayName: string; endDate: Date }[]
  > {
    await this.authService.requirePermission(actor, "scrim_admin");
    return await this.db.expungeBans(banIds);
  }

  async teamHasBan(
    scrim: Scrim,
    players: Player[],
  ): Promise<{ hasBan: boolean; reason: string }> {
    const playersBanned = await this.db.getBans(scrim.dateTime, players);
    if (playersBanned.length > 0) {
      return {
        hasBan: true,
        reason: playersBanned
          .map((playerBan) => `${playerBan.name}: ${playerBan.reason}`)
          .join(", "),
      };
    }
    return { hasBan: false, reason: "" };
  }

  /**
   * Bans are checked when a team signs up or subs, so a team that signed up
   * before a ban was issued keeps the banned player. This finds those teams:
   * signups for active scrims inside the ban window that include a banned
   * player, so admins can deal with them.
   */
  async findSignupsWithBannedPlayers(
    actor: Actor,
    bannedUsers: DiscordUserRef[],
    startDate: Date,
    endDate: Date,
  ): Promise<BannedPlayerSignup[]> {
    await this.authService.requirePermission(actor, "scrim_admin");
    const bannedById = new Map(bannedUsers.map((user) => [user.id, user]));
    const scrims = (await this.db.getActiveScrims()).filter((scrim) => {
      const scrimDate = new Date(scrim.dateTimeField);
      return scrimDate >= startDate && scrimDate <= endDate;
    });
    const affected: BannedPlayerSignup[] = [];
    for (const scrim of scrims) {
      const signups = await this.db.getScrimSignupsWithPlayers(scrim.id);
      for (const signup of signups) {
        const bannedPlayers = [
          signup.player_one_discord_id,
          signup.player_two_discord_id,
          signup.player_three_discord_id,
        ]
          .map((discordId) => bannedById.get(discordId))
          .filter((user): user is DiscordUserRef => !!user);
        if (bannedPlayers.length > 0) {
          affected.push({
            scrimId: scrim.id,
            discordChannel: scrim.discordChannel,
            scrimDate: new Date(scrim.dateTimeField),
            teamName: signup.team_name,
            bannedPlayers,
          });
        }
      }
    }
    return affected;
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
}
