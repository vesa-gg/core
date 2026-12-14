import { DB } from "../db/db";
import { OverstatService } from "./overstat";
import { HuggingFaceService } from "./hugging-face";
import { ScrimType, Scrim } from "../models/Scrims";
import { AlertSink } from "../types/notifications";
import { Actor } from "../types/discord-ref";
import { AuthService } from "./auth";
import { describeError } from "../utility/errors";
import { OverstatTournamentResponse } from "../models/overstatModels";

interface PendingUpload {
  overstatId: string;
  dateTime: Date;
  stats: OverstatTournamentResponse;
}

// Total time all of one /compute-scrim's Hugging Face uploads may take.
export const DEFAULT_UPLOAD_TIME_LIMIT_MS = 4 * 60_000;

export class ScrimService {
  constructor(
    private db: DB,
    private overstatService: OverstatService,
    private huggingFaceService: HuggingFaceService,
    private alertService: AlertSink,
    private authService: AuthService,
    private uploadTimeLimitMs: number = DEFAULT_UPLOAD_TIME_LIMIT_MS,
  ) {}

  async createScrim(
    actor: Actor,
    discordChannelID: string,
    dateTime: Date,
    scrimType?: ScrimType,
  ): Promise<string> {
    await this.authService.requirePermission(actor, "scrim_admin");
    const scrimId = await this.db.createNewScrim(
      dateTime,
      discordChannelID,
      null,
      null,
      scrimType,
    );
    return scrimId;
  }

  async getScrim(discordChannel: string): Promise<Scrim | null> {
    const activeScrims = await this.db.getActiveScrims();
    const dbScrim = activeScrims.find(
      (scrim) => scrim.discordChannel === discordChannel,
    );
    if (dbScrim && dbScrim.id && dbScrim.discordChannel) {
      const mappedScrim: Scrim = {
        active: true,
        dateTime: new Date(dbScrim.dateTimeField),
        discordChannel: dbScrim.discordChannel,
        id: dbScrim.id,
        scrimType: dbScrim.scrimType,
      };
      return mappedScrim;
    } else {
      return null;
    }
  }

  async computeScrim(
    actor: Actor,
    discordChannelID: string,
    overstatLinks: string[],
  ) {
    await this.authService.requirePermission(actor, "scrim_staff");
    const scrims = await this.db.getScrimsByDiscordChannel(discordChannelID);
    if (!scrims.length) {
      throw Error("No scrim found for that channel");
    }
    const overstatIds = overstatLinks.map((link) =>
      this.overstatService.getTournamentId(link),
    );
    const scrimsWithoutOverstatId = scrims.filter((scrim) => !scrim.overstatId);
    const scrimsToRecompute = scrims.filter((scrim) =>
      overstatIds.includes(scrim.overstatId ?? ""),
    );

    const unlinkedOverstatIds = overstatIds.filter(
      (id) => !scrims.some((scrim) => scrim.overstatId === id),
    );

    const recomputed = await this.computeAlreadyCreatedScrims(
      [...scrimsWithoutOverstatId, ...scrimsToRecompute],
      unlinkedOverstatIds,
    );

    const newOverstatIds = unlinkedOverstatIds.slice(
      scrimsWithoutOverstatId.length,
    );
    const created = await this.computeNewScrims(newOverstatIds, {
      scrimDateTime: scrims[0].dateTime,
      discordChannelID,
      scrimType: scrims[0].scrimType,
    });

    // Every lobby is saved before any upload starts, so a slow Hub can't
    // hold up saving the rest.
    await this.uploadToHuggingFace([...recomputed, ...created]);

    return { links: overstatLinks, dateTime: scrims[0].dateTime };
  }

  private async computeAlreadyCreatedScrims(
    scrims: Scrim[],
    unlinkedOverstatIds: string[],
  ): Promise<PendingUpload[]> {
    const uploads: PendingUpload[] = [];
    let nextIdIndex = 0;
    for (const scrim of scrims) {
      let overstatId = scrim.overstatId;
      if (!overstatId) {
        overstatId = unlinkedOverstatIds[nextIdIndex];
        nextIdIndex++;
      }
      if (!overstatId) {
        throw new Error(
          "Mismatch in scrims to overstat ids, code error, this shouldn't be possible",
        );
      }
      const stats = await this.overstatService.getOverallStatsForId(overstatId);
      await this.db.updateScrim(scrim.id, {
        overstatId: overstatId,
        overstatJson: stats,
      });
      uploads.push({ overstatId, dateTime: scrim.dateTime, stats });
    }
    return uploads;
  }

  private async computeNewScrims(
    newOverstatIds: string[],
    scrimInfo: {
      discordChannelID: string;
      scrimDateTime: Date;
      scrimType: ScrimType;
    },
  ): Promise<PendingUpload[]> {
    const uploads: PendingUpload[] = [];
    for (const overstatId of newOverstatIds) {
      const stats = await this.overstatService.getOverallStatsForId(overstatId);
      await this.db.createNewScrim(
        scrimInfo.scrimDateTime,
        scrimInfo.discordChannelID,
        overstatId,
        stats,
        scrimInfo.scrimType,
      );
      uploads.push({
        overstatId,
        dateTime: scrimInfo.scrimDateTime,
        stats,
      });
    }
    return uploads;
  }

  // Uploads each lobby's stats as a backup. A failure only raises an alert,
  // since the stats are already saved. All uploads share one time limit,
  // well under the 15 minutes a Discord interaction token lasts, so a
  // stalled Hub can't stop /compute-scrim from answering.
  private async uploadToHuggingFace(uploads: PendingUpload[]) {
    if (uploads.length === 0) {
      return;
    }
    const deadline = AbortSignal.timeout(this.uploadTimeLimitMs);
    const errors: string[] = [];
    for (const { overstatId, dateTime, stats } of uploads) {
      if (deadline.aborted) {
        errors.push(`${overstatId}: skipped, upload time limit reached`);
        continue;
      }
      try {
        await this.huggingFaceService.uploadOverstatJson(
          overstatId,
          dateTime,
          stats,
          deadline,
        );
      } catch (e) {
        errors.push(`${overstatId}: ${describeError(e)}`);
      }
    }
    if (errors.length === 1) {
      await this.alertService.error(
        `Failed to upload overstat JSON for ${errors[0]}`,
      );
    } else if (errors.length > 1) {
      await this.alertService.error(
        `Failed to upload overstat JSON for ${errors.length} lobbies:\n${errors.join("\n")}`,
      );
    }
  }

  async closeScrim(actor: Actor, discordChannelID: string) {
    await this.authService.requirePermission(actor, "scrim_staff");
    const scrimId = (await this.getScrim(discordChannelID))?.id;
    if (!scrimId) {
      throw Error("No scrim found for that channel");
    }
    await this.db.closeScrim(discordChannelID);
  }
}
