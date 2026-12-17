/**
 * Whether two timestamps name the same instant, however they're written:
 * Hasura returns "2026-12-16T05:00:00.12+00:00" for what JavaScript writes
 * as "2026-12-16T05:00:00.120Z". Use it for optimistic-concurrency checks
 * instead of comparing the strings. False if either doesn't parse.
 */
export function sameInstant(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  if (a == null || b == null) {
    return false;
  }
  const left = Date.parse(a);
  return !Number.isNaN(left) && left === Date.parse(b);
}
