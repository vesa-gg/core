import { DB, LeagueSeasonRecord } from "../db/db";
import { findRequestSeason } from "./request-season";
import {
  Platform,
  PlayerRank,
  SheetsPlayer,
  VesaDivision,
} from "../models/league-models";
import {
  LeagueSignupEditRequestRow,
  LeagueTeamPlayerInsert,
} from "../db/table.interfaces";
import {
  SignupHistoryEntry,
  SignupSnapshot,
} from "../models/league-signup-history";
import { DiscordUserRef } from "../types/discord-ref";
import { getPlayerOverstatUrl, OverstatService } from "../services/overstat";
import { LeagueApplicationRepository } from "./league-application.repository";
import {
  asJson,
  signupHistoryInsert,
  toSignupHistoryEntry,
} from "./signup-history";
import { LeagueRosterTeam } from "../models/league-teams";

const FORM_CHANGED =
  "The application questions changed while you were filling them in. Reload the page and check your answers.";
import {
  LeagueDataRepository,
  RosterChangeData,
  SignupData,
  SignupEditData,
  SignupEditProposal,
  SignupEditRequest,
  SignupEditRequestStatus,
  SignupEditRequestStore,
  SignupEditResult,
  SignupResult,
  StoredTeamSignup,
  SubRequestData,
  WriteResult,
} from "./league-data.repository";

export class LeagueDbRepository
  implements LeagueDataRepository, SignupEditRequestStore
{
  constructor(
    private db: DB,
    private overstatService: OverstatService,
  ) {}

  async writeSignup(data: SignupData): Promise<SignupResult | null> {
    const activeSeason = await this.db.getActiveLeagueSeason();
    if (!activeSeason) {
      throw new Error("No season found with active signups.");
    }
    const { application } = data;
    if (activeSeason.applicationFormId) {
      if (!application) {
        throw new Error("This season's signup needs a league application.");
      }
      if (application.form.id !== activeSeason.applicationFormId) {
        throw new Error(
          "The application was answered on a different form than this season's.",
        );
      }
    }
    const playerDiscordIds = [data.player1, data.player2, data.player3].map(
      (player) => player.discordId,
    );
    if (
      application &&
      !playerDiscordIds.includes(data.submittedByDiscordId ?? "")
    ) {
      throw new Error(
        "The application must be submitted by one of the team's three players.",
      );
    }

    const [dbPlayer1, dbPlayer2, dbPlayer3] = await this.db.insertPlayers([
      {
        discordId: data.player1.discordId,
        displayName: data.player1.name,
        overstatId: this.extractOverstatId(data.player1.overstatLink),
        elo: data.player1.elo,
      },
      {
        discordId: data.player2.discordId,
        displayName: data.player2.name,
        overstatId: this.extractOverstatId(data.player2.overstatLink),
        elo: data.player2.elo,
      },
      {
        discordId: data.player3.discordId,
        displayName: data.player3.name,
        overstatId: this.extractOverstatId(data.player3.overstatLink),
        elo: data.player3.elo,
      },
    ]);
    if (!dbPlayer1 || !dbPlayer2 || !dbPlayer3) {
      throw new Error(
        "Failed to resolve all three players — each player must have a unique Discord ID.",
      );
    }

    const submitter = application
      ? [dbPlayer1, dbPlayer2, dbPlayer3][
          playerDiscordIds.indexOf(data.submittedByDiscordId!)
        ]
      : null;
    const { teamId, signupNumber } = await this.db
      .insertLeagueSignup(
        activeSeason.id,
        {
          teamName: data.teamName,
          daysUnableToPlay: data.teamNoDays,
          compKnowledge: data.teamCompKnowledge,
          additionalComments: data.additionalComments || null,
        },
        [
          {
            playerId: dbPlayer1.id,
            slot: 1,
            apexRank: PlayerRank[data.player1.rank],
            platform: Platform[data.player1.platform],
            prevSeasonDivision:
              VesaDivision[data.player1.previous_season_vesa_division],
            prevSeasonTeamName:
              data.player1.previous_season_team_name?.trim() || null,
            elo: data.player1.elo ?? null,
          },
          {
            playerId: dbPlayer2.id,
            slot: 2,
            apexRank: PlayerRank[data.player2.rank],
            platform: Platform[data.player2.platform],
            prevSeasonDivision:
              VesaDivision[data.player2.previous_season_vesa_division],
            prevSeasonTeamName:
              data.player2.previous_season_team_name?.trim() || null,
            elo: data.player2.elo ?? null,
          },
          {
            playerId: dbPlayer3.id,
            slot: 3,
            apexRank: PlayerRank[data.player3.rank],
            platform: Platform[data.player3.platform],
            prevSeasonDivision:
              VesaDivision[data.player3.previous_season_vesa_division],
            prevSeasonTeamName:
              data.player3.previous_season_team_name?.trim() || null,
            elo: data.player3.elo ?? null,
          },
        ],
        application && submitter
          ? {
              formId: application.form.id,
              formUpdatedAt: application.form.updatedAt,
              answers: application.answers,
              submittedByPlayerId: submitter.id,
            }
          : undefined,
      )
      .catch((error: unknown) => {
        // The form version key: the form was edited after the answers were
        // checked, so nothing was saved.
        if (
          String(error).includes("league_team_applications_form_version_fkey")
        ) {
          throw new Error(FORM_CHANGED);
        }
        throw error;
      });

    return {
      rowNumber: signupNumber,
      teamId,
      seasonInfo: {
        signupPrioEndDate: activeSeason.signupPrioEndDate,
        startDate: activeSeason.startDate,
      },
    };
  }

  async getTeamSignup(teamId: string): Promise<StoredTeamSignup | null> {
    const row = await this.db.getLeagueTeamSignup(teamId);
    if (!row) {
      return null;
    }
    if (row.players.length !== 3) {
      throw new Error(`Team ${teamId} doesn't have three players.`);
    }
    let application: StoredTeamSignup["application"] = null;
    if (row.application) {
      const form = await new LeagueApplicationRepository(this.db).getForm(
        row.application.formId,
      );
      if (!form) {
        throw new Error("The team's application form wasn't found.");
      }
      application = {
        form,
        answers: row.application.answers,
        updatedAt: row.application.updatedAt,
        reviewStatus: row.application.reviewStatus,
      };
    }
    const players = row.players.map((p): SheetsPlayer => ({
      name: p.displayName ?? "",
      discordId: p.discordId,
      ...(p.overstatId && {
        overstatLink: getPlayerOverstatUrl(p.overstatId),
      }),
      elo: p.elo ?? undefined,
      rank: enumFromName(PlayerRank, p.apexRank, "rank"),
      previous_season_vesa_division: enumFromName(
        VesaDivision,
        p.prevSeasonDivision,
        "division",
      ),
      ...(p.prevSeasonTeamName && {
        previous_season_team_name: p.prevSeasonTeamName,
      }),
      platform: enumFromName(Platform, p.platform, "platform"),
    })) as [SheetsPlayer, SheetsPlayer, SheetsPlayer];
    return {
      teamId: row.teamId,
      seasonId: row.seasonId,
      teamName: row.teamName,
      teamNoDays: row.daysUnableToPlay,
      teamCompKnowledge: row.compKnowledge,
      additionalComments: row.additionalComments ?? "",
      status: row.status,
      signupEndDate: row.signupEndDate,
      signupPrioEndDate: row.signupPrioEndDate,
      startDate: row.startDate,
      players,
      application,
    };
  }

  /**
   * Saves an edited signup (see DB.updateLeagueSignup). LeagueService
   * decides whether the edit is allowed now; an admin can approve a
   * requested change after signups close.
   */
  async updateSignup(data: SignupEditData): Promise<SignupEditResult> {
    const players = [data.player1, data.player2, data.player3];
    const dbPlayers = await this.db.insertPlayers(
      players.map((player) => ({
        discordId: player.discordId,
        displayName: player.name,
        overstatId: this.extractOverstatId(player.overstatLink),
        elo: player.elo,
      })),
    );
    if (dbPlayers.length !== 3 || dbPlayers.some((player) => !player)) {
      throw new Error(
        "Failed to resolve all three players — each player must have a unique Discord ID.",
      );
    }
    const history = await signupHistoryInsert(this.db, data.history);
    const updatedAt = await this.db.updateLeagueSignup(
      data.previous.teamId,
      data.previous.seasonId,
      {
        teamName: data.teamName,
        daysUnableToPlay: data.teamNoDays,
        compKnowledge: data.teamCompKnowledge,
        additionalComments: data.additionalComments || null,
      },
      players.map((player, i) => teamPlayerRow(player, dbPlayers[i].id, i + 1)),
      data.loadedUpdatedAt,
      data.answers,
      {
        resetReview: data.resetReview,
        history,
        approveRequest: data.approveRequest && {
          id: data.approveRequest.requestId,
          decidedByPlayerId: history.approvedByPlayerId,
          note: data.approveRequest.note,
        },
      },
    );
    return { updatedAt };
  }

  async refusePlayersOnOtherTeams(
    seasonId: string,
    discordIds: string[],
    exceptTeamId: string,
  ): Promise<void> {
    await this.db.refuseDiscordIdsOnOtherTeams(
      seasonId,
      discordIds,
      exceptTeamId,
    );
  }

  async createSignupEditRequest(request: {
    teamId: string;
    requestedBy: DiscordUserRef;
    previous: SignupSnapshot;
    proposed: SignupEditProposal;
    baseUpdatedAt: string;
  }): Promise<string> {
    const requester = await this.db.insertPlayerIfNotExists(
      request.requestedBy.id,
      request.requestedBy.displayName,
    );
    return this.db.insertLeagueSignupEditRequest({
      teamId: request.teamId,
      requestedByPlayerId: requester.id,
      previous: asJson(request.previous),
      proposed: asJson(storedProposal(request.proposed)),
      baseUpdatedAt: request.baseUpdatedAt,
    });
  }

  async getSignupEditRequest(id: string): Promise<SignupEditRequest | null> {
    const [row] = await this.db.getLeagueSignupEditRequests({ id });
    return row ? toSignupEditRequest(row) : null;
  }

  async listTeamSignupEditRequests(
    teamId: string,
  ): Promise<SignupEditRequest[]> {
    const rows = await this.db.getLeagueSignupEditRequests({ teamId });
    return rows.map(toSignupEditRequest);
  }

  async getPendingSignupEditRequest(
    teamId: string,
  ): Promise<SignupEditRequest | null> {
    const [row] = await this.db.getLeagueSignupEditRequests({
      teamId,
      status: "pending",
    });
    return row ? toSignupEditRequest(row) : null;
  }

  async listSignupEditRequests(
    seasonId: string,
    status?: SignupEditRequestStatus,
  ): Promise<SignupEditRequest[]> {
    const rows = await this.db.getLeagueSignupEditRequests({
      seasonId,
      ...(status && { status }),
    });
    return rows.map(toSignupEditRequest);
  }

  async listSignupHistory(
    teamId: string,
    after?: string,
  ): Promise<SignupHistoryEntry[]> {
    const rows = await this.db.getLeagueTeamSignupHistory([teamId], after);
    return rows.map(toSignupHistoryEntry);
  }

  async setSignupEditRequestStatus(
    id: string,
    from: SignupEditRequestStatus,
    to: SignupEditRequestStatus,
    decision: { decidedBy: DiscordUserRef | null; note: string | null },
  ): Promise<boolean> {
    const decider = decision.decidedBy
      ? await this.db.insertPlayerIfNotExists(
          decision.decidedBy.id,
          decision.decidedBy.displayName,
        )
      : null;
    return this.db.setLeagueSignupEditRequestStatus(id, from, to, {
      decidedByPlayerId: decider?.id ?? null,
      note: decision.note,
    });
  }

  async findRequestSeason(teamName: string): Promise<LeagueSeasonRecord> {
    return findRequestSeason(this.db, teamName);
  }

  async writeSubRequest(data: SubRequestData): Promise<WriteResult> {
    const [playerOutDb, playerInDb, requestedByDb] =
      await this.db.insertPlayers([
        {
          discordId: data.playerOut.discordId,
          displayName: data.playerOut.name,
          overstatId: this.extractOverstatId(data.playerOut.overstatLink),
        },
        {
          discordId: data.playerIn.discordId,
          displayName: data.playerIn.name,
          overstatId: this.extractOverstatId(data.playerIn.overstatLink),
        },
        {
          discordId: data.commandUser.id,
          displayName: data.commandUser.displayName,
        },
      ]);
    if (!playerOutDb || !playerInDb || !requestedByDb) {
      throw new Error(
        "Failed to resolve all players — playerOut, playerIn, and requestedBy must each have a unique Discord ID.",
      );
    }

    const teamId = await this.db.getLeagueTeamIdByName(
      data.season.id,
      data.teamName,
    );

    await this.db.insertLeagueSubRequest({
      seasonId: data.season.id,
      teamId,
      teamName: data.teamName,
      division: data.teamDivision,
      weekNumber: data.weekNumber,
      playerOutId: playerOutDb.id,
      playerInId: playerInDb.id,
      playerInDivision: data.playerInDivision,
      requestedById: requestedByDb.id,
      additionalComments: data.additionalComments || null,
    });

    return { rowNumber: null, url: null, tabName: null };
  }

  async writeRosterChange(data: RosterChangeData): Promise<WriteResult> {
    const [playerOutDb, playerInDb, requestedByDb] =
      await this.db.insertPlayers([
        {
          discordId: data.playerOut.discordId,
          displayName: data.playerOut.name,
          overstatId: this.extractOverstatId(data.playerOut.overstatLink),
        },
        {
          discordId: data.playerIn.discordId,
          displayName: data.playerIn.name,
          overstatId: this.extractOverstatId(data.playerIn.overstatLink),
        },
        {
          discordId: data.commandUser.id,
          displayName: data.commandUser.displayName,
        },
      ]);
    if (!playerOutDb || !playerInDb || !requestedByDb) {
      throw new Error(
        "Failed to resolve all players — playerOut, playerIn, and requestedBy must each have a unique Discord ID.",
      );
    }

    const teamId = await this.db.getLeagueTeamIdByName(
      data.season.id,
      data.teamName,
    );

    await this.db.insertLeagueRosterChange({
      seasonId: data.season.id,
      teamId,
      teamName: data.teamName,
      division: data.teamDivision,
      playerOutId: playerOutDb.id,
      playerInId: playerInDb.id,
      requestedById: requestedByDb.id,
      additionalComments: data.additionalComments || null,
    });

    return { rowNumber: null, url: null, tabName: null };
  }

  async getRosterDiscordIds(): Promise<Map<string, LeagueRosterTeam[]>> {
    const activeSeason = await this.db.getActiveLeagueSeason();
    const roster = new Map<string, LeagueRosterTeam[]>();
    if (!activeSeason) {
      return roster;
    }
    const teams = await this.db.getLeagueTeamRosters(activeSeason.id);
    for (const team of teams) {
      if (team.reviewStatus === "rejected") continue;
      for (const { discordId } of team.players) {
        roster.set(discordId, [
          ...(roster.get(discordId) ?? []),
          { id: team.teamId, name: team.teamName },
        ]);
      }
    }
    return roster;
  }

  private extractOverstatId(
    overstatLink: string | undefined,
  ): string | undefined {
    if (!overstatLink) return undefined;
    try {
      return this.overstatService.validateLinkUrl(overstatLink);
    } catch {
      return undefined;
    }
  }
}

function teamPlayerRow(
  player: SheetsPlayer,
  playerId: string,
  slot: number,
): LeagueTeamPlayerInsert {
  return {
    playerId,
    slot,
    apexRank: PlayerRank[player.rank],
    platform: Platform[player.platform],
    prevSeasonDivision: VesaDivision[player.previous_season_vesa_division],
    prevSeasonTeamName: player.previous_season_team_name?.trim() || null,
    elo: player.elo ?? null,
  };
}

/** A numeric enum's value from its stored name ("Gold" -> PlayerRank.Gold). */
function enumFromName<E extends Record<string, string | number>>(
  enumObject: E,
  name: string,
  what: string,
): E[keyof E] {
  const value = Object.prototype.hasOwnProperty.call(enumObject, name)
    ? enumObject[name as keyof E]
    : undefined;
  if (typeof value !== "number") {
    throw new Error(`Unknown stored ${what}: ${name}`);
  }
  return value;
}

/**
 * A proposal as stored in league_signup_edit_requests.proposed: rank,
 * platform and division by name ("Gold", "pc", "Division2"), like
 * league_team_players, so reordering an enum can't change what an old
 * request says.
 */
function storedProposal(proposal: SignupEditProposal): unknown {
  return {
    ...proposal,
    players: proposal.players.map((player) => ({
      ...player,
      rank: PlayerRank[player.rank],
      platform: Platform[player.platform],
      previous_season_vesa_division:
        VesaDivision[player.previous_season_vesa_division],
    })),
  };
}

/** A stored proposal back as the service uses it (see storedProposal). */
function proposalFromStored(stored: unknown): SignupEditProposal {
  const proposal = stored as Omit<SignupEditProposal, "players"> & {
    players: (Omit<
      SheetsPlayer,
      "rank" | "platform" | "previous_season_vesa_division"
    > & {
      rank: string;
      platform: string;
      previous_season_vesa_division: string;
    })[];
  };
  return {
    ...proposal,
    players: proposal.players.map((player) => ({
      ...player,
      rank: enumFromName(PlayerRank, player.rank, "rank"),
      platform: enumFromName(Platform, player.platform, "platform"),
      previous_season_vesa_division: enumFromName(
        VesaDivision,
        player.previous_season_vesa_division,
        "division",
      ),
    })) as SignupEditProposal["players"],
  };
}

function toSignupEditRequest(
  row: LeagueSignupEditRequestRow,
): SignupEditRequest {
  return {
    id: row.id,
    teamId: row.teamId,
    teamName: row.teamName,
    seasonId: row.seasonId,
    requestedBy: {
      discordId: row.requestedByDiscordId,
      name: row.requestedByName,
    },
    requestedAt: row.requestedAt,
    previous: row.previous as SignupSnapshot,
    proposed: proposalFromStored(row.proposed),
    baseUpdatedAt: row.baseUpdatedAt,
    status: row.status,
    decidedBy: row.decidedByName,
    decidedAt: row.decidedAt,
    decisionNote: row.decisionNote,
  };
}
