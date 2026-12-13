import { TextEncoder, TextDecoder } from "util";
Object.assign(global, { TextEncoder, TextDecoder });

import { HuggingFaceService } from "../../src/services/hugging-face";
import { commit, HubApiError } from "@huggingface/hub";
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
    });
  });

  describe("retries", () => {
    let sleep: jest.Mock;
    let service: HuggingFaceService;

    beforeEach(() => {
      sleep = jest.fn().mockResolvedValue(undefined);
      service = new HuggingFaceService("fake-token", {
        attempts: 3,
        baseDelayMs: 1000,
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
      expect(sleep.mock.calls).toEqual([[1000]]);
    });

    it("throws the last error after every try fails, backing off", async () => {
      commitMock.mockRejectedValue(fetchFailed());

      await expect(
        service.uploadOverstatJson("23604", date, stats),
      ).rejects.toThrow("fetch failed");
      expect(commitMock).toHaveBeenCalledTimes(3);
      expect(sleep.mock.calls).toEqual([[1000], [2000]]);
    });

    it("retries Hub server errors and rate limits", async () => {
      commitMock
        .mockRejectedValueOnce(new HubApiError("url", 503))
        .mockRejectedValueOnce(new HubApiError("url", 429))
        .mockResolvedValueOnce({});

      await service.uploadOverstatJson("23604", date, stats);
      expect(commitMock).toHaveBeenCalledTimes(3);
    });

    it("does not retry a client error such as a bad token", async () => {
      commitMock.mockRejectedValue(new HubApiError("url", 401));

      await expect(
        service.uploadOverstatJson("23604", date, stats),
      ).rejects.toBeInstanceOf(HubApiError);
      expect(commitMock).toHaveBeenCalledTimes(1);
      expect(sleep).not.toHaveBeenCalled();
    });
  });
});
