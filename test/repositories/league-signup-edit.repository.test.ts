import { provideMagickalMock } from "../mocks/magickal-mock";
import { LeagueDbRepository } from "../../src/repositories/league-db.repository";
import { OverstatService } from "../../src/services/overstat";
import { LeagueTeamRoster } from "../../src/models/league-teams";
import { Player } from "../../src/models/Player";
import {
  findSignupRow,
  LeagueSheetRepository,
} from "../../src/repositories/league-sheet.repository";
import {
  MirrorLeagueRepository,
  SignupSheetMirror,
} from "../../src/repositories/mirror-league.repository";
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
  startDate: "2027-01-17T00:00:00Z",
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
  history: {
    source: "team_edit",
    changedBy: { id: player(1).discordId, displayName: "Player 1" },
    before: { teamNoDays: "Sundays" },
    after: { teamNoDays: "Mondays" },
    changedFields: ["teamNoDays"],
    reviewStatusBefore: "pending",
    reviewStatusAfter: "pending",
  },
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
    // The team's own season, found by ID: an approved edit can land after
    // signups close, when no season is "active".
    jest.spyOn(db, "getLeagueSeasons").mockResolvedValue([
      { id: "other-season", signupSheet: { spreadsheetId: "old" } },
      {
        id: "season-uuid",
        signupSheet: {
          id: "s",
          spreadsheetId: "sheet",
          tabName: "Signups",
          rangeStart: "A1",
        },
      },
    ] as Awaited<ReturnType<DB["getLeagueSeasons"]>>);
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
    // Like a new signup (#19): free text is forced to text, choice answers
    // are written as is so the sheet's validation accepts them.
    const answers = cells.slice(4 + 3 * 8 + 1);
    expect(answers).toContain("'9 PM Eastern");
    expect(
      answers.some(
        (cell) => String(cell).startsWith("'") && String(cell).includes("duo"),
      ),
    ).toBe(false);
  });
});

describe("LeagueSheetRepository.syncSignupRow", () => {
  it("rewrites the team's row to match the team as stored", async () => {
    const db = new DbMock();
    jest.spyOn(db, "getLeagueSeasons").mockResolvedValue([
      {
        id: "season-uuid",
        signupSheet: {
          id: "s",
          spreadsheetId: "sheet",
          tabName: "Signups",
          rangeStart: "A1",
        },
      },
    ] as Awaited<ReturnType<DB["getLeagueSeasons"]>>);
    const sheets: jest.Mocked<SheetsClient> = {
      appendRow: jest.fn(),
      getValues: jest
        .fn()
        .mockResolvedValue([["Time", "Team"], row("Night Owls", ids(1, 2, 3))]),
      updateRow: jest.fn(),
      getSheetTitles: jest.fn(),
      canEdit: jest.fn(),
    };
    const answers = { ...validAnswers(), gameStartTime: "Late nights" };

    await new LeagueSheetRepository(db, sheets).syncSignupRow({
      ...previous,
      application: { ...previous.application!, answers },
    });

    const [, range, cells] = sheets.updateRow.mock.calls[0];
    expect(range).toBe("Signups!B2");
    expect(cells[0]).toBe("Night Owls");
    expect(cells[1]).toBe("Sundays");
    expect(cells).toContain(player(3).discordId);
    expect(cells).toContain("'Late nights");
  });
});

describe("SignupSheetMirror", () => {
  it("copies the team as Nhost stores it to the sheet", async () => {
    const primary = new LeagueDataRepositoryMock();
    jest.spyOn(primary, "getTeamSignup").mockResolvedValue(previous);
    const sheet = { syncSignupRow: jest.fn().mockResolvedValue(undefined) };
    const alerts = { warn: jest.fn(), error: jest.fn() };
    await new SignupSheetMirror(primary, sheet, alerts).syncTeam("team-uuid");
    expect(primary.getTeamSignup).toHaveBeenCalledWith("team-uuid");
    expect(sheet.syncSignupRow).toHaveBeenCalledWith(previous);
    expect(alerts.error).not.toHaveBeenCalled();
  });

  it("reports a sheet failure instead of throwing", async () => {
    const primary = new LeagueDataRepositoryMock();
    jest.spyOn(primary, "getTeamSignup").mockResolvedValue(previous);
    const sheet = {
      syncSignupRow: jest.fn().mockRejectedValue(new Error("Sheets down")),
    };
    const alerts = { warn: jest.fn(), error: jest.fn() };
    await expect(
      new SignupSheetMirror(primary, sheet, alerts).syncTeam("team-uuid"),
    ).resolves.toBeUndefined();
    expect(alerts.error).toHaveBeenCalledWith(
      expect.stringContaining("Sheets down"),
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
  const update = (
    db: DbMock,
    answers?: Record<string, string>,
    options?: Parameters<DB["updateLeagueSignup"]>[5],
  ) =>
    DB.prototype.updateLeagueSignup.apply(db, [
      "team-uuid",
      team,
      players,
      "loaded",
      answers,
      options,
    ]);

  afterEach(() => jest.restoreAllMocks());

  const STORED = "2026-12-16T05:00:00.12+00:00";
  /** The updated_at the claim sets, from a mutation's text. */
  const claimStamp = (mutation: string): string =>
    /_set: {updated_at: "([^"]+)"/.exec(mutation)![1];

  it("claims the application first, and changes the rest only under that claim", async () => {
    const db = new DbMock();
    const spy = jest.spyOn(db, "customQuery").mockResolvedValueOnce({
      claim: { affected_rows: 1, returning: [{ updated_at: STORED }] },
    });

    const updatedAt = await update(db, { why: "fun" });
    const stamp = claimStamp(spy.mock.calls[0][0] as string);

    const mutation = spy.mock.calls[0][0] as string;
    expect(mutation.indexOf("claim:")).toBeLessThan(mutation.indexOf("team:"));
    expect(mutation).toContain('updated_at: { _eq: "loaded" }');
    // Any review status can be edited; the review is kept unless reset.
    expect(mutation).not.toContain("review_status");
    expect(mutation).toContain(`updated_at: { _eq: "${stamp}" }`);
    expect(mutation).toContain('answers: {why: "fun"}');
    expect(mutation).toContain('days_unable_to_play: "Mondays"');
    for (const slot of [1, 2, 3]) {
      expect(mutation).toContain(`slot${slot}: update_league_team_players`);
    }
    expect(stamp).toMatch(/^\d{4}-\d\d-\d\dT/);
    // The stored value comes back, as Hasura writes it, not the stamp sent.
    expect(mutation).toMatch(/returning\s*{\s*updated_at\s*}/);
    expect(updatedAt).toBe(STORED);
  });

  it("approves a request first, and applies the change only if that took", async () => {
    const db = new DbMock();
    const spy = jest.spyOn(db, "customQuery").mockResolvedValueOnce({
      claim: { affected_rows: 1, returning: [{ updated_at: STORED }] },
    });
    await update(db, undefined, {
      approveRequest: { id: "req-1", decidedByPlayerId: "admin", note: "ok" },
    });
    const mutation = spy.mock.calls[0][0] as string;
    const stamp = claimStamp(mutation);
    const approve = mutation.indexOf(
      "approve: update_league_signup_edit_requests",
    );
    expect(approve).toBeGreaterThan(-1);
    expect(approve).toBeLessThan(mutation.indexOf("claim:"));
    const approval = mutation.slice(approve, mutation.indexOf("claim:"));
    expect(approval).toContain('status: { _eq: "pending" }');
    expect(approval).toContain('updated_at: { _eq: "loaded" }');
    expect(approval).toContain('status: { _neq: "dropped" }');
    expect(approval).toContain(`decided_at: "${stamp}"`);
    expect(approval).toContain('decided_by_player_id: "admin"');
    expect(approval).toContain('decision_note: "ok"');
    expect(mutation.slice(mutation.indexOf("claim:"))).toContain(
      `league_signup_edit_requests: { id: { _eq: "req-1" }, status: { _eq: "approved" }, decided_at: { _eq: "${stamp}" } }`,
    );
  });

  it("sets the review back to pending when asked", async () => {
    const db = new DbMock();
    const spy = jest.spyOn(db, "customQuery").mockResolvedValueOnce({
      claim: { affected_rows: 1, returning: [{ updated_at: STORED }] },
    });
    await update(db, undefined, { resetReview: true });
    expect(spy.mock.calls[0][0]).toContain('review_status: "pending"');
  });

  it("records history under the claim, and deletes it again if the claim didn't take", async () => {
    const db = new DbMock();
    const spy = jest.spyOn(db, "customQuery").mockResolvedValueOnce({
      claim: { affected_rows: 1, returning: [{ updated_at: STORED }] },
    });
    await DB.prototype.updateLeagueSignup.apply(db, [
      "team-uuid",
      team,
      players,
      "loaded",
      undefined,
      {
        history: {
          changedByPlayerId: "p1",
          source: "team_edit",
          requestId: null,
          approvedByPlayerId: null,
          before: { teamNoDays: "Sundays" },
          after: { teamNoDays: "Mondays" },
          changedFields: ["teamNoDays"],
          reviewStatusBefore: "accepted",
          reviewStatusAfter: "pending",
        },
      },
    ]);
    const mutation = spy.mock.calls[0][0] as string;
    const stamp = claimStamp(mutation);
    const claim = mutation.indexOf("claim:");
    const history = mutation.indexOf(
      "history: insert_league_team_signup_history_one",
    );
    const unclaimed = mutation.indexOf(
      "unclaimed: delete_league_team_signup_history",
    );
    expect(claim).toBeLessThan(history);
    expect(history).toBeLessThan(unclaimed);
    expect(mutation).toContain(`application_updated_at: "${stamp}"`);
    expect(mutation).toContain('changed_fields: ["teamNoDays"]');
    // The database makes the row's ID, so it's found again by the claim's stamp.
    expect(mutation.slice(history, unclaimed)).not.toMatch(/object: \{\s*id:/);
    expect(mutation.slice(unclaimed)).toContain(
      `application_updated_at: { _eq: "${stamp}" }`,
    );
    expect(mutation.slice(unclaimed)).toContain(
      `_not: { league_team: { application: { updated_at: { _eq: "${stamp}" } } } }`,
    );
  });

  it("returns null when the claim matched nothing", async () => {
    const db = new DbMock();
    jest
      .spyOn(db, "customQuery")
      .mockResolvedValueOnce({ claim: { affected_rows: 0, returning: [] } });
    await expect(update(db)).resolves.toBeNull();
  });
});

describe("LeagueDbRepository.updateSignup", () => {
  afterEach(() => jest.restoreAllMocks());

  const setUp = (rosters: LeagueTeamRoster[]) => {
    const db = new DbMock();
    jest
      .spyOn(db, "insertPlayers")
      .mockResolvedValue([1, 2, 4].map((n) => ({ id: `p${n}` })) as Player[]);
    jest.spyOn(db, "getLeagueTeamRosters").mockResolvedValue(rosters);
    const save = jest
      .spyOn(db, "updateLeagueSignup")
      .mockResolvedValue("stored");
    const repo = new LeagueDbRepository(
      db,
      provideMagickalMock(OverstatService),
    );
    return { repo, save };
  };
  const hawks = (...n: number[]): LeagueTeamRoster => ({
    teamId: "hawks",
    teamName: "Hawks",
    reviewStatus: "accepted",
    players: ids(...n).map((discordId) => ({ discordId, name: null })),
  });

  it("refuses the same three players as another active team, before writing", async () => {
    const { repo, save } = setUp([hawks(4, 1, 2)]);
    await expect(repo.updateSignup(editData)).rejects.toThrow(
      "Hawks already has the same three players this season.",
    );
    expect(save).not.toHaveBeenCalled();
  });

  it("saves a player who's on another team, and ignores the team's own row", async () => {
    const { repo, save } = setUp([
      hawks(4, 5, 6),
      { ...hawks(1, 2, 4), teamId: "team-uuid" },
    ]);
    await expect(repo.updateSignup(editData)).resolves.toEqual({
      updatedAt: "stored",
    });
    expect(save).toHaveBeenCalledTimes(1);
  });
});

describe("DB signup edit requests", () => {
  afterEach(() => jest.restoreAllMocks());

  it("replaces the team's pending request with the new one in one mutation", async () => {
    const db = new DbMock();
    const spy = jest.spyOn(db, "customQuery").mockResolvedValueOnce({
      insert_league_signup_edit_requests_one: { id: "req-1" },
    });
    const id = await DB.prototype.insertLeagueSignupEditRequest.apply(db, [
      {
        teamId: "team-uuid",
        requestedByPlayerId: "p1",
        previous: { teamName: "Night Hawks" },
        proposed: { teamName: "Night Owls" },
        baseUpdatedAt: "loaded",
      },
    ]);
    expect(id).toBe("req-1");
    const mutation = spy.mock.calls[0][0] as string;
    expect(mutation.indexOf("replace:")).toBeLessThan(
      mutation.indexOf("insert_league_signup_edit_requests_one"),
    );
    expect(mutation).toContain('status: "replaced"');
    expect(mutation).toContain('previous: {teamName: "Night Hawks"}');
    expect(mutation).toContain('proposed: {teamName: "Night Owls"}');
    expect(mutation).toContain('base_updated_at: "loaded"');
  });

  it("changes a request's status only from the expected one", async () => {
    const db = new DbMock();
    const spy = jest.spyOn(db, "customQuery").mockResolvedValueOnce({
      update_league_signup_edit_requests: { affected_rows: 0 },
    });
    const changed = await DB.prototype.setLeagueSignupEditRequestStatus.apply(
      db,
      [
        "req-1",
        "pending",
        "denied",
        { decidedByPlayerId: "admin", note: "no" },
      ],
    );
    expect(changed).toBe(false);
    const mutation = spy.mock.calls[0][0] as string;
    expect(mutation).toContain('status: { _eq: "pending" }');
    expect(mutation).toContain('status: "denied"');
    expect(mutation).toContain('decision_note: "no"');
  });
});
