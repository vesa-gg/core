import { TextEncoder, TextDecoder } from "util";
Object.assign(global, { TextEncoder, TextDecoder });

import {
  HuggingFaceService,
  UploadTimeLimitError,
} from "../../src/services/hugging-face";
import { commit, HubApiError } from "@huggingface/hub";
import { describeError } from "../../src/utility/errors";
import { OverstatTournamentResponse } from "../../src/models/overstatModels";

// Mock @huggingface/hub, keeping its real error class
jest.mock("@huggingface/hub", () => ({
  HubApiError: jest.requireActual("@huggingface/hub").HubApiError,
  commit: jest.fn().mockResolvedValue({}),
}));

const fetchFailed = () => {
  const cause = Object.assign(new Error("Headers Timeout Error"), {
    name: "HeadersTimeoutError",
    code: "UND_ERR_HEADERS_TIMEOUT",
  });
  return Object.assign(new TypeError("fetch failed"), { cause });
};

describe("HuggingFaceService", () => {
  const commitMock = commit as jest.Mock;
  const stats = {
    total: 1,
    games: [],
    teams: [],
  } as unknown as OverstatTournamentResponse;
  const date = new Date("2026-12-12T12:00:00.000Z");

  beforeEach(() => {
    commitMock.mockReset();
    commitMock.mockResolvedValue({});
  });

  it("should pass custom fetch to commit with correct timeout", async () => {
    const service = new HuggingFaceService("fake-token");
    const mockStats = {
      total: 10,
      source: "test",
      games: [],
      teams: [],
      analytics: { qualityScore: 10 },
    } as any;

    const currentDate = new Date("2026-02-01T12:00:00.000Z");

    await service.uploadOverstatJson("123", currentDate, mockStats);

    const commitMock = commit as jest.Mock;
    const callArgs = commitMock.mock.calls[0][0];
    expect(callArgs).toEqual({
      credentials: {
        accessToken: "fake-token",
      },
      repo: {
        type: "dataset",
        name: "VESA-apex/apex-scrims",
      },
      title: "Upload stats for scrim 123. 2026_02_01",
      operations: [
        {
          operation: "addOrUpdate",
          path: "scrims_2026_02_01_id_123.json",
          content: new Blob([JSON.stringify(mockStats, null, 2)]),
        },
      ],
      fetch: expect.any(Function),
      abortSignal: expect.any(AbortSignal),
    });
  });

  describe("retries", () => {
    let sleep: jest.Mock;
    let service: HuggingFaceService;

    beforeEach(() => {
      sleep = jest.fn().mockResolvedValue(undefined);
      service = new HuggingFaceService("hf_fake", {
        attempts: 3,
        baseDelayMs: 1000,
        rateLimitDelayMs: 30_000,
        sleep,
      });
    });

    it("retries a network failure and succeeds", async () => {
      commitMock.mockRejectedValueOnce(fetchFailed()).mockResolvedValueOnce({});

      await expect(
        service.uploadOverstatJson("23604", date, stats),
      ).resolves.toBe(
        "https://huggingface.co/datasets/VESA-apex/apex-scrims/blob/main/scrims_2026_12_12_id_23604.json",
      );
      expect(commitMock).toHaveBeenCalledTimes(2);
      expect(sleep.mock.calls).toEqual([[1000, undefined]]);
    });

    it("throws the last error after every try fails, backing off", async () => {
      commitMock.mockRejectedValue(fetchFailed());

      await expect(
        service.uploadOverstatJson("23604", date, stats),
      ).rejects.toThrow("fetch failed");
      expect(commitMock).toHaveBeenCalledTimes(3);
      expect(sleep.mock.calls).toEqual([
        [1000, undefined],
        [2000, undefined],
      ]);
    });

    it("retries Hub server errors and commit conflicts", async () => {
      commitMock
        .mockRejectedValueOnce(new HubApiError("url", 503))
        .mockRejectedValueOnce(new HubApiError("url", 412))
        .mockResolvedValueOnce({});

      await service.uploadOverstatJson("23604", date, stats);
      expect(commitMock).toHaveBeenCalledTimes(3);
    });

    it("retries a 409 conflict", async () => {
      commitMock
        .mockRejectedValueOnce(new HubApiError("url", 409))
        .mockResolvedValueOnce({});

      await service.uploadOverstatJson("23604", date, stats);
      expect(commitMock).toHaveBeenCalledTimes(2);
    });

    it("waits longer after a rate limit", async () => {
      commitMock
        .mockRejectedValueOnce(new HubApiError("url", 429))
        .mockRejectedValueOnce(new HubApiError("url", 429))
        .mockResolvedValueOnce({});

      await service.uploadOverstatJson("23604", date, stats);
      expect(sleep.mock.calls).toEqual([
        [30_000, undefined],
        [60_000, undefined],
      ]);
    });

    it("does not retry a client error such as a bad token", async () => {
      commitMock.mockRejectedValue(new HubApiError("url", 401));

      await expect(
        service.uploadOverstatJson("23604", date, stats),
      ).rejects.toBeInstanceOf(HubApiError);
      expect(commitMock).toHaveBeenCalledTimes(1);
      expect(sleep).not.toHaveBeenCalled();
    });

    it("does not retry a malformed token", async () => {
      // what the hub library throws when a token doesn't start with hf_
      commitMock.mockRejectedValue(
        new TypeError("Your access token must start with 'hf_'"),
      );

      await expect(
        service.uploadOverstatJson("23604", date, stats),
      ).rejects.toThrow("must start with 'hf_'");
      expect(commitMock).toHaveBeenCalledTimes(1);
      expect(sleep).not.toHaveBeenCalled();
    });

    it("keeps its defaults when an option is passed as undefined", async () => {
      const defaulted = new HuggingFaceService("hf_fake", {
        attempts: undefined,
        sleep,
      });
      commitMock.mockRejectedValue(fetchFailed());

      await expect(
        defaulted.uploadOverstatJson("23604", date, stats),
      ).rejects.toThrow("fetch failed");
      expect(commitMock).toHaveBeenCalledTimes(3);
    });

    it("passes an abort signal to commit", async () => {
      await service.uploadOverstatJson("23604", date, stats);
      expect(commitMock.mock.calls[0][0].abortSignal).toBeInstanceOf(
        AbortSignal,
      );
    });
  });

  describe("time limits", () => {
    // a commit that only ends when its abort signal fires, as a stalled
    // Hub would; the hub library re-raises the abort as a bare AbortError
    const stalledCommit = (params: { abortSignal: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        params.abortSignal.addEventListener("abort", () =>
          reject(new DOMException("This operation was aborted", "AbortError")),
        );
      });

    it("aborts a stalled try and retries it", async () => {
      const service = new HuggingFaceService("hf_fake", {
        attempts: 2,
        attemptTimeoutMs: 10,
        baseDelayMs: 0,
      });
      commitMock
        .mockImplementationOnce(stalledCommit)
        .mockResolvedValueOnce({});

      await service.uploadOverstatJson("23604", date, stats);
      expect(commitMock).toHaveBeenCalledTimes(2);
    });

    it("says a try timed out once every try has", async () => {
      const service = new HuggingFaceService("hf_fake", {
        attempts: 2,
        attemptTimeoutMs: 10,
        baseDelayMs: 0,
      });
      commitMock.mockImplementation(stalledCommit);

      const error = await service
        .uploadOverstatJson("23604", date, stats)
        .catch((e) => e);
      expect(error).toBeInstanceOf(UploadTimeLimitError);
      expect(error.message).toBe("commit did not finish within 0.01s");
      expect(commitMock).toHaveBeenCalledTimes(2);
    });

    it("stops at the caller's deadline without retrying", async () => {
      const service = new HuggingFaceService("hf_fake", {
        attempts: 3,
        attemptTimeoutMs: 60_000,
      });
      commitMock.mockImplementation(stalledCommit);

      const error = await service
        .uploadOverstatJson("23604", date, stats, AbortSignal.timeout(10))
        .catch((e) => e);
      expect(error).toBeInstanceOf(UploadTimeLimitError);
      expect(error.message).toBe(
        "upload time limit reached before the commit finished",
      );
      expect(commitMock).toHaveBeenCalledTimes(1);
    });

    it("doesn't start when the deadline has already passed", async () => {
      const service = new HuggingFaceService("hf_fake");
      const passed = new AbortController();
      passed.abort();

      const error = await service
        .uploadOverstatJson("23604", date, stats, passed.signal)
        .catch((e) => e);
      expect(error).toBeInstanceOf(UploadTimeLimitError);
      expect(error.message).toBe(
        "upload time limit reached before the commit started",
      );
      expect(commitMock).not.toHaveBeenCalled();
    });

    it("stops waiting between tries when the deadline passes", async () => {
      const service = new HuggingFaceService("hf_fake", {
        attempts: 3,
        baseDelayMs: 60_000,
      });
      commitMock.mockRejectedValue(fetchFailed());

      const started = Date.now();
      await expect(
        service.uploadOverstatJson(
          "23604",
          date,
          stats,
          AbortSignal.timeout(20),
        ),
      ).rejects.toThrow("fetch failed");
      expect(Date.now() - started).toBeLessThan(5_000);
      expect(commitMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("uploadMany", () => {
    const lobbies = ["1", "2", "3"].map((overstatId) => ({
      overstatId,
      dateTime: date,
      stats,
    }));
    const pathOf = (params: { operations: { path: string }[] }) =>
      params.operations[0].path.match(/_id_(\w+)\.json$/)?.[1];
    const committed = () =>
      commitMock.mock.calls.map(([params]) => pathOf(params));
    const urlFor = (id: string) =>
      `https://huggingface.co/datasets/VESA-apex/apex-scrims/blob/main/scrims_2026_12_12_id_${id}.json`;

    // a commit that only ends when its abort signal fires, as a stalled
    // Hub would
    const stall = (params: { abortSignal: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        params.abortSignal.addEventListener("abort", () =>
          reject(new DOMException("This operation was aborted", "AbortError")),
        );
      });

    it("tries every lobby once before retrying any", async () => {
      const sleep = jest.fn().mockResolvedValue(undefined);
      const service = new HuggingFaceService("hf_fake", { sleep });
      commitMock
        .mockRejectedValueOnce(fetchFailed())
        .mockResolvedValueOnce({})
        .mockResolvedValueOnce({})
        .mockResolvedValueOnce({});

      const results = await service.uploadMany(lobbies);

      expect(committed()).toEqual(["1", "2", "3", "1"]);
      expect(results).toEqual([
        { overstatId: "1", url: urlFor("1") },
        { overstatId: "2", url: urlFor("2") },
        { overstatId: "3", url: urlFor("3") },
      ]);
      expect(sleep).toHaveBeenCalledTimes(1);
    });

    it("doesn't let a stalled lobby use up the others' time", async () => {
      const service = new HuggingFaceService("hf_fake", {
        attemptTimeoutMs: 10,
        baseDelayMs: 0,
      });
      commitMock.mockImplementation((params) =>
        pathOf(params) === "1" ? stall(params) : Promise.resolve({}),
      );

      const results = await service.uploadMany(
        lobbies,
        AbortSignal.timeout(5_000),
      );

      expect(committed()).toEqual(["1", "2", "3", "1", "1"]);
      expect(results[0]).toEqual({
        overstatId: "1",
        error: expect.any(UploadTimeLimitError),
      });
      expect(results.slice(1)).toEqual([
        { overstatId: "2", url: urlFor("2") },
        { overstatId: "3", url: urlFor("3") },
      ]);
    });

    it("waits the longest backoff any failed lobby asks for", async () => {
      const sleep = jest.fn().mockResolvedValue(undefined);
      const service = new HuggingFaceService("hf_fake", {
        baseDelayMs: 1000,
        rateLimitDelayMs: 30_000,
        sleep,
      });
      commitMock
        .mockRejectedValueOnce(new HubApiError("url", 429))
        .mockRejectedValueOnce(fetchFailed())
        .mockResolvedValue({});

      await service.uploadMany(lobbies);

      expect(sleep.mock.calls).toEqual([[30_000, undefined]]);
      expect(committed()).toEqual(["1", "2", "3", "1", "2"]);
    });

    it("reports lobbies it never got to once the deadline passes", async () => {
      const service = new HuggingFaceService("hf_fake", {
        attemptTimeoutMs: 60_000,
      });
      commitMock.mockImplementation(stall);

      const results = await service.uploadMany(
        lobbies,
        AbortSignal.timeout(20),
      );

      expect(committed()).toEqual(["1"]);
      expect(
        results.map((r) => ("error" in r ? (r.error as Error).message : r)),
      ).toEqual([
        "upload time limit reached before the commit finished",
        "upload time limit reached before the commit started",
        "upload time limit reached before the commit started",
      ]);
    });

    it("names the earlier error when the deadline cuts a retry short", async () => {
      const service = new HuggingFaceService("hf_fake", { baseDelayMs: 0 });
      const reset = Object.assign(new TypeError("fetch failed"), {
        cause: Object.assign(new Error("read ECONNRESET"), {
          code: "ECONNRESET",
        }),
      });
      // the first try is reset, the retry stalls until the deadline
      commitMock.mockRejectedValueOnce(reset).mockImplementation(stall);

      const [result] = await service.uploadMany(
        [lobbies[0]],
        AbortSignal.timeout(50),
      );

      expect("error" in result && describeError(result.error)).toBe(
        "TimeoutError: upload time limit reached before the commit finished; an earlier try failed <- caused by: TypeError: fetch failed <- caused by: Error [ECONNRESET]: read ECONNRESET",
      );
    });

    it("keeps a lobby's last error when the deadline cuts its retry", async () => {
      const service = new HuggingFaceService("hf_fake", {
        baseDelayMs: 60_000,
      });
      commitMock.mockRejectedValueOnce(fetchFailed()).mockResolvedValue({});

      const results = await service.uploadMany(
        lobbies,
        AbortSignal.timeout(50),
      );

      expect(committed()).toEqual(["1", "2", "3"]);
      expect(results).toEqual([
        {
          overstatId: "1",
          error: expect.objectContaining({ message: "fetch failed" }),
        },
        { overstatId: "2", url: urlFor("2") },
        { overstatId: "3", url: urlFor("3") },
      ]);
    });
  });
});
