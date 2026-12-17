import { describeError } from "../../src/utility/errors";

describe("describeError", () => {
  it("includes the cause behind undici's bare 'fetch failed'", () => {
    const cause = Object.assign(new Error("Headers Timeout Error"), {
      name: "HeadersTimeoutError",
      code: "UND_ERR_HEADERS_TIMEOUT",
    });
    const error = Object.assign(new TypeError("fetch failed"), { cause });

    expect(describeError(error)).toBe(
      "TypeError: fetch failed <- caused by: HeadersTimeoutError [UND_ERR_HEADERS_TIMEOUT]: Headers Timeout Error",
    );
  });

  it("formats an error without a cause like before", () => {
    expect(describeError(new Error("boom"))).toBe("Error: boom");
  });

  it("handles non-Error values", () => {
    expect(describeError("plain string")).toBe("plain string");
    expect(describeError({ code: "ECONNRESET" })).toBe("ECONNRESET");
  });

  it("stops following a cause chain at the depth limit", () => {
    const a: { cause?: unknown } & Error = new Error("a");
    a.cause = a;
    expect(describeError(a, 2)).toBe("Error: a <- caused by: Error: a");
  });
});
