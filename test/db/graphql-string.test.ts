import {
  ArgumentNode,
  ObjectFieldNode,
  ObjectValueNode,
  OperationDefinitionNode,
  FieldNode,
  ListValueNode,
  StringValueNode,
  parse,
} from "graphql";
import { matchDay, usualSchedule } from "../mocks/league-season.mock";
import { numberMatchDays } from "../../src/services/league-schedule-rules";
import { gqlString } from "../../src/db/graphql-string";
import { NhostDb } from "../../src/db/nhost.db";

let lastQuery = "";
let mockResponse: object = {};

jest.mock("@nhost/nhost-js", () => ({
  NhostClient: jest.fn().mockImplementation(() => ({
    graphql: {
      request: (query: string) => {
        lastQuery = query;
        return Promise.resolve(mockResponse);
      },
    },
  })),
}));

// Payloads that close the string literal and try to add fields or nested
// inserts to an admin-secret mutation.
const PAYLOADS = [
  'Team "Quotes"',
  'x", status: "approved',
  'x" } , { team_name: "second row',
  "back\\slash\\",
  "new\nline\ttab",
  'x\\", status: "approved',
  "emoji 🎯 and unicode ü",
];

function firstField(query: string): FieldNode {
  const op = parse(query).definitions[0] as OperationDefinitionNode;
  return op.selectionSet.selections[0] as FieldNode;
}

function argument(field: FieldNode, name: string): ArgumentNode {
  const arg = field.arguments?.find((a) => a.name.value === name);
  if (!arg) throw new Error(`missing argument ${name}`);
  return arg;
}

function objectFields(value: ObjectValueNode): Record<string, string> {
  return Object.fromEntries(
    value.fields.map((f: ObjectFieldNode) => [
      f.name.value,
      (f.value as StringValueNode).value,
    ]),
  );
}

describe("gqlString", () => {
  it.each(PAYLOADS)("round-trips %j as a single GraphQL string", (payload) => {
    const query = `query { t(where: { name: { _eq: ${gqlString(payload)} } }) { id } }`;
    const where = argument(firstField(query), "where").value as ObjectValueNode;
    const nameFilter = where.fields[0].value as ObjectValueNode;
    expect(nameFilter.fields).toHaveLength(1);
    expect((nameFilter.fields[0].value as StringValueNode).value).toBe(payload);
  });

  it("renders plain strings exactly as before", () => {
    expect(gqlString("244307424838811648")).toBe('"244307424838811648"');
  });

  it("renders dates as ISO strings", () => {
    expect(gqlString(new Date("2026-12-13T05:00:00Z"))).toBe(
      '"2026-12-13T05:00:00.000Z"',
    );
  });
});

describe("NhostDb queries resist injection", () => {
  const db = new NhostDb("secret", "region", "subdomain");

  it.each(PAYLOADS)("post() keeps %j inside team_name", async (payload) => {
    mockResponse = {
      data: { insert_league_teams: { returning: [{ id: "1" }] } },
    };
    await db.post("league_teams", [
      { team_name: payload, additional_comments: payload },
    ]);

    const objects = argument(firstField(lastQuery), "objects")
      .value as ListValueNode;
    expect(objects.values).toHaveLength(1);
    expect(objectFields(objects.values[0] as ObjectValueNode)).toEqual({
      team_name: payload,
      additional_comments: payload,
    });
  });

  it.each(PAYLOADS)("get() keeps %j inside the filter", async (payload) => {
    mockResponse = { data: { league_teams: [] } };
    await db.get(
      "league_teams" as never,
      { fieldName: "team_name", comparator: "eq", value: payload },
      ["id"],
    );

    const where = argument(firstField(lastQuery), "where")
      .value as ObjectValueNode;
    expect(where.fields.map((f) => f.name.value)).toEqual(["team_name"]);
    const eq = (where.fields[0].value as ObjectValueNode).fields[0];
    expect((eq.value as StringValueNode).value).toBe(payload);
  });

  it("insertPlayers() keeps a hostile display name inside display_name", async () => {
    const payload = 'Name", discord_id: "999';
    const seen: string[] = [];
    const db2 = new NhostDb("secret", "region", "subdomain");
    mockResponse = { data: { players: [], insert_players: { returning: [] } } };
    const spy = jest.spyOn(db2, "customQuery").mockImplementation(async (q) => {
      seen.push(q);
      return { players: [], insert_players: { returning: [] } };
    });

    await db2
      .insertPlayers([{ discordId: "123", displayName: payload }])
      .catch(() => undefined);
    seen.push(lastQuery);
    spy.mockRestore();

    const withName = seen.filter((q) => q.includes("display_name"));
    expect(withName.length).toBeGreaterThan(0);
    for (const query of withName) {
      expect(() => parse(query)).not.toThrow();
      expect(query).toContain(JSON.stringify(payload));
      expect(query).not.toContain('discord_id: "999');
    }
  });
});

describe("league season queries", () => {
  const db = new NhostDb("secret", "region", "subdomain");
  const sheet = (name: string) => ({
    name,
    spreadsheetId: `id-${name}`,
    tabName: "Discord Submittals",
    rangeStart: "A1",
  });

  it("insertLeagueSeason sends one nested insert with all four sheets", async () => {
    mockResponse = { data: { insert_league_seasons_one: { id: "s16" } } };
    const id = await db.insertLeagueSeason({
      name: 'S16", start_date: "1999',
      signupStartDate: new Date("2026-12-13T05:00:00Z"),
      signupPrioEndDate: new Date("2026-12-27T05:00:00Z"),
      signupEndDate: new Date("2026-12-28T05:00:00Z"),
      startDate: new Date("2027-01-04T05:00:00Z"),
      endDate: new Date("2027-03-05T13:00:00Z"),
      rules: { rosterChangeLimit: 2, reviewCutoff: "19:00" },
      schedule: numberMatchDays(usualSchedule("2027-01-04T17:00:00Z")),
      signupSheet: sheet("signup"),
      subSheet: sheet("sub"),
      rosterChangeSheet: sheet("roster change"),
      rosterSheet: sheet("roster"),
    });

    expect(id).toBe("s16");
    const field = firstField(lastQuery);
    expect(field.name.value).toBe("insert_league_seasons_one");
    const object = argument(field, "object").value as ObjectValueNode;
    expect(object.fields.map((f) => f.name.value)).toEqual([
      "name",
      "signup_start_date",
      "signup_prio_end_date",
      "signup_end_date",
      "start_date",
      "end_date",
      "roster_change_limit",
      "review_cutoff",
      "match_days",
      "application_form_id",
      "signup_sheet",
      "sub_sheet",
      "roster_change_sheet",
      "roster_sheet",
    ]);
    expect((object.fields[0].value as StringValueNode).value).toBe(
      'S16", start_date: "1999',
    );
    expect(object.fields[9].value.kind).toBe("NullValue");
    const rosterChange = object.fields[12].value as ObjectValueNode;
    const data = rosterChange.fields[0].value as ObjectValueNode;
    expect(objectFields(data)).toEqual({
      name: "roster change",
      sheet_id: "id-roster change",
      tab_name: "Discord Submittals",
      range_start: "A1",
    });
  });

  it("getLeagueSeasons maps rows with their sheet row ids", async () => {
    const row = {
      id: "row-1",
      sheet_id: "x",
      tab_name: "t",
      range_start: "A1",
    };
    mockResponse = {
      data: {
        league_seasons: [
          {
            id: "s15",
            name: "S15",
            signup_start_date: "2026-07-22T04:00:00+00:00",
            signup_prio_end_date: "2026-08-05T04:00:00+00:00",
            signup_end_date: "2026-08-06T04:00:00+00:00",
            start_date: "2026-08-10T04:00:00+00:00",
            end_date: "2026-10-09T12:00:00+00:00",
            roster_change_limit: 3,
            review_cutoff: "19:00:00",
            match_days: [
              { id: "mp", type: "match_point", number: 1, starts: [] },
              { id: "w2", type: "regular", number: 2, starts: [] },
              {
                id: "w1",
                type: "regular",
                number: 1,
                starts: [{ division: "Division1", starts_at: "x" }],
              },
              { id: "p1", type: "placement", number: 1, starts: [] },
            ],
            application_form_id: "form-1",
            signup_sheet: row,
            sub_sheet: row,
            roster_change_sheet: row,
            roster_sheet: { ...row, id: "row-4" },
          },
        ],
      },
    };
    const [season] = await db.getLeagueSeasons();
    expect(() => parse(lastQuery)).not.toThrow();
    expect(season).toMatchObject({
      id: "s15",
      name: "S15",
      signupEndDate: "2026-08-06T04:00:00+00:00",
      signupSheet: {
        id: "row-1",
        spreadsheetId: "x",
        tabName: "t",
        rangeStart: "A1",
      },
      rosterSheet: { id: "row-4" },
      applicationFormId: "form-1",
      rules: { rosterChangeLimit: 3, reviewCutoff: "19:00" },
    });
    expect(season.schedule.map((day) => day.id)).toEqual([
      "p1",
      "w1",
      "w2",
      "mp",
    ]);
    expect(season.schedule[1].startTimes).toEqual({ Division1: "x" });
  });

  it("updateLeagueSeason changes the season and its sheet rows in one mutation", async () => {
    mockResponse = {
      data: { season: { id: "s15" }, sheet0: { id: "row-1" } },
    };
    await db.updateLeagueSeason("s15", {
      name: 'S15", start_date: "1999',
      dates: { signupEndDate: new Date("2026-08-09T04:00:00Z") },
      applicationFormId: null,
      sheets: [
        {
          id: "row-1",
          name: "S15 signup sheet",
          spreadsheetId: "new",
          tabName: "Discord Submittals",
          rangeStart: "A1",
        },
      ],
    });
    const op = parse(lastQuery).definitions[0] as OperationDefinitionNode;
    expect(op.operation).toBe("mutation");
    const [season, sheet] = op.selectionSet.selections as FieldNode[];
    expect(season.name.value).toBe("update_league_seasons_by_pk");
    const seasonSet = argument(season, "_set").value as ObjectValueNode;
    expect(seasonSet.fields.map((f) => f.name.value)).toEqual([
      "name",
      "signup_end_date",
      "application_form_id",
    ]);
    expect((seasonSet.fields[0].value as StringValueNode).value).toBe(
      'S15", start_date: "1999',
    );
    expect(seasonSet.fields[2].value.kind).toBe("NullValue");
    expect(sheet.name.value).toBe("update_google_sheets_by_pk");
    expect(
      objectFields(argument(sheet, "_set").value as ObjectValueNode),
    ).toEqual({
      name: "S15 signup sheet",
      sheet_id: "new",
      tab_name: "Discord Submittals",
      range_start: "A1",
    });
  });

  it("updateLeagueSeason removes, changes and adds match days", async () => {
    mockResponse = {
      data: {
        removedDay0: { id: "gone" },
        day0: { id: "w2" },
        newDay1: { id: "from-nhost" },
      },
    };
    const FIRST = "2026-08-10T16:00:00Z";
    const saved = await db.updateLeagueSeason("s15", {
      rules: { rosterChangeLimit: 0, reviewCutoff: "18:30" },
      schedule: {
        removeIds: ["gone"],
        save: [
          { ...matchDay("regular", FIRST, 14, "w2"), id: "w2", number: 1 },
          { ...matchDay("match_point", FIRST, 21), number: 1 },
        ],
      },
    });
    const op = parse(lastQuery).definitions[0] as OperationDefinitionNode;
    const fields = op.selectionSet.selections as FieldNode[];
    expect(fields.map((f) => f.name.value)).toEqual([
      "update_league_seasons_by_pk",
      "delete_league_match_days_by_pk",
      "update_league_match_days_by_pk",
      "insert_league_match_day_starts",
      "insert_league_match_days_one",
    ]);
    expect(saved).toEqual({ newMatchDayIds: ["from-nhost"] });
    expect(lastQuery).toContain("roster_change_limit: 0");
    expect(lastQuery).toContain('review_cutoff: "18:30"');
  });

  it("updateLeagueSeason throws when a row is missing", async () => {
    mockResponse = { data: { season: null } };
    await expect(
      db.updateLeagueSeason("gone", { name: "S15" }),
    ).rejects.toThrow("found no row for: season");
  });

  it("updateLeagueSeason sends nothing when there is nothing to change", async () => {
    lastQuery = "";
    await db.updateLeagueSeason("s15", {});
    expect(lastQuery).toBe("");
  });
});
