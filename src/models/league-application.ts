import type { SignupSnapshotPlayer } from "./league-signup-history";
import type { PlayerOnOtherTeam } from "./league-teams";

/**
 * League applications: the questions a team answers when it signs up for a
 * season. Questions live in Nhost (league_application_forms and
 * league_application_questions) so admins can change them on the website
 * without a release. This file holds the shapes and the rules every app
 * shares: which questions show, how answers are checked, and how they're
 * written to the Sheets backup.
 */

export type ApplicationSection = "team" | "rules";
export type ApplicationQuestionType = "text" | "choice" | "multi";

export const APPLICATION_REVIEW_STATUSES = [
  "pending",
  "accepted",
  "waitlisted",
  "rejected",
] as const;
export type ApplicationReviewStatus =
  (typeof APPLICATION_REVIEW_STATUSES)[number];

export interface ApplicationOption {
  value: string;
  label: string;
}

/** Show a question only when an earlier question's answer includes one of these values. */
export interface ApplicationCondition {
  questionKey: string;
  anyOf: string[];
}

/** A question as admins write it. Position is its index in the form's list. */
export interface ApplicationQuestionInput {
  key: string;
  section: ApplicationSection;
  type: ApplicationQuestionType;
  label: string;
  help?: string | null;
  required: boolean;
  /** Text questions only. */
  maxLength?: number | null;
  /** Choice and multi questions only. */
  options?: ApplicationOption[] | null;
  showIf?: ApplicationCondition | null;
}

export interface ApplicationQuestion extends ApplicationQuestionInput {
  id: string;
  position: number;
}

export interface LeagueApplicationForm {
  id: string;
  name: string;
  /** Set when the first team submits; a locked form is never edited. */
  lockedAt: string | null;
  /** Changes on every edit; pass it back to updateForm as loaded. */
  updatedAt: string;
  /** In position order. */
  questions: ApplicationQuestion[];
}

/** Answers keyed by question key: text and single choice are strings, multi choice is a string[]. */
export type LeagueApplicationAnswers = Record<string, string | string[]>;

/** A team's answers, checked against the form they answered. Passed with a signup. */
export interface PreparedLeagueApplication {
  form: LeagueApplicationForm;
  answers: LeagueApplicationAnswers;
}

/** What a team's own players may see. */
export interface LeagueApplicationView {
  teamId: string;
  teamName: string;
  formId: string;
  answers: LeagueApplicationAnswers;
  submittedAt: string;
  updatedAt: string;
  reviewStatus: ApplicationReviewStatus;
  signupEndDate: string;
  /**
   * The team edits its application itself until then; afterwards placements
   * start, so changes are requests a League admin approves (see
   * LeagueService.editSignup).
   */
  signupPrioEndDate: string;
}

/** What reviewers see: the team's view plus the review. */
export interface LeagueApplicationReviewView extends LeagueApplicationView {
  submittedByPlayerId: string;
  /** The form's updatedAt when the team answered it. */
  formUpdatedAt: string;
  /** Held to see how the team plays. Only a pending application can have it. */
  revisitAfterPlacements: boolean;
  /** Who last set or cleared that flag. */
  revisitChangedByPlayerId: string | null;
  vesaAffinityScore: number | null;
  reviewNotes: string | null;
  reviewedByPlayerId: string | null;
  reviewedAt: string | null;
}

export interface LeagueApplicationReview {
  reviewStatus: ApplicationReviewStatus;
  vesaAffinityScore: number | null;
  reviewNotes: string | null;
  revisitAfterPlacements: boolean;
}

/** What a review is saved against: the application as the reviewer loaded it. */
export interface LoadedApplicationVersion {
  updatedAt: string;
  reviewedAt: string | null;
  revisitAfterPlacements: boolean;
}

/**
 * When a team signed up, relative to the season:
 * - "on_time": during the priority window
 * - "after_prio_window": after the priority window but before the season
 * - "season_started": the season has begun, so the team goes on the waitlist
 */
export type LeagueSignupTiming =
  "on_time" | "after_prio_window" | "season_started";

/** The one rule for whether a signup was late, at signup and in review. */
export function signupTiming(
  submittedAt: Date,
  season: { signupPrioEndDate: string; startDate: string },
): LeagueSignupTiming {
  if (new Date(season.startDate) < submittedAt) {
    return "season_started";
  }
  if (new Date(season.signupPrioEndDate) < submittedAt) {
    return "after_prio_window";
  }
  return "on_time";
}

/** A player as the review page names them. */
export interface ReviewerRef {
  playerId: string;
  discordId: string;
  name: string | null;
}

/** A player of an application, with what the team entered about them at signup. */
export interface ApplicationPlayer
  extends
    ReviewerRef,
    Pick<
      SignupSnapshotPlayer,
      | "rank"
      | "platform"
      | "previousSeasonDivision"
      | "previousSeasonTeamName"
      | "overstatId"
    > {
  /** The player's current ELO; null without one. */
  elo: number | null;
  /** Their ELO when the team signed up; null if it wasn't known then. */
  signupElo: number | null;
}

/** A reviewer's comment on an application. Teams never see it. */
export interface LeagueApplicationComment {
  id: string;
  teamId: string;
  author: ReviewerRef;
  /** Null once deleted. */
  body: string | null;
  createdAt: string;
  deletedAt: string | null;
}

/** What a review log entry records of the application before or after a review. */
export interface LoggedReview {
  reviewStatus: ApplicationReviewStatus;
  vesaAffinityScore: number | null;
  reviewNotes: string | null;
  revisitAfterPlacements: boolean;
}

/** One row of league_application_review_log. */
export type ReviewLogEntry = {
  id: string;
  teamId: string;
  /** Null for a review whose reviewer wasn't recorded. */
  reviewer: ReviewerRef | null;
  createdAt: string;
} & (
  | {
      action: "review";
      /** Null for the latest review from before the log was kept. */
      before: LoggedReview | null;
      after: LoggedReview;
    }
  /** The placements flag set or cleared on its own. */
  | { action: "flag"; revisitAfterPlacements: boolean }
);

/** A season on the review page's picker. */
export interface LeagueApplicationSeason {
  id: string;
  name: string;
  signupEndDate: string;
  /** Teams that have dropped aren't counted. */
  applicationCount: number;
}

/**
 * One row of the live review list: every flag and column the list shows, and
 * enough to tell when an open application changed. Answers and notes aren't
 * included; the page loads those itself.
 */
export interface ReviewBoardRow {
  teamId: string;
  teamName: string;
  submittedAt: string;
  updatedAt: string;
  timing: LeagueSignupTiming;
  reviewStatus: ApplicationReviewStatus;
  vesaAffinityScore: number | null;
  revisitAfterPlacements: boolean;
  reviewedAt: string | null;
  reviewedBy: ReviewerRef | null;
  /** The signup changed after its last review. */
  changedSinceReview: boolean;
  /** When the signup last changed, and how; null if it never has. */
  lastChange: { at: string; source: "team_edit" | "approved_request" } | null;
  commentCount: number;
  /** Moves when a comment is posted or deleted. */
  commentsChangedAt: string | null;
  /** The team's open signup change request, if any. */
  openRequestId: string | null;
  playersOnOtherTeams: PlayerOnOtherTeam[];
}

export class LeagueApplicationValidationError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid league application: ${problems.join("; ")}`);
    this.name = "LeagueApplicationValidationError";
  }
}

const KEY_PATTERN = /^[a-z][A-Za-z0-9_]*$/;
const MAX_TEXT_LENGTH = 5000;

/** Whether a question is shown, given the answers so far. */
export function isQuestionVisible(
  question: ApplicationQuestionInput,
  answers: LeagueApplicationAnswers,
): boolean {
  const condition = question.showIf;
  if (!condition) {
    return true;
  }
  const answer = answers[condition.questionKey];
  const picked = Array.isArray(answer) ? answer : answer ? [answer] : [];
  return picked.some((value) => condition.anyOf.includes(value));
}

/**
 * Questions as they're saved: labels, help, option values and labels, and
 * the values a follow-up's condition names, all trimmed. Check the result
 * with findQuestionProblems, so a condition naming "other " is compared with
 * the saved option "other" and can't pass validation and then never match.
 */
export function normalizeQuestions(
  questions: ApplicationQuestionInput[],
): ApplicationQuestionInput[] {
  // Only strings are trimmed; anything else is left for findQuestionProblems
  // to report.
  const trim = <T>(value: T): T =>
    (typeof value === "string" ? value.trim() : value) as T;
  return questions.map((question) => {
    if (!isObject(question)) {
      return question;
    }
    const { options, showIf } = question;
    return {
      ...question,
      label: trim(question.label),
      ...(typeof question.help === "string" && {
        help: question.help.trim() || null,
      }),
      ...(Array.isArray(options) && {
        options: options.map((option) =>
          isObject(option)
            ? {
                ...option,
                value: trim(option.value),
                label: trim(option.label),
              }
            : option,
        ),
      }),
      ...(isObject(showIf) && {
        showIf: {
          ...showIf,
          questionKey: trim(showIf.questionKey),
          anyOf: Array.isArray(showIf.anyOf)
            ? showIf.anyOf.map(trim)
            : showIf.anyOf,
        },
      }),
    };
  });
}

/**
 * Checks a form's questions before they're saved. Returns the list of
 * problems; empty means the form is valid.
 */
export function findQuestionProblems(
  questions: ApplicationQuestionInput[],
): string[] {
  const problems: string[] = [];
  const seen = new Map<string, ApplicationQuestionInput>();

  questions.forEach((question, index) => {
    if (!isObject(question)) {
      problems.push(`Question ${index + 1}: must be an object`);
      return;
    }
    // Input may come from an editor or JSON, so check types, not just values.
    const validKey =
      typeof question.key === "string" && KEY_PATTERN.test(question.key);
    const name = `Question ${index + 1} (${validKey ? question.key : "no key"})`;
    if (!validKey) {
      problems.push(
        `${name}: key must start with a lowercase letter and use only letters, digits and _`,
      );
    } else if (seen.has(question.key)) {
      problems.push(`${name}: key is used twice`);
    }
    if (typeof question.label !== "string" || !question.label.trim()) {
      problems.push(`${name}: label is empty`);
    }
    if (question.help != null && typeof question.help !== "string") {
      problems.push(`${name}: help must be text`);
    }
    if (typeof question.required !== "boolean") {
      problems.push(`${name}: required must be true or false`);
    }
    if (question.section !== "team" && question.section !== "rules") {
      problems.push(`${name}: unknown section`);
    }

    if (question.type === "text") {
      const max = question.maxLength;
      if (!Number.isInteger(max) || max! < 1 || max! > MAX_TEXT_LENGTH) {
        problems.push(
          `${name}: text questions need a max length from 1 to ${MAX_TEXT_LENGTH}`,
        );
      }
    } else if (question.type === "choice" || question.type === "multi") {
      const options = Array.isArray(question.options) ? question.options : [];
      const values = options.map((option) => option?.value);
      if (options.length < 2) {
        problems.push(`${name}: needs at least two options`);
      }
      if (new Set(values).size !== values.length) {
        problems.push(`${name}: two options share a value`);
      }
      if (
        options.some(
          (o) =>
            !isObject(o) ||
            typeof o.value !== "string" ||
            typeof o.label !== "string" ||
            !o.value.trim() ||
            !o.label.trim(),
        )
      ) {
        problems.push(`${name}: every option needs a value and a label`);
      }
    } else {
      problems.push(`${name}: unknown type`);
    }

    if (question.showIf != null) {
      const condition = question.showIf;
      const parent =
        isObject(condition) && typeof condition.questionKey === "string"
          ? seen.get(condition.questionKey)
          : undefined;
      if (
        !isObject(condition) ||
        !Array.isArray(condition.anyOf) ||
        condition.anyOf.some((value) => typeof value !== "string")
      ) {
        problems.push(
          `${name}: condition needs a question key and a list of option values`,
        );
      } else if (!parent) {
        problems.push(
          `${name}: shows only after "${condition.questionKey}", which must be an earlier question`,
        );
      } else if (parent.type === "text") {
        problems.push(`${name}: can only depend on a choice question`);
      } else {
        const values = (Array.isArray(parent.options) ? parent.options : [])
          .filter(isObject)
          .map((option) => option.value);
        if (
          condition.anyOf.length === 0 ||
          condition.anyOf.some((value) => !values.includes(value))
        ) {
          problems.push(
            `${name}: condition must name options of "${parent.key}"`,
          );
        }
      }
    }

    if (validKey && !seen.has(question.key)) {
      seen.set(question.key, question);
    }
  });

  return problems;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Checks untrusted answers against a form's questions and returns a clean
 * copy: trimmed text, known option values only, unknown keys and answers to
 * hidden questions dropped. Throws LeagueApplicationValidationError listing
 * every problem.
 */
export function validateLeagueApplication(
  questions: ApplicationQuestionInput[],
  input: unknown,
): LeagueApplicationAnswers {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new LeagueApplicationValidationError(["answers must be an object"]);
  }
  const raw = input as Record<string, unknown>;
  const clean: LeagueApplicationAnswers = {};
  const problems: string[] = [];

  // A question only depends on earlier ones (findQuestionProblems), so one
  // pass in order sees every condition's answer already cleaned.
  for (const question of questions) {
    if (!isQuestionVisible(question, clean)) {
      continue;
    }
    // null (e.g. a blank field sent as null) means unanswered, like a missing key.
    const value = raw[question.key] ?? undefined;
    // Teams see these messages, so name the question by its label.
    const name = `"${question.label || question.key}"`;

    if (question.type === "text") {
      if (value !== undefined && typeof value !== "string") {
        problems.push(`${name} must be text`);
        continue;
      }
      const text = (value ?? "").trim();
      const max = question.maxLength ?? MAX_TEXT_LENGTH;
      if (text.length > max) {
        problems.push(`${name} is longer than ${max} characters`);
      } else if (text) {
        clean[question.key] = text;
      } else if (question.required) {
        problems.push(`${name} needs an answer`);
      }
      continue;
    }

    const allowed = (question.options ?? []).map((option) => option.value);
    if (question.type === "choice") {
      if (value === undefined || value === "") {
        if (question.required) problems.push(`${name} needs an answer`);
      } else if (typeof value !== "string" || !allowed.includes(value)) {
        problems.push(`${name} has an answer that isn't one of its options`);
      } else {
        clean[question.key] = value;
      }
      continue;
    }

    if (value === undefined || (Array.isArray(value) && value.length === 0)) {
      if (question.required) problems.push(`${name} needs an answer`);
    } else if (
      !Array.isArray(value) ||
      value.some((v) => typeof v !== "string" || !allowed.includes(v))
    ) {
      problems.push(`${name} has an answer that isn't one of its options`);
    } else {
      // Keep the options' own order and drop duplicates.
      clean[question.key] = allowed.filter((option) => value.includes(option));
    }
  }

  if (problems.length > 0) {
    throw new LeagueApplicationValidationError(problems);
  }
  return clean;
}

/**
 * One Sheets cell per question, in the form's order, with option labels
 * instead of values. Hidden or unanswered questions get an empty cell so the
 * columns stay aligned. The text is as typed: LeagueSheetRepository makes it
 * formula-safe with sheetText.
 */
export function leagueApplicationSheetCells(
  questions: ApplicationQuestionInput[],
  answers: LeagueApplicationAnswers,
): string[] {
  return questions.map((question) => {
    const answer = answers[question.key];
    if (answer === undefined) {
      return "";
    }
    if (question.type === "text") {
      return answer as string;
    }
    const labelFor = (value: string) =>
      question.options?.find((option) => option.value === value)?.label ??
      value;
    return Array.isArray(answer)
      ? answer.map(labelFor).join("; ")
      : labelFor(answer);
  });
}
