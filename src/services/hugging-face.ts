import { commit, HubApiError } from "@huggingface/hub";
import { OverstatTournamentResponse } from "../models/overstatModels";
import { Agent, fetch as undiciFetch } from "undici";

// Custom agent: a longer connect timeout than undici's 10s default.
// headersTimeout stays at undici's 300s default on purpose: a commit to the
// dataset can take more than 30s to answer, and a 30s headersTimeout made
// those uploads fail with "TypeError: fetch failed". Don't lower it; each
// try is already capped by `attemptTimeoutMs` below, and the caller passes
// an overall deadline, so a stalled Hub can't hold an upload for long.
const dispatcher = new Agent({
  connect: { timeout: 30_000 },
  headersTimeout: 300_000,
});

export interface ScrimUpload {
  overstatId: string;
  dateTime: Date;
  stats: OverstatTournamentResponse;
}

export type UploadResult =
  { overstatId: string; url: string } | { overstatId: string; error: unknown };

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
  // total tries per lobby, including the first
  attempts: number;
  // longest one try may take before it is aborted and retried
  attemptTimeoutMs: number;
  // wait before the second pass; doubles for each pass after it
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

  // Uploads one lobby's stats, retrying transient failures. Throws the last
  // error if every try fails, or once `deadline` aborts. Returns the file url.
  async uploadOverstatJson(
    overstatId: string,
    dateTime: Date,
    stats: OverstatTournamentResponse,
    deadline?: AbortSignal,
  ): Promise<string> {
    const [result] = await this.uploadMany(
      [{ overstatId, dateTime, stats }],
      deadline,
    );
    if ("error" in result) {
      throw result.error;
    }
    return result.url;
  }

  // Uploads several lobbies in passes: every lobby gets one try before any
  // lobby is retried, so one stalled lobby can't use up the time the others
  // need. Between passes it waits the longest backoff any failed lobby asks
  // for. Never throws: returns one result per upload, in order, holding
  // either the file url or the last error.
  async uploadMany(
    uploads: ScrimUpload[],
    deadline?: AbortSignal,
  ): Promise<UploadResult[]> {
    const results: (UploadResult | undefined)[] = uploads.map(() => undefined);
    const lastErrors = new Map<number, unknown>();
    // the latest error per lobby that wasn't one of our time limits
    const earlierReasons = new Map<number, unknown>();
    let pending = uploads.map((_, index) => index);

    for (let pass = 1; pending.length > 0; pass++) {
      if (pass > 1) {
        const delay = Math.max(
          ...pending.map((index) =>
            this.retryDelay(lastErrors.get(index), pass - 1),
          ),
        );
        try {
          await this.retry.sleep(delay, deadline);
        } catch {
          // the deadline passed while waiting; the loop below records it
        }
      }

      const stillPending: number[] = [];
      for (const index of pending) {
        // The hub library only reacts to an abort that happens during the
        // call, so a deadline that has already passed is checked here.
        if (deadline?.aborted) {
          const error =
            lastErrors.get(index) ??
            new UploadTimeLimitError(
              "upload time limit reached before the commit started",
              deadline.reason,
            );
          results[index] = { overstatId: uploads[index].overstatId, error };
          continue;
        }
        try {
          const url = await this.commitOnce(uploads[index], deadline);
          results[index] = { overstatId: uploads[index].overstatId, url };
        } catch (caught) {
          // A timeout's own cause is just the abort, so when an earlier try
          // failed for a real reason, point at that instead: it's the one
          // that says why the upload is failing.
          const earlier = earlierReasons.get(index);
          if (!(caught instanceof UploadTimeLimitError)) {
            earlierReasons.set(index, caught);
          }
          const error =
            caught instanceof UploadTimeLimitError && earlier !== undefined
              ? new UploadTimeLimitError(
                  `${caught.message}; an earlier try failed`,
                  earlier,
                )
              : caught;
          lastErrors.set(index, error);
          if (
            pass >= this.retry.attempts ||
            deadline?.aborted ||
            !isRetryableUploadError(error)
          ) {
            results[index] = { overstatId: uploads[index].overstatId, error };
          } else {
            stillPending.push(index);
          }
        }
      }
      pending = stillPending;
    }

    return results as UploadResult[];
  }

  private retryDelay(error: unknown, failedTries: number): number {
    const isRateLimit =
      error instanceof HubApiError && error.statusCode === 429;
    return (
      (isRateLimit ? this.retry.rateLimitDelayMs : this.retry.baseDelayMs) *
      2 ** (failedTries - 1)
    );
  }

  // One commit try, aborted after `attemptTimeoutMs` or at `deadline`.
  // Re-committing the same file is harmless: if a try that "failed" had
  // actually landed, a retry just writes the same content again.
  private async commitOnce(
    { overstatId, dateTime, stats }: ScrimUpload,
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

    const attemptTimeout = AbortSignal.timeout(this.retry.attemptTimeoutMs);
    const abortSignal = deadline
      ? AbortSignal.any([deadline, attemptTimeout])
      : attemptTimeout;

    try {
      await commit({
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
        abortSignal,
      });
    } catch (e) {
      // The hub library re-raises an abort as a bare AbortError, so say
      // which limit stopped it.
      if (deadline?.aborted) {
        throw new UploadTimeLimitError(
          "upload time limit reached before the commit finished",
          e,
        );
      }
      if (attemptTimeout.aborted) {
        throw new UploadTimeLimitError(
          `commit did not finish within ${this.retry.attemptTimeoutMs / 1000}s`,
          e,
        );
      }
      throw e;
    }

    return `https://huggingface.co/datasets/${repoId}/blob/main/${filePath}`;
  }
}
