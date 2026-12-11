import { assertDateRange, inclusiveEasternRange } from "../../src/utility/time";

describe("inclusiveEasternRange()", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it("Should end at 11:59:59 PM Eastern on the last day", () => {
    const { endDate } = inclusiveEasternRange(
      new Date("2026-12-11T00:00:00-05:00"),
      new Date("2026-12-08T00:00:00-05:00"),
    );
    expect(endDate).toEqual(new Date("2026-12-11T23:59:59-05:00"));
  });

  it("Should use Eastern daylight time in the summer", () => {
    const { endDate } = inclusiveEasternRange(
      new Date("2026-07-04T00:00:00-04:00"),
      new Date("2026-07-01T00:00:00-04:00"),
    );
    expect(endDate).toEqual(new Date("2026-07-04T23:59:59-04:00"));
  });

  it("Should keep a start date that was picked", () => {
    const startDate = new Date("2026-12-08T00:00:00-05:00");
    expect(
      inclusiveEasternRange(new Date("2026-12-11T00:00:00-05:00"), startDate)
        .startDate,
    ).toEqual(startDate);
  });

  it("Should start now when no start date was picked", () => {
    const now = new Date("2026-12-07T21:30:00-05:00");
    jest.useFakeTimers({ now });
    expect(
      inclusiveEasternRange(new Date("2026-12-11T00:00:00-05:00"), null)
        .startDate,
    ).toEqual(now);
  });

  it("Should allow a start later on the last day itself", () => {
    const startDate = new Date("2026-12-11T20:00:00-05:00");
    expect(
      inclusiveEasternRange(new Date("2026-12-11T00:00:00-05:00"), startDate)
        .startDate,
    ).toEqual(startDate);
  });

  it("Should reject a last day before the start date", () => {
    expect(() =>
      inclusiveEasternRange(
        new Date("2026-12-08T00:00:00-05:00"),
        new Date("2026-12-10T00:00:00-05:00"),
      ),
    ).toThrow("is before start date");
  });

  it("Should reject a last day in the past when no start date was picked", () => {
    jest.useFakeTimers({ now: new Date("2026-12-07T21:30:00-05:00") });
    expect(() =>
      inclusiveEasternRange(new Date("2026-12-06T00:00:00-05:00")),
    ).toThrow("is before start date");
  });

  it("Should reject an invalid last day", () => {
    expect(() => inclusiveEasternRange(new Date("not a date"))).toThrow(
      "Invalid last day",
    );
  });
});

describe("assertDateRange()", () => {
  it("Should allow equal start and end dates", () => {
    const date = new Date("2026-12-07T21:30:00-05:00");
    expect(() => assertDateRange(date, date)).not.toThrow();
  });

  it("Should reject an end before the start", () => {
    expect(() =>
      assertDateRange(
        new Date("2026-12-10T00:00:00Z"),
        new Date("2026-12-09T00:00:00Z"),
      ),
    ).toThrow("is before start date");
  });

  it("Should reject an invalid start date", () => {
    expect(() =>
      assertDateRange(new Date("nope"), new Date("2026-12-09T00:00:00Z")),
    ).toThrow("Invalid start date");
  });
});
