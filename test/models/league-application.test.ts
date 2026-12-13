import {
  ApplicationQuestionInput,
  findQuestionProblems,
  isQuestionVisible,
  leagueApplicationSheetCells,
  LeagueApplicationValidationError,
  validateLeagueApplication,
} from "../../src/models/league-application";
import {
  questionInputs,
  questions,
  validAnswers,
} from "../mocks/league-application-form.mock";

function problemsFor(input: unknown): string[] {
  try {
    validateLeagueApplication(questions, input);
  } catch (e) {
    if (e instanceof LeagueApplicationValidationError) return e.problems;
    throw e;
  }
  return [];
}

describe("validateLeagueApplication", () => {
  it("accepts a complete application", () => {
    expect(validateLeagueApplication(questions, validAnswers())).toEqual(
      validAnswers(),
    );
  });

  it("trims text and drops unknown keys", () => {
    const result = validateLeagueApplication(questions, {
      ...validAnswers(),
      gameStartTime: "  9 PM  ",
      somethingElse: "ignored",
    });
    expect(result.gameStartTime).toBe("9 PM");
    expect(result).not.toHaveProperty("somethingElse");
  });

  it("lists every missing required answer by its label and skips optional ones", () => {
    expect(problemsFor({})).toEqual([
      '"Main goals" needs an answer',
      '"Your sub request was denied. What do you do?" needs an answer',
      '"What time do games start?" needs an answer',
    ]);
  });

  it("requires follow-ups only when they are shown", () => {
    expect(problemsFor({ ...validAnswers(), subDenied: "other" })).toEqual([
      '"What would you do instead?" needs an answer',
    ]);
    expect(
      problemsFor({ ...validAnswers(), goals: ["highest_level"] }),
    ).toEqual(['"How will you balance other competitions?" needs an answer']);
  });

  it("treats null as unanswered for every question type", () => {
    // howFoundVesa is optional text; the rest are required.
    const result = validateLeagueApplication(questions, {
      ...validAnswers(),
      howFoundVesa: null,
    });
    expect(result).not.toHaveProperty("howFoundVesa");
    expect(
      problemsFor({
        ...validAnswers(),
        goals: null,
        subDenied: null,
        gameStartTime: null,
      }),
    ).toEqual([
      '"Main goals" needs an answer',
      '"Your sub request was denied. What do you do?" needs an answer',
      '"What time do games start?" needs an answer',
    ]);
  });

  it("drops answers to hidden follow-ups", () => {
    const result = validateLeagueApplication(questions, {
      ...validAnswers(),
      subDeniedOther: "not shown",
    });
    expect(result).not.toHaveProperty("subDeniedOther");
  });

  it("rejects unknown options, wrong types and long text", () => {
    expect(problemsFor({ ...validAnswers(), subDenied: "rage_quit" })).toEqual([
      `"Your sub request was denied. What do you do?" has an answer that isn't one of its options`,
    ]);
    expect(problemsFor({ ...validAnswers(), goals: "practice" })).toEqual([
      `"Main goals" has an answer that isn't one of its options`,
    ]);
    expect(problemsFor({ ...validAnswers(), gameStartTime: 9 })).toEqual([
      '"What time do games start?" must be text',
    ]);
    expect(
      problemsFor({ ...validAnswers(), howFoundVesa: "x".repeat(201) }),
    ).toEqual(['"How did you find VESA?" is longer than 200 characters']);
  });

  it("rejects input that is not an object", () => {
    expect(problemsFor(null)).toEqual(["answers must be an object"]);
    expect(problemsFor(["a"])).toEqual(["answers must be an object"]);
  });

  it("keeps multi choice in option order without duplicates", () => {
    const result = validateLeagueApplication(questions, {
      ...validAnswers(),
      goals: ["practice", "vesa_league", "practice"],
    });
    expect(result.goals).toEqual(["vesa_league", "practice"]);
  });
});

describe("findQuestionProblems", () => {
  const withQuestion = (change: Partial<ApplicationQuestionInput>, index = 2) =>
    questionInputs.map((q, i) => (i === index ? { ...q, ...change } : q));

  it("accepts a valid form", () => {
    expect(findQuestionProblems(questionInputs)).toEqual([]);
  });

  it("rejects bad and repeated keys", () => {
    // subDeniedOther also loses the question it depends on.
    expect(findQuestionProblems(withQuestion({ key: "Bad key" }))).toEqual([
      expect.stringContaining("key must start with a lowercase letter"),
      expect.stringContaining('shows only after "subDenied"'),
    ]);
    expect(findQuestionProblems(withQuestion({ key: "goals" }))).toEqual(
      expect.arrayContaining([expect.stringContaining("key is used twice")]),
    );
  });

  it("reports missing or wrongly typed fields instead of throwing", () => {
    const loose = (change: Record<string, unknown>) =>
      findQuestionProblems(
        withQuestion(change as Partial<ApplicationQuestionInput>, 0),
      );
    expect(loose({ key: undefined })).toEqual(
      expect.arrayContaining([
        expect.stringContaining("key must start with a lowercase letter"),
      ]),
    );
    expect(loose({ key: null })).toEqual(
      expect.arrayContaining([
        expect.stringContaining("key must start with a lowercase letter"),
      ]),
    );
    expect(loose({ required: undefined })).toEqual([
      expect.stringContaining("required must be true or false"),
    ]);
    expect(loose({ label: 5 })).toEqual([
      expect.stringContaining("label is empty"),
    ]);
    expect(loose({ help: 5 })).toEqual([
      expect.stringContaining("help must be text"),
    ]);
    expect(loose({ options: [{ value: 1, label: "One" }, null] })).toEqual(
      expect.arrayContaining([
        expect.stringContaining("every option needs a value and a label"),
      ]),
    );
    expect(
      findQuestionProblems([null] as unknown as ApplicationQuestionInput[]),
    ).toEqual(["Question 1: must be an object"]);
    expect(
      findQuestionProblems(
        withQuestion({
          showIf: { questionKey: "goals" },
        } as unknown as Partial<ApplicationQuestionInput>),
      ),
    ).toEqual([expect.stringContaining("condition needs a question key")]);
  });

  it("checks text lengths and choice options", () => {
    expect(findQuestionProblems(withQuestion({ maxLength: null }, 4))).toEqual([
      expect.stringContaining("max length"),
    ]);
    expect(
      findQuestionProblems(
        withQuestion({ options: [{ value: "only", label: "Only" }] }),
      ),
    ).toEqual(expect.arrayContaining([expect.stringContaining("two options")]));
    expect(
      findQuestionProblems(
        withQuestion({
          options: [
            { value: "same", label: "A" },
            { value: "same", label: "B" },
          ],
        }),
      ),
    ).toEqual(
      expect.arrayContaining([expect.stringContaining("share a value")]),
    );
  });

  it("only lets a question depend on an earlier choice question's options", () => {
    expect(
      findQuestionProblems(
        withQuestion({
          showIf: { questionKey: "gameStartTime", anyOf: ["x"] },
        }),
      ),
    ).toEqual([expect.stringContaining("must be an earlier question")]);
    expect(
      findQuestionProblems(
        withQuestion(
          { showIf: { questionKey: "competitionPriorities", anyOf: ["x"] } },
          4,
        ),
      ),
    ).toEqual([
      expect.stringContaining("can only depend on a choice question"),
    ]);
    expect(
      findQuestionProblems(
        withQuestion({ showIf: { questionKey: "goals", anyOf: ["nope"] } }, 1),
      ),
    ).toEqual([expect.stringContaining('must name options of "goals"')]);
  });
});

describe("isQuestionVisible", () => {
  const followUp = questions[1];
  it("checks multi choice answers", () => {
    expect(isQuestionVisible(followUp, { goals: ["practice"] })).toBe(false);
    expect(
      isQuestionVisible(followUp, { goals: ["practice", "highest_level"] }),
    ).toBe(true);
    expect(isQuestionVisible(followUp, {})).toBe(false);
  });
});

describe("leagueApplicationSheetCells", () => {
  it("writes one cell per question, with labels and blanks", () => {
    expect(leagueApplicationSheetCells(questions, validAnswers())).toEqual([
      "Compete in VESA League; Practice and improve",
      "",
      "Play it out as a duo",
      "",
      "",
      "9 PM Eastern",
    ]);
  });

  it("leaves typed text as is for the sheet repository to escape", () => {
    const cells = leagueApplicationSheetCells(questions, {
      ...validAnswers(),
      gameStartTime: "=1+1",
    });
    expect(cells[5]).toBe("=1+1");
  });
});
