import { EloService } from "../../src/services/elo";
import { DEFAULT_ELO_SYNC_LIMITS, EloRating } from "../../src/elo/elo-sync";
import { DbMock } from "../mocks/db.mock";

const LIMITS = { ...DEFAULT_ELO_SYNC_LIMITS, minRatedPlayers: 0 };
const TODAY = "2026-12-10";

describe("EloService", () => {
  let dbMock: DbMock;
  let service: EloService;
  let setSpy: jest.SpyInstance;

  beforeEach(() => {
    dbMock = new DbMock();
    service = new EloService(dbMock);
    jest.spyOn(dbMock, "getPlayersForEloSync").mockResolvedValue([
      { id: "a", displayName: "A", overstatId: "100", elo: null },
      { id: "b", displayName: "B", overstatId: "200", elo: 1650 },
      { id: "c", displayName: "C", overstatId: null, elo: 1 },
    ]);
    setSpy = jest
      .spyOn(dbMock, "setPlayerElos")
      .mockImplementation(async (updates) => updates.length);
  });

  const ratings: EloRating[] = [
    { overstatId: "100", elo: 1600 },
    { overstatId: "200", elo: 1700 },
  ];

  it("getEloMap() maps Overstat ID to elo for players that have one", async () => {
    const map = await service.getEloMap();
    expect([...map.entries()]).toEqual([["200", 1650]]);
  });

  it("sync() without write is a dry run", async () => {
    const result = await service.sync(ratings, {
      today: TODAY,
      limits: LIMITS,
    });
    expect(result.plan.changes).toHaveLength(3);
    expect(result.written).toBe(0);
    expect(setSpy).not.toHaveBeenCalled();
  });

  it("sync() with write applies every change", async () => {
    const result = await service.sync(ratings, {
      write: true,
      today: TODAY,
      limits: LIMITS,
    });
    expect(setSpy).toHaveBeenCalledWith([
      { playerId: "a", elo: 1600 },
      { playerId: "b", elo: 1700 },
      { playerId: "c", elo: null },
    ]);
    expect(result).toMatchObject({ written: 3, blocked: false });
  });

  it("sync() does not write when a check fails, unless forced", async () => {
    const blocked = await service.sync(ratings, {
      write: true,
      today: TODAY, // default limits: under 1000 rated players fails
    });
    expect(blocked).toMatchObject({ written: 0, blocked: true });
    expect(setSpy).not.toHaveBeenCalled();

    const forced = await service.sync(ratings, {
      write: true,
      force: true,
      today: TODAY,
    });
    expect(forced).toMatchObject({ written: 3, blocked: false });
  });

  it("sync() throws when the database updates a different number of rows", async () => {
    setSpy.mockResolvedValue(1);
    await expect(
      service.sync(ratings, { write: true, today: TODAY, limits: LIMITS }),
    ).rejects.toThrow("expected 3 updates, the database reported 1");
  });
});
