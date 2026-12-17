import { SignupSheetSync } from "../repositories/mirror-league.repository";
import { sameInstant } from "../utility/timestamps";
import { DB } from "../db/db";
import {
  ApplicationQuestionInput,
  APPLICATION_REVIEW_STATUSES,
  findQuestionProblems,
  normalizeQuestions,
  LeagueApplicationForm,
  LeagueApplicationReview,
  LeagueApplicationReviewView,
  LeagueApplicationValidationError,
  LeagueApplicationView,
  PreparedLeagueApplication,
  validateLeagueApplication,
} from "../models/league-application";
import {
  LeagueApplicationRepository,
  StoredLeagueApplication,
} from "../repositories/league-application.repository";
import { Actor, DiscordUserRef } from "../types/discord-ref";
import {
  changedSignupFields,
  SignupChangesSinceReview,
  signupChangesSinceReview,
  SignupHistoryEntry,
} from "../models/league-signup-history";
import { AuthService, PermissionSubject } from "./auth";

/** The caller may not do this (not on the team, or not a reviewer). */
export class LeagueApplicationAccessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LeagueApplicationAccessError";
  }
}

/** The request is fine but the application or form can't change right now. */
export class LeagueApplicationStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LeagueApplicationStateError";
  }
}

const MAX_NOTES_LENGTH = 5000;

/** An application as reviewers see it, flagged when it changed since its last review. */
export interface ApplicationForReview extends StoredLeagueApplication {
  changesSinceReview: SignupChangesSinceReview | null;
}

/** A new team's application as the website sends it. */
export interface SignupApplicationInput {
  formId: string;
  /** The form's updatedAt as the page loaded it. */
  formUpdatedAt: string;
  answers: unknown;
}

/** One of a player's own applications, with the form it answered. */
export interface OwnLeagueApplication {
  application: LeagueApplicationView;
  form: LeagueApplicationForm;
  /**
   * When the team last changed its signup (its own edit or an approved
   * request), from the signup history; null if it never has. Not
   * application.updatedAt, which a review moves on too.
   */
  lastEditedAt: string | null;
}

/** What the website's signup page needs: whether signups are open, and the form. */
export interface OpenLeagueSignup {
  signupEndDate: string;
  /** Null when the season takes signups without an application. */
  form: LeagueApplicationForm | null;
}

const STALE_EDIT =
  "Someone on your team changed this application since you opened it. Reload to see their changes, then edit again.";
const FORM_CHANGED =
  "The application questions changed while you were filling them in. Reload the page and check your answers.";
const STALE_FORM =
  "Another reviewer changed this form since you opened it. Reload to see their changes, then edit again.";
const LOCKED_FORM =
  "Teams have already applied with this form, so it can't be changed. Copy it and edit the copy.";
const STALE_REVIEW =
  "This application changed since you opened it (the team edited it, or another reviewer saved). Reload and review it again.";

/**
 * League application rules:
 * - Anyone can read the active season's form.
 * - A team's three players can read their application and its review status
 *   (not the score or notes), and edit it until the season's
 *   signup_prio_end_date, whatever its review status (an edit sends it back
 *   to pending). After that, changes go through LeagueService.editSignup as
 *   requests a League admin approves.
 * - league_application_reviewer can edit forms, read every application and
 *   record a review.
 * - A form locks at its first submission; to change questions, copy it.
 */
export class LeagueApplicationService {
  private repository: LeagueApplicationRepository;

  constructor(
    private db: DB,
    private authService: AuthService,
    repository?: LeagueApplicationRepository,
    /** Copies answer edits to the signup sheet, which keeps a copy of them. */
    private sheetSync?: SignupSheetSync,
  ) {
    this.repository = repository ?? new LeagueApplicationRepository(db);
  }

  /**
   * The season whose signups are open, and its application form if it has
   * one. Null when no season is open for signups. A season without a form
   * still takes signups, just without an application.
   */
  async getOpenSignup(
    now: Date = new Date(),
  ): Promise<OpenLeagueSignup | null> {
    const season = await this.db.getActiveLeagueSeason(now);
    if (!season) {
      return null;
    }
    const form = season.applicationFormId
      ? await this.requireForm(season.applicationFormId)
      : null;
    return { signupEndDate: season.signupEndDate, form };
  }

  /** The form teams fill in for the season whose signups are open, if it has one. */
  async getActiveSeasonForm(
    now: Date = new Date(),
  ): Promise<LeagueApplicationForm | null> {
    const season = await this.db.getActiveLeagueSeason(now);
    if (!season?.applicationFormId) {
      return null;
    }
    return this.repository.getForm(season.applicationFormId);
  }

  /**
   * Checks a new team's application against the active season's form, before
   * signup. Returns undefined when the season has no form.
   *
   * `formId` and `formUpdatedAt` are the form as the team's page loaded it,
   * passed back unchanged. They're checked before the answers, so a team
   * whose form changed is told to reload rather than shown problems with
   * questions that aren't on their page.
   */
  async prepareSignupApplication(
    application: SignupApplicationInput | undefined,
    now: Date = new Date(),
  ): Promise<PreparedLeagueApplication | undefined> {
    const form = await this.getActiveSeasonForm(now);
    if (!form) {
      return undefined;
    }
    if (!application) {
      throw new LeagueApplicationValidationError([
        "This season's signup needs a league application",
      ]);
    }
    if (
      application.formId !== form.id ||
      application.formUpdatedAt !== form.updatedAt
    ) {
      throw new LeagueApplicationStateError(FORM_CHANGED);
    }
    return {
      form,
      answers: validateLeagueApplication(form.questions, application.answers),
    };
  }

  /**
   * Every application the actor is one of the three players on, newest
   * first, each with the form it answered.
   */
  async listOwnApplications(
    actor: DiscordUserRef,
  ): Promise<OwnLeagueApplication[]> {
    const applications = await this.repository.listPlayerApplications(actor.id);
    const forms = new Map<string, LeagueApplicationForm>();
    for (const formId of new Set(applications.map((a) => a.formId))) {
      forms.set(formId, await this.requireForm(formId));
    }
    const lastEdited = new Map<string, string>();
    if (applications.length > 0) {
      // Oldest first, so the last one seen per team is its latest.
      const history = await this.repository.listSignupHistory(
        applications.map((a) => a.teamId),
      );
      for (const entry of history) {
        lastEdited.set(entry.teamId, entry.changedAt);
      }
    }
    return applications.map((application) => ({
      application: toTeamView(application),
      form: forms.get(application.formId)!,
      lastEditedAt: lastEdited.get(application.teamId) ?? null,
    }));
  }

  /** A team's own application, for one of its three players. */
  async getTeamApplication(
    actor: DiscordUserRef,
    teamId: string,
  ): Promise<LeagueApplicationView> {
    const application = await this.requireTeamApplication(actor, teamId);
    return toTeamView(application);
  }

  /**
   * Replaces a team's answers. `loadedUpdatedAt` is the application's
   * updatedAt as the player loaded it, passed back unchanged: if a teammate
   * saved since then, the edit is refused instead of overwriting theirs.
   */
  async editTeamApplication(
    actor: DiscordUserRef,
    teamId: string,
    rawAnswers: unknown,
    loadedUpdatedAt: string,
    now: Date = new Date(),
  ): Promise<LeagueApplicationView> {
    const application = await this.requireTeamApplication(actor, teamId);
    if (application.teamStatus === "dropped") {
      throw new LeagueApplicationStateError(
        "This team has dropped, so its application can't be edited",
      );
    }
    // Placements start after the priority window: from then on a change is
    // a request a League admin approves (LeagueService.editSignup).
    if (now > new Date(application.signupPrioEndDate)) {
      throw new LeagueApplicationStateError(
        "The priority signup window has ended, so changes to your application need a League admin's approval. Send them as a change request.",
      );
    }
    const form = await this.requireForm(application.formId);
    const answers = validateLeagueApplication(form.questions, rawAnswers);
    if (!sameInstant(application.updatedAt, loadedUpdatedAt)) {
      throw new LeagueApplicationStateError(STALE_EDIT);
    }
    const changedFields = changedSignupFields(
      { answers: application.answers },
      { answers },
    );
    if (changedFields.length === 0) {
      throw new LeagueApplicationStateError(
        "Nothing changed, so there's nothing to save",
      );
    }
    if (application.reviewStatus === "rejected") {
      // The edit sends it back to pending, which puts the team back in the
      // season: its players mustn't have joined another team since.
      await this.repository.refusePlayersOnOtherTeams(
        application.seasonId,
        application.playerDiscordIds,
        teamId,
      );
    }
    const updatedAt = await this.repository.updateAnswers(
      teamId,
      answers,
      loadedUpdatedAt,
      {
        source: "team_edit",
        changedBy: actor,
        before: { answers: application.answers },
        after: { answers },
        changedFields,
        reviewStatusBefore: application.reviewStatus,
        reviewStatusAfter: "pending",
      },
    );
    if (!updatedAt) {
      // Changed between the read above and the write: a teammate's save or
      // a review.
      throw new LeagueApplicationStateError(STALE_EDIT);
    }
    // The sheet keeps a copy of the answers; a failure there is reported,
    // not thrown: Nhost has the edit.
    await this.sheetSync?.syncTeam(teamId);
    return {
      ...toTeamView(application),
      answers,
      updatedAt,
      reviewStatus: "pending",
    };
  }

  /**
   * A season's applications, each flagged with what changed since it was
   * last reviewed (null when nothing has, or it hasn't been reviewed).
   */
  async listApplicationsForReview(
    actor: PermissionSubject,
    seasonId: string,
  ): Promise<ApplicationForReview[]> {
    await this.requireReviewer(actor);
    const applications = await this.repository.listSeasonApplications(seasonId);
    return this.withChangesSinceReview(applications);
  }

  async getApplicationForReview(
    actor: PermissionSubject,
    teamId: string,
  ): Promise<ApplicationForReview> {
    await this.requireReviewer(actor);
    const application = await this.repository.getApplication(teamId);
    if (!application) {
      throw new LeagueApplicationStateError("No application for this team");
    }
    const [flagged] = await this.withChangesSinceReview([application]);
    return flagged;
  }

  /** A team's whole signup change history, oldest first. For reviewers. */
  async getSignupHistory(
    actor: PermissionSubject,
    teamId: string,
  ): Promise<SignupHistoryEntry[]> {
    await this.requireReviewer(actor);
    return this.repository.listSignupHistory([teamId]);
  }

  private async withChangesSinceReview(
    applications: StoredLeagueApplication[],
  ): Promise<ApplicationForReview[]> {
    const reviewed = applications.filter((a) => a.reviewedAt);
    const history =
      reviewed.length > 0
        ? await this.repository.listSignupHistory(reviewed.map((a) => a.teamId))
        : [];
    return applications.map((application) => ({
      ...application,
      changesSinceReview: application.reviewedAt
        ? signupChangesSinceReview(
            history.filter(
              (entry) =>
                entry.teamId === application.teamId &&
                new Date(entry.changedAt) > new Date(application.reviewedAt!),
            ),
          )
        : null,
    }));
  }

  /**
   * Records a review. `loaded` is the application's updatedAt and reviewedAt
   * as the reviewer loaded it, passed back unchanged: if the team edited
   * their answers or another reviewer saved since then, the review is
   * refused, so nobody accepts answers they haven't read.
   */
  async reviewApplication(
    actor: Actor,
    teamId: string,
    review: LeagueApplicationReview,
    loaded: { updatedAt: string; reviewedAt: string | null },
  ): Promise<LeagueApplicationReviewView> {
    await this.requireReviewer(actor);
    checkReview(review);
    const application = await this.repository.getApplication(teamId);
    if (!application) {
      throw new LeagueApplicationStateError("No application for this team");
    }
    if (application.teamStatus === "dropped") {
      throw new LeagueApplicationStateError(
        "This team has dropped out, so its application can't be reviewed",
      );
    }
    if (
      !sameInstant(application.updatedAt, loaded.updatedAt) ||
      application.reviewedAt !== loaded.reviewedAt
    ) {
      throw new LeagueApplicationStateError(STALE_REVIEW);
    }
    const reviewer = await this.db.insertPlayerIfNotExists(
      actor.id,
      actor.displayName,
    );
    const saved = await this.repository.setReview(
      teamId,
      review,
      reviewer.id,
      loaded,
    );
    if (!saved) {
      throw new LeagueApplicationStateError(STALE_REVIEW);
    }
    return {
      ...application,
      ...review,
      reviewedByPlayerId: reviewer.id,
      reviewedAt: saved.reviewedAt,
      updatedAt: saved.updatedAt,
    };
  }

  async getForm(
    actor: PermissionSubject,
    formId: string,
  ): Promise<LeagueApplicationForm> {
    await this.requireReviewer(actor);
    return this.requireForm(formId);
  }

  async createForm(
    actor: Actor,
    name: string,
    questions: ApplicationQuestionInput[],
  ): Promise<string> {
    await this.requireReviewer(actor);
    const checked = checkForm(name, questions);
    const creator = await this.db.insertPlayerIfNotExists(
      actor.id,
      actor.displayName,
    );
    return this.repository.createForm(name.trim(), creator.id, checked);
  }

  /** Copies a form, locked or not, into a new editable one. */
  async copyForm(actor: Actor, formId: string, name: string): Promise<string> {
    const form = await this.getForm(actor, formId);
    return this.createForm(actor, name, form.questions);
  }

  /**
   * Replaces an unlocked form's name and questions. `loadedUpdatedAt` is the
   * form's updatedAt as the editor loaded it, passed back unchanged: if
   * another reviewer saved since, the edit is refused instead of overwriting
   * theirs. Returns the form's new updatedAt.
   */
  async updateForm(
    actor: PermissionSubject,
    formId: string,
    name: string,
    questions: ApplicationQuestionInput[],
    loadedUpdatedAt: string,
  ): Promise<string> {
    const form = await this.getForm(actor, formId);
    if (form.lockedAt) {
      throw new LeagueApplicationStateError(LOCKED_FORM);
    }
    if (!sameInstant(form.updatedAt, loadedUpdatedAt)) {
      throw new LeagueApplicationStateError(STALE_FORM);
    }
    const checked = checkForm(name, questions);
    let updatedAt: string | null;
    try {
      updatedAt = await this.repository.replaceFormQuestions(
        formId,
        name.trim(),
        checked,
        loadedUpdatedAt,
      );
    } catch (err) {
      // The repository makes a stale or locked save fail rather than half
      // apply; tell that apart from other failures by reading the form again.
      const now = await this.repository.getForm(formId);
      if (
        now &&
        (now.lockedAt || !sameInstant(now.updatedAt, loadedUpdatedAt))
      ) {
        throw new LeagueApplicationStateError(
          now.lockedAt ? LOCKED_FORM : STALE_FORM,
        );
      }
      throw err;
    }
    if (!updatedAt) {
      throw new LeagueApplicationStateError(STALE_FORM);
    }
    return updatedAt;
  }

  /** Sets (or, with null, clears) a season's form. Returns the season as changed. */
  async setSeasonForm(
    actor: PermissionSubject,
    seasonId: string,
    formId: string | null,
  ): Promise<{ seasonId: string; applicationFormId: string | null }> {
    await this.requireReviewer(actor);
    if (formId) {
      await this.requireForm(formId);
    }
    const season = await this.repository.setSeasonForm(seasonId, formId);
    if (!season) {
      throw new LeagueApplicationStateError("Season not found");
    }
    return season;
  }

  private async requireReviewer(actor: PermissionSubject): Promise<void> {
    if (!(await this.authService.can(actor, "league_application_reviewer"))) {
      throw new LeagueApplicationAccessError(
        "Only league application reviewers can do this",
      );
    }
  }

  private async requireTeamApplication(
    actor: DiscordUserRef,
    teamId: string,
  ): Promise<StoredLeagueApplication> {
    const application = await this.repository.getApplication(teamId);
    // Same answer for "no application" and "not your team", so the endpoint
    // doesn't reveal which team IDs have applied.
    if (!application || !application.playerDiscordIds.includes(actor.id)) {
      throw new LeagueApplicationAccessError(
        "Only the team's players can see this application",
      );
    }
    return application;
  }

  private async requireForm(formId: string): Promise<LeagueApplicationForm> {
    const form = await this.repository.getForm(formId);
    if (!form) {
      throw new LeagueApplicationStateError("Application form not found");
    }
    return form;
  }
}

function toTeamView(
  application: StoredLeagueApplication,
): LeagueApplicationView {
  return {
    teamId: application.teamId,
    teamName: application.teamName,
    formId: application.formId,
    answers: application.answers,
    submittedAt: application.submittedAt,
    updatedAt: application.updatedAt,
    reviewStatus: application.reviewStatus,
    signupEndDate: application.signupEndDate,
    signupPrioEndDate: application.signupPrioEndDate,
  };
}

/** Trims the questions, checks them, and returns them as they should be saved. */
function checkForm(
  name: string,
  rawQuestions: ApplicationQuestionInput[],
): ApplicationQuestionInput[] {
  if (!Array.isArray(rawQuestions)) {
    throw new LeagueApplicationValidationError([
      "The form's questions must be a list",
    ]);
  }
  const questions = normalizeQuestions(rawQuestions);
  const problems = findQuestionProblems(questions);
  if (typeof name !== "string" || !name.trim()) {
    problems.unshift("The form needs a name");
  }
  if (questions.length === 0) {
    problems.push("The form needs at least one question");
  }
  if (problems.length > 0) {
    throw new LeagueApplicationValidationError(problems);
  }
  return questions;
}

function checkReview(review: LeagueApplicationReview): void {
  const problems: string[] = [];
  if (!APPLICATION_REVIEW_STATUSES.includes(review.reviewStatus)) {
    problems.push("Unknown review status");
  }
  if (
    review.vesaAffinityScore !== null &&
    !Number.isFinite(review.vesaAffinityScore)
  ) {
    problems.push("The VESA affinity score must be a number");
  }
  if ((review.reviewNotes?.length ?? 0) > MAX_NOTES_LENGTH) {
    problems.push(
      `Review notes are longer than ${MAX_NOTES_LENGTH} characters`,
    );
  }
  if (problems.length > 0) {
    throw new LeagueApplicationValidationError(problems);
  }
}
