import {
  ApplicationQuestion,
  ApplicationQuestionInput,
  LeagueApplicationAnswers,
  LeagueApplicationForm,
} from "../../src/models/league-application";

/** A small form covering every question type and both kinds of follow-up. */
export const questionInputs: ApplicationQuestionInput[] = [
  {
    key: "goals",
    section: "team",
    type: "multi",
    label: "Main goals",
    required: true,
    options: [
      { value: "highest_level", label: "Compete at the highest level" },
      { value: "vesa_league", label: "Compete in VESA League" },
      { value: "practice", label: "Practice and improve" },
    ],
  },
  {
    key: "competitionPriorities",
    section: "team",
    type: "text",
    label: "How will you balance other competitions?",
    required: true,
    maxLength: 1000,
    showIf: { questionKey: "goals", anyOf: ["highest_level"] },
  },
  {
    key: "subDenied",
    section: "team",
    type: "choice",
    label: "Your sub request was denied. What do you do?",
    required: true,
    options: [
      { value: "play_duo", label: "Play it out as a duo" },
      { value: "other", label: "Other" },
    ],
  },
  {
    key: "subDeniedOther",
    section: "team",
    type: "text",
    label: "What would you do instead?",
    required: true,
    maxLength: 500,
    showIf: { questionKey: "subDenied", anyOf: ["other"] },
  },
  {
    key: "howFoundVesa",
    section: "team",
    type: "text",
    label: "How did you find VESA?",
    required: false,
    maxLength: 200,
  },
  {
    key: "gameStartTime",
    section: "rules",
    type: "text",
    label: "What time do games start?",
    required: true,
    maxLength: 200,
  },
];

export const questions: ApplicationQuestion[] = questionInputs.map(
  (question, position) => ({ ...question, id: `q-${position}`, position }),
);

export function applicationForm(
  overrides: Partial<LeagueApplicationForm> = {},
): LeagueApplicationForm {
  return {
    id: "form-uuid",
    name: "Season 16 application",
    lockedAt: null,
    updatedAt: "2026-11-01T00:00:00Z",
    questions,
    ...overrides,
  };
}

export function validAnswers(): LeagueApplicationAnswers {
  return {
    goals: ["vesa_league", "practice"],
    subDenied: "play_duo",
    gameStartTime: "9 PM Eastern",
  };
}
