import {
  findSignupRow,
  LeagueSheetRepository,
} from "../../src/repositories/league-sheet.repository";
import { MirrorLeagueRepository } from "../../src/repositories/mirror-league.repository";
import {
  SignupEditData,
  StoredTeamSignup,
} from "../../src/repositories/league-data.repository";
import { SheetsClient } from "../../src/google/sheets-client";
import { DB } from "../../src/db/db";
import {
  PlayerRank,
  Platform,
  SheetsPlayer,
  VesaDivision,
} from "../../src/models/league-models";
import {
  applicationForm,
  validAnswers,
} from "../mocks/league-application-form.mock";
import { DbMock } from "../mocks/db.mock";
import { LeagueDataRepositoryMock } from "../mocks/league-data.repository.mock";
import { LeagueTeamPlayerInsert } from "../../src/db/table.interfaces";

const player = (n: number): SheetsPlayer => ({
  name: `Player ${n}`,
  discordId: `${n}00000000000000000`,
  elo: undefined,
  rank: PlayerRank.Gold,
  previous_season_vesa_division: VesaDivision.None,
  platform: Platform.pc,
});

const previous: StoredTeamSignup = {
  teamId: "team-uuid",
  seasonId: "season-uuid",
  teamName: "Night Owls",
  teamNoDays: "Sundays",
  teamCompKnowledge: "Lots",
  additionalComments: "",
  status: "pending",
  signupEndDate: "2027-01-10T00:00:00Z",
  signupPrioEndDate: "2027-01-03T00:00:00Z",
  players: [player(1), player(2), player(3)],
  application: {
    form: applicationForm(),
    answers: validAnswers(),
    updatedAt: "loaded",
    reviewStatus: "pending",
  },
};

const editData: SignupEditData = {
  previous,
  teamName: "Night Owls",
  teamNoDays: "Mondays",
  teamCompKnowledge: "Lots",
  player1: player(1),
  player2: player(2),
  player3: player(4),
  additionalComments: "",
  answers: validAnswers(),
  loadedUpdatedAt: "loaded",
};

/** A signup row: A time, B name, then filler up to the three Discord ID cells. */
const row = (name: string, ids: string[]): string[] => {
  const cells = Array<string>(30).fill("");
  cells[1] = name;
  ids.forEach((id, i) => (cells[5 + i * 8 + 1] = id));
  return cells;
};
const ids = (...n: number[]) => n.map((i) => player(i).discordId);

describe("findSignupRow", () => {
  it("finds the only row with the team's name (1-based)", () => {
    const rows = [
      ["Time", "Team"],
      row("Other", ids(5, 6, 7)),
      row("Night Owls ", ["x"]),
    ];
    expect(findSignupRow(rows, previous)).toBe(3);
  });

  it("tells same-named teams apart by their Discord IDs", () => {
    const rows = [
      row("Night Owls", ids(5, 6, 7)),
      row("Night Owls", ids(3, 1, 2)),
    ];
    expect(findSignupRow(rows, previous)).toBe(2);
  });

  it("throws when no row, or more than one, matches", () => {
    expect(() => findSignupRow([row("Other", ids(1, 2, 3))], previous)).toThrow(
      /no signup rows/,
    );
    expect(() =>
      findSignupRow(
        [row("Night Owls", ids(1, 2, 3)), row("Night Owls", ids(1, 2, 3))],
        previous,
      ),
    ).toThrow(/2 signup rows/);
  });
});

describe("LeagueSheetRepository.updateSignup", () => {
  it("rewrites the team's row from column B, keeping the submission time", async () => {
    const db = new DbMock();
    jest.spyOn(db, "getActiveLeagueSeason").mockResolvedValue({
      signupSheet: {
        spreadsheetId: "sheet",
        tabName: "Signups",
        rangeStart: "A1",
      },
    } as Awaited<ReturnType<DB["getActiveLeagueSeason"]>>);
    const sheets: jest.Mocked<SheetsClient> = {
      appendRow: jest.fn(),
      getValues: jest
        .fn()
        .mockResolvedValue([["Time", "Team"], row("Night Owls", ids(1, 2, 3))]),
      updateRow: jest.fn(),
      getSheetTitles: jest.fn(),
      canEdit: jest.fn(),
    };

    await new LeagueSheetRepository(db, sheets).updateSignup(editData);

    expect(sheets.getValues).toHaveBeenCalledWith("sheet", "Signups!A1:AD");
    const [id, range, cells] = sheets.updateRow.mock.calls[0];
    expect(id).toBe("sheet");
    expect(range).toBe("Signups!B2");
    expect(cells[0]).toBe("Night Owls");
    expect(cells[1]).toBe("Mondays");
    expect(cells).toContain(player(4).discordId);
    expect(cells).not.toContain(player(3).discordId);
    // Answers follow the comments, as on a new signup.
    expect(cells.length).toBe(
      4 + 3 * 8 + 1 + applicationForm().questions.length,
    );
  });
});

describe("MirrorLeagueRepository.updateSignup", () => {
  it("mirrors an edit Nhost made", async () => {
    const primary = new LeagueDataRepositoryMock();
    const shadow = new LeagueDataRepositoryMock();
    const shadowSpy = jest.spyOn(shadow, "updateSignup");
    const mirror = new MirrorLeagueRepository(primary, shadow, {
      error: jest.fn(),
    } as never);

    await expect(mirror.updateSignup(editData)).resolves.toEqual(
      primary.updateSignupResponse,
    );
    expect(shadowSpy).toHaveBeenCalledWith(editData);
  });

  it("doesn't touch the sheet when Nhost changed nothing", async () => {
    const primary = new LeagueDataRepositoryMock();
    primary.updateSignupResponse = { updatedAt: null };
    const shadow = new LeagueDataRepositoryMock();
    const shadowSpy = jest.spyOn(shadow, "updateSignup");
    const mirror = new MirrorLeagueRepository(primary, shadow, {
      error: jest.fn(),
    } as never);

    await expect(mirror.updateSignup(editData)).resolves.toEqual({
      updatedAt: null,
    });
    expect(shadowSpy).not.toHaveBeenCalled();
  });
});

describe("DB.updateLeagueSignup", () => {
  const players = [1, 2, 3].map((slot) => ({
    playerId: `p${slot}`,
    slot,
    apexRank: "Gold",
    platform: "pc",
    prevSeasonDivision: "None",
    prevSeasonTeamName: null,
    elo: null,
  })) as LeagueTeamPlayerInsert[];
  const team = {
    teamName: "Night Owls",
    daysUnableToPlay: "Mondays",
    compKnowledge: "Lots",
    additionalComments: null,
  };
  const update = (db: DbMock, answers?: Record<string, string>) =>
    DB.prototype.updateLeagueSignup.apply(db, [
      "team-uuid",
      "season-uuid",
      team,
      players,
      "loaded",
      answers,
    ]);

  afterEach(() => jest.restoreAllMocks());

  it("claims the application first, and changes the rest only under that claim", async () => {
    const db = new DbMock();
    const spy = jest
      .spyOn(db, "customQuery")
      .mockResolvedValueOnce({ league_team_players: [] })
      .mockResolvedValueOnce({ claim: { affected_rows: 1 } });

    const stamp = await update(db, { why: "fun" });

    const check = spy.mock.calls[0][0] as string;
    expect(check).toContain('id: { _neq: "team-uuid" }');
    const mutation = spy.mock.calls[1][0] as string;
    expect(mutation.indexOf("claim:")).toBeLessThan(mutation.indexOf("team:"));
    expect(mutation).toContain('updated_at: { _eq: "loaded" }');
    expect(mutation).toContain('review_status: { _eq: "pending" }');
    expect(mutation).toContain(`updated_at: { _eq: "${stamp}" }`);
    expect(mutation).toContain('answers: {why: "fun"}');
    expect(mutation).toContain('days_unable_to_play: "Mondays"');
    for (const slot of [1, 2, 3]) {
      expect(mutation).toContain(`slot${slot}: update_league_team_players`);
    }
    expect(stamp).toMatch(/^\d{4}-\d\d-\d\dT/);
  });

  it("returns null when the claim matched nothing", async () => {
    const db = new DbMock();
    jest
      .spyOn(db, "customQuery")
      .mockResolvedValueOnce({ league_team_players: [] })
      .mockResolvedValueOnce({ claim: { affected_rows: 0 } });
    await expect(update(db)).resolves.toBeNull();
  });

  it("refuses players already on another team, before writing", async () => {
    const db = new DbMock();
    const spy = jest.spyOn(db, "customQuery").mockResolvedValueOnce({
      league_team_players: [
        {
          player: { display_name: "Ace" },
          league_team: { team_name: "Hawks" },
        },
      ],
    });
    await expect(update(db)).rejects.toThrow(
      "Ace is already on Hawks this season.",
    );
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
