import { commit, HubApiError } from "@huggingface/hub";
import { OverstatTournamentResponse } from "../models/overstatModels";
import { Agent, fetch as undiciFetch } from "undici";

// Custom agent: a longer connect timeout than undici's 10s default. The
// headers timeout stays at undici's 5 minute default; a commit to the
// dataset can take well over 30s for the Hub to answer, and a 30s headers
// timeout made those uploads fail with "TypeError: fetch failed".
const dispatcher = new Agent({
  connect: { timeout: 30_000 },
  headersTimeout: 300_000,
});

export interface UploadRetryOptions {
  // total tries, including the first
  attempts: number;
  // wait before the second try; doubles for each try after it
  baseDelayMs: number;
  sleep: (ms: number) => Promise<void>;
}

const defaultRetryOptions: UploadRetryOptions = {
  attempts: 3,
  baseDelayMs: 2_000,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

// Network failures (fetch throws a TypeError, with the reason on `cause`),
// rate limits and Hub server errors are worth another try. Anything else,
// such as a bad token or a rejected file, would fail again the same way.
export function isRetryableUploadError(error: unknown): boolean {
  if (error instanceof HubApiError) {
    return error.statusCode === 429 || error.statusCode >= 500;
  }
  return error instanceof TypeError;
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
    this.retry = { ...defaultRetryOptions, ...retryOptions };
  }

  // retries transient failures, throws the last error if every try fails,
  // returns the file url on success
  async uploadOverstatJson(
    overstatId: string,
    dateTime: Date,
    stats: OverstatTournamentResponse,
  ): Promise<string> {
    const repoId = "VESA-apex/apex-scrims";

    const dateString = dateTime
      .toISOString()
      .split("T")[0]
      .replace("-", "_")
      .replace("-", "_");
    const filePath = `scrims_${dateString}_id_${overstatId}.json`;

    const contentString = JSON.stringify(stats, null, 2);

    const commitParams: Parameters<typeof commit>[0] = {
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
    };

    // Re-committing the same file is harmless: if a try that "failed" had
    // actually landed, the retry just writes the same content again.
    for (let attempt = 1; ; attempt++) {
      try {
        await commit(commitParams);
        break;
      } catch (e) {
        if (attempt >= this.retry.attempts || !isRetryableUploadError(e)) {
          throw e;
        }
        await this.retry.sleep(this.retry.baseDelayMs * 2 ** (attempt - 1));
      }
    }

    return `https://huggingface.co/datasets/${repoId}/blob/main/${filePath}`;
  }
}
