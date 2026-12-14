import {
  applicationForm,
  validAnswers,
} from "../mocks/league-application-form.mock";
import { LeagueService, SheetsPlayer } from "../../src/services/league";
import {
  LeagueApplicationAccessError,
  LeagueApplicationStateError,
} from "../../src/services/league-application";
import { LeagueApplicationValidationError } from "../../src/models/league-application";
import {
  LeagueDataRepository,
  StoredTeamSignup,
} from "../../src/repositories/league-data.repository";
import {
  PlayerRank,
  Platform,
  VesaDivision,
} from "../../src/models/league-models";
import { DiscordUserRef } from "../../src/types/discord-ref";
import { OverstatService } from "../../src/services/overstat";
import { provideMagickalMock } from "../mocks/magickal-mock";

const player = (n: number): SheetsPlayer => ({
  name: `Player ${n}`,
  discordId: `player${n}id`,
  elo: undefined,
  rank: PlayerRank.Gold,
  previous_season_vesa_division: VesaDivision.None,
  platform: Platform.pc,
});

const editor: DiscordUserRef = { id: "player1id", displayName: "Player 1" };
const NOW = new Date("2026-12-14T00:00:00Z");
const LOADED = "2026-12-13T10:00:00.123456+00:00";

const stored = (
  overrides: Partial<StoredTeamSignup> = {},
): StoredTeamSignup => ({
  teamId: "team-uuid",
  seasonId: "season-uuid",
  teamName: "Night Owls",
  teamNoDays: "Sundays",
  teamCompKnowledge: "Lots",
  additionalComments: "",
  status: "pending",
  signupEndDate: "2027-01-10T00:00:00Z",
  signupPrioEndDate: "2027-01-03T00:00:00Z",
  players: [player(1), player(2), player(3)],
  application: {
    form: applicationForm(),
    answers: validAnswers(),
    updatedAt: LOADED,
    reviewStatus: "pending",
  },
  ...overrides,
});

describe("LeagueService signup edits", () => {
  let repository: jest.Mocked<LeagueDataRepository>;
  let overstat: jest.Mocked<OverstatService>;
  let service: LeagueService;

  const edit = (overrides: Record<string, unknown> = {}) => ({
    teamName: "Night Owls",
    teamNoDays: "Sundays and Mondays",
    teamCompKnowledge: "Lots",
    players: [player(1), player(2), player(3)] as [
      SheetsPlayer,
      SheetsPlayer,
      SheetsPlayer,
    ],
    additionalComments: "",
    ...overrides,
  });

  beforeEach(() => {
    repository = {
      writeSignup: jest.fn(),
      writeSubRequest: jest.fn(),
      writeRosterChange: jest.fn(),
      getRosterDiscordIds: jest.fn(),
      getTeamSignup: jest.fn().mockResolvedValue(stored()),
      updateSignup: jest.fn().mockResolvedValue({ updatedAt: "new-stamp" }),
    };
    overstat = provideMagickalMock(OverstatService);
    overstat.resolvePlayerOverstatLinks.mockImplementation(async (p) => p);
    service = new LeagueService(repository, overstat);
  });

  describe("getTeamSignup", () => {
    it("returns the team for one of its players, editable while pending and open", async () => {
      const view = await service.getTeamSignup(editor, "team-uuid", NOW);
      expect(view.teamName).toBe("Night Owls");
      expect(view.editable).toBe(true);
    });

    it("says not editable once the priority window ends, though signups are still open", async () => {
      const view = await service.getTeamSignup(
        editor,
        "team-uuid",
        new Date("2027-01-05T00:00:00Z"),
      );
      expect(view.editable).toBe(false);
    });

    it("refuses anyone not on the team, and unknown teams, the same way", async () => {
      const outsider = { id: "someone", displayName: "Someone" };
      await expect(
        service.getTeamSignup(outsider, "team-uuid", NOW),
      ).rejects.toThrow(LeagueApplicationAccessError);
      repository.getTeamSignup.mockResolvedValueOnce(null);
      await expect(service.getTeamSignup(editor, "nope", NOW)).rejects.toThrow(
        LeagueApplicationAccessError,
      );
    });
  });

  describe("editSignup", () => {
    it("saves every field, keeping the saved answers when none are sent", async () => {
      const result = await service.editSignup(
        "team-uuid",
        edit(),
        editor,
        LOADED,
        NOW,
      );
      expect(result.updatedAt).toBe("new-stamp");
      expect(repository.updateSignup).toHaveBeenCalledWith(
        expect.objectContaining({
          previous: stored(),
          teamNoDays: "Sundays and Mondays",
          player1: player(1),
          answers: validAnswers(),
          loadedUpdatedAt: LOADED,
        }),
      );
    });

    it("can swap a player", async () => {
      await service.editSignup(
        "team-uuid",
        edit({ players: [player(1), player(2), player(4)] }),
        editor,
        LOADED,
        NOW,
      );
      expect(repository.updateSignup).toHaveBeenCalledWith(
        expect.objectContaining({ player3: player(4) }),
      );
    });

    it("checks new answers against the team's form", async () => {
      await expect(
        service.editSignup(
          "team-uuid",
          edit({ answers: {} }),
          editor,
          LOADED,
          NOW,
        ),
      ).rejects.toThrow(LeagueApplicationValidationError);
      expect(repository.updateSignup).not.toHaveBeenCalled();
    });

    it("resolves overstat links like a signup", async () => {
      await service.editSignup("team-uuid", edit(), editor, LOADED, NOW);
      expect(overstat.resolvePlayerOverstatLinks).toHaveBeenCalledWith(
        edit().players,
      );
    });

    it.each([
      [
        "a player not on the team",
        { id: "someone", displayName: "x" },
        edit(),
        LeagueApplicationAccessError,
      ],
      [
        "an editor taking themselves off",
        editor,
        edit({ players: [player(4), player(2), player(3)] }),
        Error,
      ],
      [
        "the same player twice",
        editor,
        edit({ players: [player(1), player(2), player(2)] }),
        Error,
      ],
    ])("refuses %s", async (_name, who, body, errorType) => {
      await expect(
        service.editSignup("team-uuid", body, who, LOADED, NOW),
      ).rejects.toThrow(errorType);
      expect(repository.updateSignup).not.toHaveBeenCalled();
    });

    it.each([
      [
        "the priority window has ended",
        stored({ signupPrioEndDate: "2026-12-01T00:00:00Z" }),
      ],
      ["the team dropped", stored({ status: "dropped" })],
      [
        "the application was reviewed",
        stored({
          application: { ...stored().application!, reviewStatus: "accepted" },
        }),
      ],
      ["the team has no application", stored({ application: null })],
    ])("refuses when %s", async (_name, team) => {
      repository.getTeamSignup.mockResolvedValueOnce(team);
      await expect(
        service.editSignup("team-uuid", edit(), editor, LOADED, NOW),
      ).rejects.toThrow(LeagueApplicationStateError);
      expect(repository.updateSignup).not.toHaveBeenCalled();
    });

    it("refuses an edit from an older copy", async () => {
      await expect(
        service.editSignup("team-uuid", edit(), editor, "older", NOW),
      ).rejects.toThrow(LeagueApplicationStateError);
      expect(repository.updateSignup).not.toHaveBeenCalled();
    });

    it("refuses when someone saved between the read and the write", async () => {
      repository.updateSignup.mockResolvedValueOnce({ updatedAt: null });
      await expect(
        service.editSignup("team-uuid", edit(), editor, LOADED, NOW),
      ).rejects.toThrow(LeagueApplicationStateError);
    });
  });
});
