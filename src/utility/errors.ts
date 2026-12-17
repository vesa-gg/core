// Formats an error for an alert, following its `cause` chain. Node's fetch
// (undici) throws a bare "TypeError: fetch failed" and puts the real reason,
// such as a timeout, DNS failure or connection reset, on `cause`, so `${e}`
// alone drops the part that says what went wrong.
export function describeError(error: unknown, maxDepth = 4): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < maxDepth && current != null; depth++) {
    parts.push(formatOne(current));
    current = (current as { cause?: unknown }).cause;
  }
  return parts.join(" <- caused by: ");
}

function formatOne(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    const codeSuffix = typeof code === "string" ? ` [${code}]` : "";
    return `${error.name}${codeSuffix}: ${error.message}`;
  }
  if (typeof error === "object") {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string") {
      return code;
    }
  }
  return String(error);
}
