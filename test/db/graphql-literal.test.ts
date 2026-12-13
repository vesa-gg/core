import { gqlLiteral } from "../../src/db/graphql-literal";

describe("gqlLiteral", () => {
  it("escapes quotes, backslashes and newlines in strings", () => {
    expect(gqlLiteral('a"b\\c\nd')).toBe('"a\\"b\\\\c\\nd"');
  });

  it("cannot be broken out of by a crafted string", () => {
    const attack = '" }) { delete_players(where: {}) { affected_rows } } #';
    const literal = gqlLiteral(attack);
    expect(JSON.parse(literal)).toBe(attack);
  });

  it("renders null, numbers, booleans, arrays and objects", () => {
    expect(gqlLiteral(null)).toBe("null");
    expect(gqlLiteral(3)).toBe("3");
    expect(gqlLiteral(true)).toBe("true");
    expect(gqlLiteral({ goals: ["kp", "practice"], why: "fun" })).toBe(
      '{goals: ["kp", "practice"], why: "fun"}',
    );
  });

  it("rejects object keys that are not plain names", () => {
    expect(() => gqlLiteral({ "a b": "x" })).toThrow(
      "Invalid GraphQL object key",
    );
    expect(() => gqlLiteral({ 'a"': "x" })).toThrow(
      "Invalid GraphQL object key",
    );
  });

  it("rejects non-finite numbers", () => {
    expect(() => gqlLiteral(NaN)).toThrow();
  });
});
