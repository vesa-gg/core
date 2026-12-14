/**
 * Renders a value as a GraphQL input literal with every string escaped.
 * JSON string syntax is a subset of GraphQL's, so JSON.stringify produces a
 * safe string literal. Objects become GraphQL input objects (for jsonb
 * columns); their keys must be plain names, since GraphQL keys can't be quoted.
 */
export type GqlInput =
  string | number | boolean | null | GqlInput[] | { [key: string]: GqlInput };

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function gqlLiteral(value: GqlInput): string {
  if (value === null) {
    return "null";
  }
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error(`Cannot write ${value} to GraphQL`);
    }
    return String(value);
  }
  if (typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(gqlLiteral).join(", ")}]`;
  }
  const fields = Object.entries(value).map(([key, field]) => {
    if (!NAME.test(key)) {
      throw new Error(`Invalid GraphQL object key: ${JSON.stringify(key)}`);
    }
    return `${key}: ${gqlLiteral(field)}`;
  });
  return `{${fields.join(", ")}}`;
}
