import { inclusiveEasternRange } from "../../src/utility/time";

describe("inclusiveEasternRange()", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it("Should end at 11:59:59 PM Eastern on the last day", () => {
    const { endDate } = inclusiveEasternRange(
      new Date("2026-12-11T00:00:00-05:00"),
    );
    expect(endDate).toEqual(new Date("2026-12-11T23:59:59-05:00"));
  });

  it("Should use Eastern daylight time in the summer", () => {
    const { endDate } = inclusiveEasternRange(
      new Date("2026-07-04T00:00:00-04:00"),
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
});
