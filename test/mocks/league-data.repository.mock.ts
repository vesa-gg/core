import { LeagueSeasonRecord } from "../../src/db/db";
import { LeagueRosterTeam } from "../../src/models/league-teams";
import { seasonRecord } from "./league-season.mock";
import {
  LeagueDataRepository,
  RosterChangeData,
  SignupData,
  SignupEditData,
  SignupEditResult,
  SignupResult,
  StoredTeamSignup,
  SubRequestData,
  WriteResult,
} from "../../src/repositories/league-data.repository";

export class LeagueDataRepositoryMock implements LeagueDataRepository {
  getRosterDiscordIdsResponse: Map<string, LeagueRosterTeam[]> = new Map();
  writeSignupResponse: SignupResult | null = {
    rowNumber: 1,
    seasonInfo: { signupPrioEndDate: "2025-01-01", startDate: "2025-01-15" },
  };
  writeSubRequestResponse: WriteResult = {
    rowNumber: 1,
    url: "https://docs.google.com/spreadsheets/d/abc",
    tabName: "DIV 1 Log",
  };
  writeRosterChangeResponse: WriteResult = {
    rowNumber: 2,
    url: "https://docs.google.com/spreadsheets/d/abc",
    tabName: "Roster Changes",
  };

  async getRosterDiscordIds(): Promise<Map<string, LeagueRosterTeam[]>> {
    return this.getRosterDiscordIdsResponse;
  }

  async writeSignup(_data: SignupData): Promise<SignupResult | null> {
    return this.writeSignupResponse;
  }

  getTeamSignupResponse: StoredTeamSignup | null = null;
  updateSignupResponse: SignupEditResult = {
    updatedAt: "2026-12-14T00:00:00.000Z",
  };

  async getTeamSignup(_teamId: string): Promise<StoredTeamSignup | null> {
    return this.getTeamSignupResponse;
  }

  async updateSignup(_data: SignupEditData): Promise<SignupEditResult> {
    return this.updateSignupResponse;
  }

  findRequestSeasonResponse: LeagueSeasonRecord = seasonRecord();

  async findRequestSeason(_teamName: string): Promise<LeagueSeasonRecord> {
    return this.findRequestSeasonResponse;
  }

  async writeSubRequest(_data: SubRequestData): Promise<WriteResult> {
    return this.writeSubRequestResponse;
  }

  async writeRosterChange(_data: RosterChangeData): Promise<WriteResult> {
    return this.writeRosterChangeResponse;
  }
}
