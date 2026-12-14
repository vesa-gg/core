import { commit, HubApiError } from "@huggingface/hub";
import { OverstatTournamentResponse } from "../models/overstatModels";
import { Agent, fetch as undiciFetch } from "undici";

// Custom agent: a longer connect timeout than undici's 10s default. Each
// try is also capped by `attemptTimeoutMs` below, and the caller passes an
// overall deadline, so a stalled Hub can't hold an upload for long.
const dispatcher = new Agent({
  connect: { timeout: 30_000 },
  headersTimeout: 300_000,
});

export class UploadTimeLimitError extends Error {
  name = "TimeoutError";
  constructor(
    message: string,
    public cause?: unknown,
  ) {
    super(message);
  }
}

export interface UploadRetryOptions {
  // total tries, including the first
  attempts: number;
  // longest one try may take before it is aborted and retried
  attemptTimeoutMs: number;
  // wait before the second try; doubles for each try after it
  baseDelayMs: number;
  // wait after a 429 instead, also doubling; rate limits last longer
  rateLimitDelayMs: number;
  // resolves after `ms`, or rejects as soon as `signal` aborts
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
}

const abortableSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });

const defaultRetryOptions: UploadRetryOptions = {
  attempts: 3,
  attemptTimeoutMs: 90_000,
  baseDelayMs: 2_000,
  rateLimitDelayMs: 30_000,
  sleep: abortableSleep,
};

// Worth another try: a network failure (fetch throws a TypeError with the
// reason on `cause`), a try we timed out, a commit conflict (409/412, which
// a slow earlier try still landing could cause), a rate limit or a Hub
// server error. Anything else, such as a bad or malformed token (the hub
// library throws a TypeError without a cause for that) or a rejected file,
// would fail again the same way.
export function isRetryableUploadError(error: unknown): boolean {
  if (error instanceof HubApiError) {
    return (
      [409, 412, 429].includes(error.statusCode) || error.statusCode >= 500
    );
  }
  if (error instanceof Error && error.name === "TimeoutError") {
    return true;
  }
  return (
    error instanceof TypeError &&
    (error as { cause?: unknown }).cause !== undefined
  );
}

// Typed as `typeof fetch` (the global fetch signature `@huggingface/hub`
// expects) rather than undici's own exported types — undici and the
// ambient global fetch types ship their own separate `Request`/`Response`
// declarations that don't structurally match, so pinning to undici's types
// here caused a mismatch when this got passed to `commit()`.
const customFetch: typeof fetch = (url, init) => {
  return undiciFetch(url as Parameters<typeof undiciFetch>[0], {
    ...(init as Parameters<typeof undiciFetch>[1] | undefined),
    dispatcher,
  }) as unknown as Promise<Response>;
};

export class HuggingFaceService {
  private retry: UploadRetryOptions;

  constructor(
    private hfToken: string,
    retryOptions: Partial<UploadRetryOptions> = {},
  ) {
    // `??` per field, so an explicit `undefined` can't wipe out a default
    this.retry = {
      attempts: retryOptions.attempts ?? defaultRetryOptions.attempts,
      attemptTimeoutMs:
        retryOptions.attemptTimeoutMs ?? defaultRetryOptions.attemptTimeoutMs,
      baseDelayMs: retryOptions.baseDelayMs ?? defaultRetryOptions.baseDelayMs,
      rateLimitDelayMs:
        retryOptions.rateLimitDelayMs ?? defaultRetryOptions.rateLimitDelayMs,
      sleep: retryOptions.sleep ?? defaultRetryOptions.sleep,
    };
  }

  // Retries transient failures and throws the last error if every try fails,
  // or as soon as `deadline` aborts. Returns the file url on success.
  async uploadOverstatJson(
    overstatId: string,
    dateTime: Date,
    stats: OverstatTournamentResponse,
    deadline?: AbortSignal,
  ): Promise<string> {
    const repoId = "VESA-apex/apex-scrims";

    const dateString = dateTime
      .toISOString()
      .split("T")[0]
      .replace("-", "_")
      .replace("-", "_");
    const filePath = `scrims_${dateString}_id_${overstatId}.json`;

    const contentString = JSON.stringify(stats, null, 2);

    const commitParams = {
      credentials: {
        accessToken: this.hfToken,
      },
      repo: {
        type: "dataset",
        name: repoId,
      },
      title: `Upload stats for scrim ${overstatId}. ${dateString}`,
      operations: [
        {
          operation: "addOrUpdate",
          path: filePath,
          content: new Blob([contentString]),
        },
      ],
      fetch: customFetch,
    } satisfies Parameters<typeof commit>[0];

    // Re-committing the same file is harmless: if a try that "failed" had
    // actually landed, the retry just writes the same content again.
    for (let attempt = 1; ; attempt++) {
      // The hub library only reacts to an abort that happens during the
      // call, so a deadline that has already passed is checked here.
      if (deadline?.aborted) {
        throw new UploadTimeLimitError(
          "upload time limit reached before the commit started",
          deadline.reason,
        );
      }
      const attemptTimeout = AbortSignal.timeout(this.retry.attemptTimeoutMs);
      const abortSignal = deadline
        ? AbortSignal.any([deadline, attemptTimeout])
        : attemptTimeout;
      try {
        await commit({ ...commitParams, abortSignal });
        break;
      } catch (caught) {
        // The hub library re-raises an abort as a bare AbortError, so say
        // which limit stopped it.
        let e = caught;
        if (deadline?.aborted) {
          throw new UploadTimeLimitError(
            "upload time limit reached before the commit finished",
            caught,
          );
        }
        if (attemptTimeout.aborted) {
          e = new UploadTimeLimitError(
            `commit did not finish within ${this.retry.attemptTimeoutMs / 1000}s`,
            caught,
          );
        }
        if (attempt >= this.retry.attempts || !isRetryableUploadError(e)) {
          throw e;
        }
        const isRateLimit = e instanceof HubApiError && e.statusCode === 429;
        const delay =
          (isRateLimit ? this.retry.rateLimitDelayMs : this.retry.baseDelayMs) *
          2 ** (attempt - 1);
        try {
          await this.retry.sleep(delay, deadline);
        } catch {
          // the deadline passed while waiting: report the try that failed
          throw e;
        }
      }
    }

    return `https://huggingface.co/datasets/${repoId}/blob/main/${filePath}`;
  }
}
