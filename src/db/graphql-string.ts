/**
 * Renders a value as a GraphQL string literal, with quotes, backslashes and
 * control characters escaped. JSON string syntax is a subset of GraphQL's, so
 * JSON.stringify produces a valid, injection-safe literal.
 *
 * Every value interpolated into a query string must go through this: these
 * queries run with the Hasura admin secret, so an unescaped `"` in a team or
 * display name could rewrite the query (see migration plan §5).
 */
export function gqlString(value: string | number | Date): string {
  return JSON.stringify(
    value instanceof Date ? value.toISOString() : String(value),
  );
}
