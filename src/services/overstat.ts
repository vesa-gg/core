import { OverstatTournamentResponse } from "../models/overstatModels";
import { DB } from "../db/db";
import { Actor, DiscordUserRef } from "../types/discord-ref";
import { Player } from "../models/Player";
import { AuthService } from "./auth";
import { LeaguePlayer } from "../models/league-models";

export class OverstatService {
  constructor(
    private db: DB,
    private authService: AuthService,
  ) {}

  private getUrl(tournamentId: string) {
    return `https://overstat.gg/api/stats/${tournamentId}/overall`;
  }

  public getTournamentId(overstatLink: string): string {
    const url = new URL(overstatLink);
    let tournamentId = undefined;
    try {
      const tournamentName = url.pathname.split("/")[3];
      tournamentId = tournamentName.split(".")[0];
    } catch {
      throw Error(
        "URL Malformated, make sure you are using the fully built url and not the shortcode",
      );
    }
    if (!tournamentId) {
      throw Error(
        "URL Malformated no tournament id found, make sure you are using the fully built url and not the shortcode",
      );
    }
    return tournamentId;
  }

  public getLobbyName(overstatLink: string): string {
    const url = new URL(overstatLink);
    const tournamentName = url.pathname.split("/")[3];
    const namePart = tournamentName.split(".").slice(1).join(".");
    return (namePart || tournamentName)
      .replace(/_/g, " ")
      .replace(/ \d{1,2} \d{1,2} \d{4}$/, "");
  }

  validateLinkUrl(overstatLink: string): string {
    const url = new URL(overstatLink);
    if (url.hostname !== "overstat.gg") {
      throw Error("Not an overstat link");
    }
    const pathParts = url.pathname.slice(1).split("/");
    if (pathParts[0] !== "player") {
      throw Error("Not a link to a player overview");
    }
    const re = RegExp("[0-9]+", "g");
    const id = re.exec(pathParts[1]);
    if (id == null) {
      throw Error("No player ID found in link.");
    }
    return id[0];
  }

  // We may want to make sure that the ID returns a valid player
  // https://overstat.gg/api/player/{id} could be used for this
  getPlayerId(overstatLink: string): string {
    return this.validateLinkUrl(overstatLink);
  }

  async getOverallStatsForId(
    tournamentId: string,
  ): Promise<OverstatTournamentResponse> {
    const url = this.getUrl(tournamentId);
    const response = await fetch(url);
    const data = await response.text();
    return JSON.parse(data);
  }

  async getOverallStatsForLink(
    overstatLink: string,
  ): Promise<{ id: string; stats: OverstatTournamentResponse }> {
    const tournamentId = this.getTournamentId(overstatLink);
    const stats = await this.getOverallStatsForId(tournamentId);
    return { id: tournamentId, stats };
  }

  // Sets (and overwrites) a player's overstat. Private: the only ways in are
  // linkOverstat (self or manage_player_links) and resolvePlayerOverstatLinks (first link
  // only), so nothing can overwrite someone else's link unchecked.
  private async addPlayerOverstatLink(
    user: DiscordUserRef,
    overstatLink: string,
  ): Promise<string> {
    const overstatId = this.getPlayerId(overstatLink);

    const player = await this.db.insertPlayerIfNotExists(
      user.id,
      user.displayName,
      overstatId,
    );

    return player.id;
  }

  /**
   * Links an overstat to `player`, or to the actor when no player is given.
   * Members may link only themselves; linking anyone else requires
   * `manage_player_links`. Returns the player the link was set for.
   */
  async linkOverstat(
    actor: Actor,
    overstatLink: string,
    player?: DiscordUserRef | null,
  ): Promise<DiscordUserRef> {
    const target = await this.selfOrAdminTarget(actor, player);
    await this.addPlayerOverstatLink(target, overstatLink);
    return target;
  }

  /**
   * The overstat url of `player`, or of the actor when no player is given.
   * Members may look up only themselves; anyone else requires
   * `manage_player_links`.
   */
  async getOverstatLink(
    actor: Actor,
    player?: DiscordUserRef | null,
  ): Promise<{ player: DiscordUserRef; link: string }> {
    const target = await this.selfOrAdminTarget(actor, player);
    return { player: target, link: await this.getPlayerOverstat(target) };
  }

  private async selfOrAdminTarget(
    actor: Actor,
    player?: DiscordUserRef | null,
  ): Promise<DiscordUserRef> {
    if (!player || player.id === actor.id) {
      return { id: actor.id, displayName: actor.displayName };
    }
    await this.authService.requirePermission(actor, "manage_player_links");
    return player;
  }

  async getPlayerOverstat(user: DiscordUserRef) {
    const player = await this.db.getPlayerFromDiscordId(user.id);
    if (!player?.overstatId) {
      throw Error("Player has no overstat id");
    }
    return getPlayerOverstatUrl(player.overstatId);
  }

  /**
   * Settles the overstat link for each player named on a league signup, sub
   * or roster change, returning copies with `overstatLink` resolved:
   *
   * - No link, an empty one, or "none": the player's stored link, or
   *   undefined when they have none.
   * - A link: it must be a valid overstat player link. If the player already
   *   has one stored it must match; if not, it is saved to the player. Whoever
   *   names the player (usually the team captain) can set the first link;
   *   after that only the player or a manage_player_links holder can change
   *   it, via linkOverstat.
   *
   * A player named more than once (say, as both sub out and sub in) gets one
   * link: every link given for them must match, and a "none" mention gets
   * the link given elsewhere in the request.
   *
   * `requireLinkFor` lists Discord ids that must end up with a link: if one
   * has none stored and none given, it fails, unless the request said "none"
   * for them outright.
   *
   * Every link is checked before any is saved, so one bad link saves nothing.
   * Returned links are the canonical overview url. Lookup failures are thrown,
   * never treated as "no link stored".
   */
  async resolvePlayerOverstatLinks<P extends LeaguePlayer>(
    players: P[],
    options: { requireLinkFor?: string[] } = {},
  ): Promise<P[]> {
    // One entry per Discord id, so a player named twice in one request gets
    // one link: a second, different link can't overwrite the first.
    const links = new Map<
      string,
      {
        name: string;
        overstatId?: string;
        fromRequest: boolean;
        saidNone: boolean;
      }
    >();
    for (const player of players) {
      let link = links.get(player.discordId);
      if (!link) {
        const stored = (await this.db.getPlayerFromDiscordId(player.discordId))
          ?.overstatId;
        link = {
          name: player.name,
          overstatId: stored,
          fromRequest: false,
          saidNone: false,
        };
        links.set(player.discordId, link);
      }
      const input = player.overstatLink?.trim() ?? "";
      if (input.toLowerCase() === "none") {
        link.saidNone = true;
        continue;
      }
      if (input === "") {
        continue;
      }
      let overstatId: string;
      try {
        overstatId = this.validateLinkUrl(input);
      } catch (e) {
        throw Error(
          `Invalid overstat link for ${player.name}: ${(e as Error).message}`,
        );
      }
      if (link.overstatId && link.overstatId !== overstatId) {
        throw Error(
          link.fromRequest
            ? `Different overstat links were provided for ${player.name}`
            : `Overstat provided for ${player.name} does not match the overstat already linked to them`,
        );
      }
      if (!link.overstatId) {
        link.overstatId = overstatId;
        link.fromRequest = true;
      }
    }
    for (const discordId of options.requireLinkFor ?? []) {
      const link = links.get(discordId);
      if (link && !link.overstatId && !link.saidNone) {
        throw Error(
          `${link.name} has no overstat linked. Provide their overstat link, or say they don't have one`,
        );
      }
    }
    for (const [discordId, link] of links) {
      if (link.fromRequest && link.overstatId) {
        await this.addPlayerOverstatLink(
          { id: discordId, displayName: link.name },
          getPlayerOverstatUrl(link.overstatId),
        );
      }
    }
    return players.map((player) => {
      const overstatId = links.get(player.discordId)?.overstatId;
      return {
        ...player,
        overstatLink: overstatId ? getPlayerOverstatUrl(overstatId) : undefined,
      };
    });
  }

  async getPlayerFromOverstatLink(
    actor: Actor,
    overstatLink: string,
  ): Promise<Player | undefined> {
    await this.authService.requirePermission(actor, "manage_player_links");
    const overstatId = this.validateLinkUrl(overstatLink);
    return this.db.getPlayerFromOverstatId(overstatId);
  }
}

export const getPlayerOverstatUrl = (playerId: string) => {
  return `https://overstat.gg/player/${playerId}/overview`;
};
