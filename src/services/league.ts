import { sameInstant } from "../utility/timestamps";
import { Actor, DiscordUserRef } from "../types/discord-ref";
import {
  LeaguePlayer,
  SheetsPlayer,
  VesaDivision,
} from "../models/league-models";
import {
  LeagueSignupTiming,
  PreparedLeagueApplication,
  signupTiming,
  validateLeagueApplication,
} from "../models/league-application";
import {
  findPlayersOnOtherTeams,
  findTeamWithSamePlayers,
  LeagueTeamRef,
  LeagueTeamRoster,
  PlayerOnOtherTeam,
  PlayerOnOtherTeamView,
  PlayersOnOtherTeamsError,
  sameTeamMessage,
  toTeamPlayersOnOtherTeams,
} from "../models/league-teams";
import {
  changedSignupFields,
  signupSnapshot,
  SignupSnapshot,
} from "../models/league-signup-history";
import {
  LeagueDataRepository,
  SignupEditData,
  SignupEditProposal,
  SignupEditRequest,
  SignupEditRequestStatus,
  SignupEditRequestStore,
  SignupResult,
  StoredTeamSignup,
} from "../repositories/league-data.repository";
import { AuthService, PermissionSubject } from "./auth";
import { OverstatService } from "./overstat";
import {
  LeagueApplicationAccessError,
  LeagueApplicationStateError,
} from "./league-application";

export { SheetsPlayer, SignupResult, StoredTeamSignup };

/** A team's signup as its own players see it, to edit it. */
export interface TeamSignupView extends StoredTeamSignup {
  /** Whether a change is saved straight away: before the priority deadline. */
  editable: boolean;
  /**
   * How the team can change its signup now: "edit" saves straight away,
   * "request" asks a League admin, "closed" can't (see closedReason).
   */
  editMode: "edit" | "request" | "closed";
  closedReason?: string;
  /**
   * Saving an edit now sends the reviewed application back to pending: the
   * website warns the team and asks them to confirm first.
   */
  editResetsReview: boolean;
  /** Players on this team who are on another active team too. */
  playersOnOtherTeams: PlayerOnOtherTeamView[];
  /** The team's request waiting on an admin, if any. */
  pendingEditRequest: SignupEditRequest | null;
  /** The team's decided and withdrawn requests, newest first. */
  pastEditRequests: SignupEditRequest[];
}

/** What editSignup did: saved the change, or stored it for an admin to decide. */
export type SignupEditOutcome =
  | {
      status: "saved";
      updatedAt: string;
      playersOnOtherTeams: PlayerOnOtherTeamView[];
      players: [SheetsPlayer, SheetsPlayer, SheetsPlayer];
    }
  | {
      status: "requested";
      requestId: string;
      playersOnOtherTeams: PlayerOnOtherTeamView[];
      players: [SheetsPlayer, SheetsPlayer, SheetsPlayer];
    };

/** A request with the team's signup as it is now, for an admin to compare. */
export interface SignupEditRequestForReview extends SignupEditRequest {
  /** Null when the team is gone. */
  current: StoredTeamSignup | null;
  /** Pending, but the signup changed since it was made: it can only be denied. */
  stale: boolean;
  /** For a pending request: its players who are on another active team now. */
  playersOnOtherTeams: PlayerOnOtherTeam[];
}

/** Optional services for signup edit requests (the website passes them; the bot needn't). */
export interface LeagueServiceOptions {
  editRequests?: SignupEditRequestStore;
  authService?: AuthService;
}

/** A team's signup as edited: every field, as it should now be. */
export interface TeamSignupEdit {
  teamName: string;
  teamNoDays: string;
  teamCompKnowledge: string;
  players: [SheetsPlayer, SheetsPlayer, SheetsPlayer];
  additionalComments: string;
  /** Unchecked answers to the team's form; leave out to keep the saved ones. */
  answers?: unknown;
  /**
   * The team was told which players are on another active team, and wants the
   * change anyway. Without it, such an edit throws PlayersOnOtherTeamsError.
   */
  confirmPlayersOnOtherTeams?: boolean;
}

const NOT_ON_TEAM = "Only the team's players can see or edit its signup";
const STALE_SIGNUP_EDIT =
  "Someone changed this signup while you were editing it. Reload to see their changes, then edit again.";
const STALE_REQUEST =
  "The team's signup changed after this request was made, so it can't be applied as is. Deny it, and the team can send it again.";
const ALREADY_DECIDED = "This request has already been decided or withdrawn";
const NO_OPEN_REQUEST = "This team has no open signup edit request";
const NO_CHANGES = "Nothing changed, so there's nothing to save";

export interface LeagueSignupResult extends Omit<
  SignupResult,
  "playersOnOtherTeams"
> {
  /** Players who are on another active team too, as the team confirmed. */
  playersOnOtherTeams: PlayerOnOtherTeamView[];
  timing: LeagueSignupTiming;
  /** The players as written, with their overstat links resolved. */
  players: [SheetsPlayer, SheetsPlayer, SheetsPlayer];
}

/** What a sub request or roster change wrote, and where. */
export interface LeagueChangeResult {
  rowNumber: number | null;
  sheetUrl: string | null;
  tabName: string | null;
  /** The players as written, with their overstat links resolved. */
  playerOut: LeaguePlayer;
  playerIn: LeaguePlayer;
}

export class LeagueService {
  constructor(
    private repository: LeagueDataRepository,
    private overstatService: OverstatService,
    private options: LeagueServiceOptions = {},
  ) {}

  // Every league write applies the league rules and settles each player's
  // overstat link (see resolvePlayerOverstatLinks) before writing, throwing a
  // message fit for the user when a rule fails. Results carry the players as
  // written, so callers can show the resolved links.

  /**
   * Signs a team up. Checked before any link is saved or the sheet written:
   * - `signedUpBy` must be one of the team's three players.
   * - Overstat links must be valid and match any stored link (see
   *   resolvePlayerOverstatLinks).
   *
   * In Nhost, a team with the same three players as another active team is
   * refused. A player on another active team throws PlayersOnOtherTeamsError
   * until the signup is sent again with `confirmPlayersOnOtherTeams`.
   *
   * Returns null when the sheet's response can't be read; otherwise the row,
   * the signup's timing and the players as written.
   */
  async signup(
    teamName: string,
    teamNoDays: string,
    teamCompKnowledge: string,
    player1: SheetsPlayer,
    player2: SheetsPlayer,
    player3: SheetsPlayer,
    additionalComments: string,
    signedUpBy: DiscordUserRef,
    // From the website: the team's application, checked with
    // LeagueApplicationService.prepareSignupApplication.
    application?: PreparedLeagueApplication,
    options: { confirmPlayersOnOtherTeams?: boolean } = {},
  ): Promise<LeagueSignupResult | null> {
    if (
      ![player1, player2, player3].some(
        (player) => player.discordId === signedUpBy.id,
      )
    ) {
      throw Error("Whoever signs a team up must be one of its players");
    }
    const [resolved1, resolved2, resolved3] =
      await this.overstatService.resolvePlayerOverstatLinks([
        player1,
        player2,
        player3,
      ]);
    const result = await this.repository.writeSignup({
      teamName,
      teamNoDays,
      teamCompKnowledge,
      player1: resolved1,
      player2: resolved2,
      player3: resolved3,
      additionalComments,
      ...(application && {
        application,
        submittedByDiscordId: signedUpBy.id,
      }),
      ...(options.confirmPlayersOnOtherTeams && {
        confirmPlayersOnOtherTeams: true,
      }),
    });
    if (!result || result.rowNumber === null) {
      return null;
    }
    return {
      ...result,
      timing: signupTiming(new Date(), result.seasonInfo),
      playersOnOtherTeams: toTeamPlayersOnOtherTeams(
        result.playersOnOtherTeams ?? [],
      ),
      players: [resolved1, resolved2, resolved3],
    };
  }

  /**
   * A team's signup, for one of its three players to edit, with how it can
   * be changed now (see editSignup), the team's open change request and its
   * past ones.
   */
  async getTeamSignup(
    actor: DiscordUserRef,
    teamId: string,
    now: Date = new Date(),
  ): Promise<TeamSignupView> {
    const team = await this.requireOwnTeam(actor, teamId);
    const editRequests = this.editRequests
      ? await this.editRequests.listTeamSignupEditRequests(teamId)
      : [];
    const pendingEditRequest =
      editRequests.find((request) => request.status === "pending") ?? null;
    const editMode = this.editMode(team, now, pendingEditRequest !== null);
    return {
      ...team,
      editable: editMode.mode === "edit",
      editMode: editMode.mode,
      ...(editMode.mode === "closed" && { closedReason: editMode.reason }),
      editResetsReview:
        editMode.mode === "edit" &&
        !!team.application &&
        team.application.reviewStatus !== "pending",
      playersOnOtherTeams:
        this.editRequests && team.status !== "dropped"
          ? toTeamPlayersOnOtherTeams(
              findPlayersOnOtherTeams(
                await this.editRequests.listTeamRosters(team.seasonId),
                team.players.map((player) => player.discordId),
                teamId,
              ),
            )
          : [],
      pendingEditRequest,
      // Replaced versions are the team's own drafts; leave them out.
      pastEditRequests: editRequests.filter(
        (request) =>
          request.status !== "pending" && request.status !== "replaced",
      ),
    };
  }

  /**
   * Changes a team's signup: team details, roster and, when given, the
   * application answers. Any of the team's three players can do it.
   *
   * Until the season's priority deadline the change is saved straight away,
   * whatever the application's review status; a reviewed application goes
   * back to pending so reviewers see the change (the website warns the team
   * first: TeamSignupView.editResetsReview). After the deadline placements
   * start, so the change is stored as a request for a League admin to
   * approve or deny (see approveSignupEditRequest); it replaces any request
   * of the team's still pending. Once the season starts, a team can only
   * change (replace) or withdraw a request it already has; new changes are
   * sub requests and roster changes.
   *
   * Every saved change is recorded in the team's signup history.
   *
   * Every rule a signup goes through is checked first, either way:
   * - The editor must be one of the team's players (before the edit; they
   *   may take themselves off it).
   * - Three different players.
   * - The team has an application (so the edit can be guarded) and hasn't
   *   dropped.
   * - Answers are checked against the team's form.
   * - Overstat links must be valid and match any stored link (see
   *   resolvePlayerOverstatLinks).
   * - No other active team this season has the same three players (checked
   *   as it saves or the request is made, and again when a request is
   *   approved).
   * - A player on another active team throws PlayersOnOtherTeamsError until
   *   the edit is sent again with `confirmPlayersOnOtherTeams`.
   *
   * `loadedUpdatedAt` is the application's updatedAt as loaded: the change
   * is refused if a teammate saved since.
   */
  async editSignup(
    teamId: string,
    edit: TeamSignupEdit,
    editedBy: DiscordUserRef,
    loadedUpdatedAt: string,
    now: Date = new Date(),
  ): Promise<SignupEditOutcome> {
    const previous = await this.requireOwnTeam(editedBy, teamId);
    const pendingRequest = this.editRequests
      ? await this.editRequests.getPendingSignupEditRequest(teamId)
      : null;
    const editMode = this.editMode(previous, now, pendingRequest !== null);
    if (editMode.mode === "closed") {
      throw new LeagueApplicationStateError(editMode.reason);
    }
    const application = previous.application!;
    const ids = edit.players.map((player) => player.discordId);
    if (new Set(ids).size !== 3) {
      throw Error("A team needs three different players");
    }
    const answers =
      edit.answers === undefined
        ? application.answers
        : validateLeagueApplication(application.form.questions, edit.answers);
    if (!sameInstant(application.updatedAt, loadedUpdatedAt)) {
      throw new LeagueApplicationStateError(STALE_SIGNUP_EDIT);
    }
    const players = (await this.overstatService.resolvePlayerOverstatLinks(
      edit.players,
    )) as [SheetsPlayer, SheetsPlayer, SheetsPlayer];
    const proposed: SignupEditProposal = {
      teamName: edit.teamName,
      teamNoDays: edit.teamNoDays,
      teamCompKnowledge: edit.teamCompKnowledge,
      players,
      additionalComments: edit.additionalComments,
      answers,
    };

    const before = storedSnapshot(previous);
    const after = signupSnapshot(proposed);
    const changedFields = changedSignupFields(before, after);
    if (changedFields.length === 0) {
      throw new LeagueApplicationStateError(NO_CHANGES);
    }

    const onOtherTeams = await this.checkOtherTeams(
      previous.seasonId,
      ids,
      teamId,
      edit.confirmPlayersOnOtherTeams === true,
    );
    const playersOnOtherTeams = toTeamPlayersOnOtherTeams(onOtherTeams);

    if (editMode.mode === "request") {
      const requests = this.requireEditRequests();
      const requestId = await requests.createSignupEditRequest({
        teamId,
        requestedBy: editedBy,
        previous: before,
        proposed,
        baseUpdatedAt: loadedUpdatedAt,
      });
      return {
        status: "requested",
        requestId,
        playersOnOtherTeams,
        players,
      };
    }

    const resetReview = application.reviewStatus !== "pending";
    const { updatedAt } = await this.repository.updateSignup({
      previous,
      ...this.editData(proposed),
      loadedUpdatedAt,
      resetReview,
      history: {
        source: "team_edit",
        changedBy: editedBy,
        before,
        after,
        changedFields,
        reviewStatusBefore: application.reviewStatus,
        reviewStatusAfter: resetReview ? "pending" : application.reviewStatus,
      },
    });
    if (!updatedAt) {
      // Changed between the read above and the write.
      throw new LeagueApplicationStateError(STALE_SIGNUP_EDIT);
    }
    return { status: "saved", updatedAt, playersOnOtherTeams, players };
  }

  /** Withdraws the team's open edit request; one of its players can. */
  async withdrawSignupEditRequest(
    actor: DiscordUserRef,
    teamId: string,
  ): Promise<{ requestId: string; status: "withdrawn" }> {
    await this.requireOwnTeam(actor, teamId);
    const requests = this.requireEditRequests();
    const request = await requests.getPendingSignupEditRequest(teamId);
    if (
      !request ||
      !(await requests.setSignupEditRequestStatus(
        request.id,
        "pending",
        "withdrawn",
        { decidedBy: actor, note: null },
      ))
    ) {
      throw new LeagueApplicationStateError(NO_OPEN_REQUEST);
    }
    return { requestId: request.id, status: "withdrawn" };
  }

  /**
   * A season's signup edit requests, newest first (only pending ones by
   * default; "all" for every status), each with the team's signup as it is now
   * to compare against, and which of a pending request's players are on
   * another active team. For manage_signups_league.
   */
  async listSignupEditRequests(
    actor: PermissionSubject,
    seasonId: string,
    status: SignupEditRequestStatus | "all" = "pending",
  ): Promise<SignupEditRequestForReview[]> {
    await this.requireSignupManager(actor);
    const requests = await this.requireEditRequests().listSignupEditRequests(
      seasonId,
      status === "all" ? undefined : status,
    );
    const teams = requests.some((request) => request.status === "pending")
      ? await this.requireEditRequests().listTeamRosters(seasonId)
      : [];
    const current = new Map<string, StoredTeamSignup | null>();
    for (const teamId of new Set(requests.map((r) => r.teamId))) {
      current.set(teamId, await this.repository.getTeamSignup(teamId));
    }
    return requests.map((request) => {
      const team = current.get(request.teamId) ?? null;
      return {
        ...request,
        current: team,
        stale:
          request.status === "pending" &&
          !sameInstant(team?.application?.updatedAt, request.baseUpdatedAt),
        playersOnOtherTeams:
          request.status === "pending"
            ? proposedPlayersOnOtherTeams(teams, request)
            : [],
      };
    });
  }

  /**
   * Applies a team's requested change. For manage_signups_league. The request must
   * still be pending, and the team's signup unchanged since it was made: a
   * request is never applied over a change it wasn't made against (deny it
   * and the team can ask again). It's refused if another active team has the
   * same three players; a player on another team is only a flag (see
   * listSignupEditRequests). The application keeps its review status (an admin has looked at
   * the change); the change is recorded in the team's signup history, so
   * reviewers still see it. Requests can be decided after the season starts.
   */
  async approveSignupEditRequest(
    actor: Actor,
    requestId: string,
    note: string | null = null,
  ): Promise<{
    requestId: string;
    updatedAt: string;
    changedFields: string[];
  }> {
    await this.requireSignupManager(actor);
    const requests = this.requireEditRequests();
    const request = await this.requirePendingRequest(requestId);
    const team = await this.repository.getTeamSignup(request.teamId);
    if (!team?.application || team.status === "dropped") {
      throw new LeagueApplicationStateError(
        "This team has dropped or no longer has an application, so the request can't be applied. Deny it instead.",
      );
    }
    if (!sameInstant(team.application.updatedAt, request.baseUpdatedAt)) {
      throw new LeagueApplicationStateError(STALE_REQUEST);
    }
    const players = (await this.overstatService.resolvePlayerOverstatLinks(
      request.proposed.players,
    )) as [SheetsPlayer, SheetsPlayer, SheetsPlayer];
    const proposed = { ...request.proposed, players };
    const before = storedSnapshot(team);
    const after = signupSnapshot(proposed);
    const changedFields = changedSignupFields(before, after);
    // The request is marked approved in the same transaction as the change,
    // and only if it's still pending and the signup unchanged: both or
    // neither happen.
    const { updatedAt } = await this.repository.updateSignup({
      previous: team,
      ...this.editData(proposed),
      loadedUpdatedAt: request.baseUpdatedAt,
      approveRequest: { requestId, note },
      // An admin has looked at the change: the review status stays.
      history: {
        source: "approved_request",
        changedBy: {
          id: request.requestedBy.discordId,
          displayName: request.requestedBy.name ?? "",
        },
        requestId: request.id,
        approvedBy: actor,
        before,
        after,
        changedFields,
        reviewStatusBefore: team.application.reviewStatus,
        reviewStatusAfter: team.application.reviewStatus,
      },
    });
    if (!updatedAt) {
      // Someone decided or withdrew it, or the team saved, since the reads
      // above.
      const now = await requests.getSignupEditRequest(requestId);
      throw new LeagueApplicationStateError(
        now?.status === "pending" ? STALE_REQUEST : ALREADY_DECIDED,
      );
    }
    return { requestId, updatedAt, changedFields };
  }

  /** Turns down a team's requested change. For manage_signups_league. */
  async denySignupEditRequest(
    actor: Actor,
    requestId: string,
    note: string | null = null,
  ): Promise<{ requestId: string; status: "denied" }> {
    await this.requireSignupManager(actor);
    await this.requirePendingRequest(requestId);
    if (
      !(await this.requireEditRequests().setSignupEditRequestStatus(
        requestId,
        "pending",
        "denied",
        { decidedBy: actor, note },
      ))
    ) {
      throw new LeagueApplicationStateError(ALREADY_DECIDED);
    }
    return { requestId, status: "denied" };
  }

  /**
   * Refuses the same three players as another active team, and players on
   * another active team until the editor has confirmed. Returns those players.
   */
  private async checkOtherTeams(
    seasonId: string,
    discordIds: string[],
    teamId: string,
    confirmed: boolean,
  ): Promise<PlayerOnOtherTeam[]> {
    if (!this.editRequests) {
      return [];
    }
    const teams = await this.editRequests.listTeamRosters(seasonId);
    const sameTeam = findTeamWithSamePlayers(teams, discordIds, teamId);
    if (sameTeam) {
      throw new Error(sameTeamMessage(sameTeam));
    }
    const players = findPlayersOnOtherTeams(teams, discordIds, teamId);
    if (players.length > 0 && !confirmed) {
      throw new PlayersOnOtherTeamsError(players);
    }
    return players;
  }

  private editData(
    proposed: SignupEditProposal,
  ): Omit<
    SignupEditData,
    "previous" | "loadedUpdatedAt" | "resetReview" | "history"
  > {
    const [player1, player2, player3] = proposed.players;
    return {
      teamName: proposed.teamName,
      teamNoDays: proposed.teamNoDays,
      teamCompKnowledge: proposed.teamCompKnowledge,
      player1,
      player2,
      player3,
      additionalComments: proposed.additionalComments,
      answers: proposed.answers,
    };
  }

  private async requirePendingRequest(
    requestId: string,
  ): Promise<SignupEditRequest> {
    const request =
      await this.requireEditRequests().getSignupEditRequest(requestId);
    if (!request) {
      throw new LeagueApplicationStateError("Signup edit request not found");
    }
    if (request.status !== "pending") {
      throw new LeagueApplicationStateError(ALREADY_DECIDED);
    }
    return request;
  }

  private requireEditRequests(): SignupEditRequestStore {
    if (!this.options.editRequests) {
      throw new Error(
        "Signup edit requests need Nhost: construct LeagueService with editRequests.",
      );
    }
    return this.options.editRequests;
  }

  private get editRequests(): SignupEditRequestStore | undefined {
    return this.options.editRequests;
  }

  private async requireSignupManager(actor: PermissionSubject): Promise<void> {
    if (!this.options.authService) {
      throw new Error(
        "Deciding signup edit requests needs permission checks: construct LeagueService with authService.",
      );
    }
    if (!(await this.options.authService.can(actor, "manage_signups_league"))) {
      throw new LeagueApplicationAccessError(
        "Only League admins can decide signup edit requests",
      );
    }
  }

  private async requireOwnTeam(
    actor: DiscordUserRef,
    teamId: string,
  ): Promise<StoredTeamSignup> {
    const team = await this.repository.getTeamSignup(teamId);
    // Same answer for "no such team" and "not your team".
    if (
      !team ||
      !team.players.some((player) => player.discordId === actor.id)
    ) {
      throw new LeagueApplicationAccessError(NOT_ON_TEAM);
    }
    return team;
  }

  /**
   * How the team's players can change its signup now:
   * - "edit" until the priority deadline: saved straight away.
   * - "request" from then until the season starts: an admin approves it.
   *   After the start, only while the team has a pending request, which a
   *   change replaces.
   * - "closed" otherwise, with why.
   */
  private editMode(
    team: StoredTeamSignup,
    now: Date,
    hasPendingRequest: boolean,
  ):
    | { mode: "edit" }
    | { mode: "request" }
    | { mode: "closed"; reason: string } {
    if (!team.application) {
      return {
        mode: "closed",
        reason:
          "This team signed up without an application, so its signup can't be edited here. Ask a League admin in Discord.",
      };
    }
    if (team.status === "dropped") {
      return {
        mode: "closed",
        reason: "This team has dropped, so its signup can't be edited",
      };
    }
    if (now <= new Date(team.signupPrioEndDate)) {
      return { mode: "edit" };
    }
    if (now < new Date(team.startDate) || hasPendingRequest) {
      return { mode: "request" };
    }
    return {
      mode: "closed",
      reason:
        "The season has started, so roster changes go through a sub request or roster change in Discord.",
    };
  }

  /**
   * Requests a sub. Checked in order, before any link is saved or the sheet
   * written:
   * - `teamDivision` and `playerInDivision` must be VesaDivision names
   *   ("Division1", "None", ...); anything else throws "Unknown division".
   * - The team must be in a real division, not "None".
   * - The player subbing in can't be from a higher division than the team.
   *   A player with no division ("None") can sub into any team.
   * - A season must be open, and the only one the request can be for (see
   *   findRequestSeason).
   * - Overstat links must be valid and match any stored link (see
   *   resolvePlayerOverstatLinks), and the player subbing out needs a link,
   *   given or stored, unless the request says they have none.
   *
   * Returns where the request was written, and the players as written.
   */
  async subRequest(
    teamDivision: string,
    teamName: string,
    weekNumber: string,
    playerOut: LeaguePlayer,
    playerIn: LeaguePlayer,
    playerInDivision: string,
    commandUser: DiscordUserRef,
    additionalComments: string,
  ): Promise<LeagueChangeResult> {
    const teamRank = this.teamDivisionRank(teamName, teamDivision);
    const playerInRank = this.divisionRank(playerInDivision);
    if (playerInRank !== VesaDivision.None && playerInRank < teamRank) {
      throw Error(
        `${playerIn.name} is in ${playerInDivision}, a higher division than the team's (${teamDivision})`,
      );
    }
    const season = await this.repository.findRequestSeason(teamName);
    const [resolvedOut, resolvedIn] =
      await this.overstatService.resolvePlayerOverstatLinks(
        [playerOut, playerIn],
        { requireLinkFor: [playerOut.discordId] },
      );
    const result = await this.repository.writeSubRequest({
      season,
      teamDivision,
      teamName,
      weekNumber,
      playerOut: resolvedOut,
      playerIn: resolvedIn,
      playerInDivision,
      commandUser,
      additionalComments,
    });
    return {
      rowNumber: result.rowNumber,
      sheetUrl: result.url,
      tabName: result.tabName,
      playerOut: resolvedOut,
      playerIn: resolvedIn,
    };
  }

  /**
   * Requests a roster change. Checked in order, before any link is saved or
   * the sheet written:
   * - `teamDivision` must be a VesaDivision name ("Division1", ...); anything
   *   else throws "Unknown division".
   * - The team must be in a real division, not "None".
   * - A season must be open, and the only one the request can be for (see
   *   findRequestSeason).
   * - Overstat links must be valid and match any stored link (see
   *   resolvePlayerOverstatLinks), and the player leaving needs a link, given
   *   or stored, unless the request says they have none.
   *
   * Returns where the change was written, and the players as written.
   */
  async rosterChange(
    teamDivision: string,
    teamName: string,
    playerOut: LeaguePlayer,
    playerIn: LeaguePlayer,
    commandUser: DiscordUserRef,
    additionalComments: string,
  ): Promise<LeagueChangeResult> {
    this.teamDivisionRank(teamName, teamDivision);
    const season = await this.repository.findRequestSeason(teamName);
    const [resolvedOut, resolvedIn] =
      await this.overstatService.resolvePlayerOverstatLinks(
        [playerOut, playerIn],
        { requireLinkFor: [playerOut.discordId] },
      );
    const result = await this.repository.writeRosterChange({
      season,
      teamDivision,
      teamName,
      playerOut: resolvedOut,
      playerIn: resolvedIn,
      commandUser,
      additionalComments,
    });
    return {
      rowNumber: result.rowNumber,
      sheetUrl: result.url,
      tabName: result.tabName,
      playerOut: resolvedOut,
      playerIn: resolvedIn,
    };
  }

  // A team always plays in a real division; only a player can have none.
  private teamDivisionRank(teamName: string, division: string): VesaDivision {
    const rank = this.divisionRank(division);
    if (rank === VesaDivision.None) {
      throw Error(`${teamName} must be in a division, not ${division}`);
    }
    return rank;
  }

  // The VesaDivision value for a division name ("Division1", "None", ...).
  // A lower value is a higher division. Throws "Unknown division" for any
  // other string, including numbers and inherited property names.
  private divisionRank(division: string): VesaDivision {
    // Own name keys only: a numeric enum also maps numbers back to names
    // ("0" -> "None"), and plain lookups reach inherited properties
    // ("toString", "__proto__").
    const rank = Object.prototype.hasOwnProperty.call(VesaDivision, division)
      ? VesaDivision[division as keyof typeof VesaDivision]
      : undefined;
    if (typeof rank !== "number") {
      throw Error(`Unknown division: ${division}`);
    }
    return rank;
  }

  /** Every active league team each player is on, by Discord ID. */
  async getRosterDiscordIds(): Promise<Map<string, LeagueTeamRef[]>> {
    return this.repository.getRosterDiscordIds();
  }
}

/** A stored signup as a history snapshot. */
function storedSnapshot(team: StoredTeamSignup): SignupSnapshot {
  return signupSnapshot({ ...team, answers: team.application?.answers ?? {} });
}

/** A request's proposed players who are on another active team. */
function proposedPlayersOnOtherTeams(
  teams: LeagueTeamRoster[],
  request: SignupEditRequest,
): PlayerOnOtherTeam[] {
  return findPlayersOnOtherTeams(
    teams,
    request.proposed.players.map((player) => player.discordId),
    request.teamId,
  );
}
