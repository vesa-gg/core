import {
  averagePreviousDivision,
  VesaDivision,
} from "../../src/models/league-models";

const { None, Division1, Division2, Division4 } = VesaDivision;

describe("averagePreviousDivision", () => {
  it("is null when nobody has played before", () => {
    expect(averagePreviousDivision([None, None, None])).toBeNull();
    expect(averagePreviousDivision([])).toBeNull();
  });

  it("leaves new players out", () => {
    expect(averagePreviousDivision([Division2, None, Division4])).toBe(3);
    expect(averagePreviousDivision([Division2, None, None])).toBe(2);
  });

  it("isn't rounded", () => {
    expect(
      averagePreviousDivision([Division1, Division2, Division2]),
    ).toBeCloseTo(5 / 3, 10);
  });
});
