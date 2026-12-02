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
