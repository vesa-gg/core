import { gqlString } from "./graphql-string";
import { GqlInput, gqlLiteral } from "./graphql-literal";
import {
  ApplicationReviewStatus,
  LeagueApplicationAnswers,
} from "../models/league-application";
import { LeagueTeamRoster } from "../models/league-teams";
import { Player, PlayerInsert } from "../models/Player";
import {
  LeagueRosterChangeInsert,
  LeagueSubRequestInsert,
  LeagueTeamPlayerInsert,
  LeagueSignupEditRequestRow,
  LeagueSignupEditRequestStatus,
  LeagueTeamSignupHistoryInsert,
  LeagueTeamSignupHistoryRow,
  LeagueTeamSignupRow,
  ScrimSignupsWithPlayers,
} from "./table.interfaces";
import {
  Comparator,
  DbTable,
  DbValue,
  Expression,
  ExtractReturnType,
  FieldSelection,
  JSONValue,
  LogicalExpression,
} from "./types";
import { isPermission, Permission, RolePermission } from "../models/Permission";
import {
  LEAGUE_DIVISIONS,
  LeagueDivisionName,
  LeagueMatchDay,
  LeagueSeasonRules,
  MatchDayType,
  sortMatchDays,
} from "../models/league-schedule";
import { ExpungedPlayerPrio } from "../models/Prio";
import { parseScrimType, ScrimType, Scrim } from "../models/Scrims";

export interface GoogleSheetConfig {
  spreadsheetId: string;
  tabName: string;
  rangeStart: string;
}

/** A google_sheets row to create alongside a new season. */
export interface GoogleSheetInsert extends GoogleSheetConfig {
  name: string;
}

export interface LeagueSeasonDates {
  signupStartDate: Date;
  signupPrioEndDate: Date;
  signupEndDate: Date;
  startDate: Date;
  /** When the season is over: after its last games, and not before signups close. */
  endDate: Date;
}

/** A match day to store, already numbered. */
export interface LeagueMatchDayWrite {
  /** Left out for a new day. */
  id?: string;
  type: MatchDayType;
  number: number;
  startTimes: Record<LeagueDivisionName, Date>;
}

export interface LeagueSeasonInsert extends LeagueSeasonDates {
  name: string;
  /** The season's league application form; null or left out for none. */
  applicationFormId?: string | null;
  rules: LeagueSeasonRules;
  schedule: LeagueMatchDayWrite[];
  signupSheet: GoogleSheetInsert;
  subSheet: GoogleSheetInsert;
  rosterChangeSheet: GoogleSheetInsert;
  rosterSheet: GoogleSheetInsert;
}

/** A season's google_sheets row, with its id so it can be changed. */
export interface LeagueSeasonSheet extends GoogleSheetConfig {
  id: string;
}

export interface LeagueSeasonRecord {
  id: string;
  name: string;
  signupStartDate: string;
  signupPrioEndDate: string;
  signupEndDate: string;
  startDate: string;
  endDate: string;
  rules: LeagueSeasonRules;
  /** The season's match days, in the order they're played. */
  schedule: LeagueMatchDay[];
  signupSheet: LeagueSeasonSheet;
  subSheet: LeagueSeasonSheet;
  rosterChangeSheet: LeagueSeasonSheet;
  rosterSheet: LeagueSeasonSheet;
  applicationFormId: string | null;
}

/** Changes to a season; anything left out stays as it is. */
export interface LeagueSeasonUpdate {
  name?: string;
  dates?: Partial<LeagueSeasonDates>;
  /** A form id, or null to clear the form. */
  applicationFormId?: string | null;
  rules?: Partial<LeagueSeasonRules>;
  /**
   * Match days to add, change or remove. `save` holds only the days that are
   * new or changed; the rest stay as they are.
   */
  schedule?: { save: LeagueMatchDayWrite[]; removeIds: string[] };
  /** google_sheets rows to repoint or rename, by row id. */
  sheets?: (GoogleSheetInsert & { id: string })[];
}

export abstract class DB {
  abstract get<K extends FieldSelection[]>(
    tableName: DbTable,
    logicalExpression: LogicalExpression | undefined,
    fieldsToReturn: [...K],
  ): Promise<Array<ExtractReturnType<K>>>;

  abstract update<K extends string>(
    tableName: DbTable,
    logicalExpression: LogicalExpression,
    fieldsToUpdate: Record<string, DbValue>,
    fieldsToReturn: K[],
  ): Promise<Array<Record<K, DbValue>>>;
  // returns id of new object as a string
  abstract post(
    tableName: DbTable,
    data: Record<string, DbValue>[],
  ): Promise<string[]>;
  // returns id of the deleted object as a string
  abstract deleteById(tableName: DbTable, id: string): Promise<string>;
  abstract delete<K extends string>(
    tableName: string,
    logicalExpression: LogicalExpression,
    fieldsToReturn: K[],
  ): Promise<Array<Record<K, DbValue>>>;

  abstract customQuery(query: string): Promise<JSONValue>;
  abstract downloadFileById(fileId: string): Promise<Blob>;
  abstract downloadFileByName(fileName: string): Promise<Blob>;
  abstract replaceTeammate(
    scrimId: string,
    teamName: string,
    userId: string, // the user making the change, this gets authorized by the db
    oldPlayerId: string,
    newPlayerId: string,
  ): Promise<JSONValue>;
  abstract replaceTeammateNoAuth(
    scrimId: string,
    teamName: string,
    oldPlayerId: string,
    newPlayerId: string,
  ): Promise<JSONValue>;
  abstract changeTeamName(
    scrimId: string,
    userId: string, // the user making the change, this gets authorized by the db
    teamName: string,
    newTeamName: string,
  ): Promise<JSONValue>;

  async createNewScrim(
    dateTime: Date,
    discordChannelID: string,
    overstatId: string | null = null,
    overstatJson: JSON | null = null,
    scrimType?: ScrimType,
  ): Promise<string> {
    const ids = await this.post(DbTable.scrims, [
      this.removeUndefined({
        date_time_field: dateTime,
        discord_channel: discordChannelID,
        overstat_id: overstatId,
        overstat_json: overstatJson,
        scrim_type: scrimType,
      }),
    ]);
    return ids[0];
  }

  async updateScrim(
    scrimId: string,
    updatedData: {
      dateTime?: Date;
      discordChannelID?: string;
      overstatId?: string;
      overstatJson?: JSON;
    },
  ): Promise<void> {
    const updatedDataInsert = this.removeUndefined({
      date_time_field: updatedData.dateTime,
      discord_channel: updatedData.discordChannelID,
      overstat_id: updatedData.overstatId,
      overstat_json: updatedData.overstatJson,
    });
    await this.update(
      DbTable.scrims,
      { fieldName: "id", comparator: "eq", value: scrimId },
      updatedDataInsert,
      ["id"],
    );
  }

  // removes any undefined values from the object
  private removeUndefined(
    obj: Record<string, DbValue | undefined>,
  ): Record<string, DbValue> {
    return Object.entries(obj).reduce(
      (acc: Record<string, DbValue>, [key, value]) => {
        if (value !== undefined) {
          acc[key] = value;
        }
        return acc;
      },
      {},
    );
  }

  async closeScrim(discordChannelID: string): Promise<string[]> {
    const updatedScrimInfo: { id: DbValue }[] = await this.update(
      DbTable.scrims,
      {
        fieldName: "discord_channel",
        comparator: "eq" as Comparator,
        value: discordChannelID,
      },
      { active: false },
      ["id"],
    );
    if (!updatedScrimInfo[0]?.id) {
      throw Error("Could not set scrim(s) to inactive, no updates made");
    }
    const equateExpressions: Expression[] = updatedScrimInfo.map((scrim) => ({
      fieldName: "scrim_id",
      comparator: "eq" as Comparator,
      value: scrim.id,
    }));
    const deletedScrimSignups = await this.delete(
      DbTable.scrimSignups,
      {
        operator: "or",
        expressions: equateExpressions,
      },
      ["id"],
    );
    return deletedScrimSignups.map((entry) => entry.id as string);
  }

  async addScrimSignup(
    teamName: string,
    scrimId: string,
    userId: string,
    playerId: string,
    playerTwoId: string,
    playerThreeId: string,
    date: Date,
    combinedElo: number | null = null,
  ): Promise<string> {
    const ids = await this.post(DbTable.scrimSignups, [
      {
        team_name: teamName,
        scrim_id: scrimId,
        signup_player_id: userId,
        player_one_id: playerId,
        player_two_id: playerTwoId,
        player_three_id: playerThreeId,
        combined_elo: combinedElo,
        date_time: date,
      },
    ]);
    return ids[0];
  }

  async removeScrimSignup(teamName: string, scrimId: string): Promise<string> {
    const deletedEntries = await this.delete(
      DbTable.scrimSignups,
      {
        operator: "and",
        expressions: [
          {
            fieldName: "scrim_id",
            comparator: "eq",
            value: scrimId,
          },
          {
            fieldName: "team_name",
            comparator: "eq",
            value: teamName,
          },
        ],
      },
      ["id"],
    );
    return deletedEntries[0].id as string;
  }

  // returns id
  async insertPlayerIfNotExists(
    discordId: string,
    displayName: string,
    overstatId?: string,
  ): Promise<Player> {
    const overstatLinkObjectSuffix = overstatId
      ? `, overstat_id: ${gqlString(overstatId)}`
      : "";
    const overstatLinkColumn = overstatId ? `\n              overstat_id` : "";
    const query = `
      mutation upsertPlayer {
        insert_players_one(
          object: {discord_id: ${gqlString(discordId)}, display_name: ${gqlString(displayName)}${overstatLinkObjectSuffix}}
          on_conflict: {
            constraint: players_discord_id_key,  # Unique constraint on discord_id
            update_columns: [
              display_name${overstatLinkColumn}
            ]
          }
        ) {
          id  # Return the ID of the player, whether newly inserted or found
          overstat_id
          display_name
          discord_id
          elo
        }
      }
    `;
    const result: JSONValue = await this.customQuery(query);
    const returnedData = result as {
      insert_players_one: {
        id: string;
        display_name: string;
        discord_id: string;
        overstat_id: string | null;
        elo: number | null;
      };
    };
    return {
      id: returnedData.insert_players_one.id,
      discordId: returnedData.insert_players_one.discord_id,
      displayName: returnedData.insert_players_one.display_name,
      overstatId: returnedData.insert_players_one.overstat_id ?? undefined,
      elo: returnedData.insert_players_one.elo ?? undefined,
    };
  }

  /*
   * A special method that inserts players if they do not exist, also takes special care not to overwrite overstats and elo if they are in DB but not included in player object
   */
  async insertPlayers(players: PlayerInsert[]): Promise<Player[]> {
    const playerMap: Map<string, PlayerInsert> = new Map();
    for (const player of players) {
      playerMap.set(player.discordId, player);
    }
    const nonDuplicatePlayers = [...playerMap.values()];
    const playerUpdates = nonDuplicatePlayers
      .map((player, index) =>
        this.generatePlayerUpdateQuery(player, (index + 1).toString()),
      )
      .join("\n\n");
    const playerInsert = `
      insert_players(objects: [
        ${nonDuplicatePlayers.map((player) => `{discord_id: ${gqlString(player.discordId)}, display_name: ${gqlString(player.displayName)}}`).join("\n")}
      ]
        on_conflict: {
          constraint: players_discord_id_key,   # Unique constraint on discord_id
          update_columns: [
            display_name  # necessary for graphql to actually return an id
          ]
        }
      ) {
        returning {
          id
          discord_id
          overstat_id
          display_name
        }
      }
    `;
    const query = `
      mutation upsertPlayer {
        ${playerInsert}

        ${playerUpdates}
      }
    `;
    const result: JSONValue = await this.customQuery(query);
    const returnedData = result as {
      insert_players: {
        returning: {
          id: string;
          discord_id: string;
          overstat_id: string;
          display_name: string;
        }[];
      };
    };

    return players
      .map((player) => {
        const playerData = returnedData.insert_players.returning.find(
          (entry) => entry.discord_id === player.discordId,
        );
        if (!playerData) {
          return undefined;
        }
        return {
          id: playerData.id,
          discordId: playerData.discord_id,
          displayName: playerData.display_name,
          overstatId: playerData.overstat_id,
        };
      })
      .filter((player) => !!player);
  }

  // This feels like a really gross way to grab a single entry
  // undefined when no player has this Discord id, so callers can tell "not
  // found" apart from a failed query.
  async getPlayerFromDiscordId(discordId: string): Promise<Player | undefined> {
    const dbData = await this.get(
      DbTable.players,
      {
        fieldName: "discord_id",
        comparator: "eq",
        value: discordId,
      },
      ["id", "display_name", "overstat_id"],
    );
    if (dbData.length === 0) {
      return undefined;
    }
    return {
      discordId: discordId,
      displayName: dbData[0].display_name as string,
      id: dbData[0].id as string,
      overstatId: (dbData[0].overstat_id as string | null) ?? undefined,
    };
  }

  async getPlayerFromOverstatId(
    overstatId: string,
  ): Promise<Player | undefined> {
    const dbData = await this.get(
      DbTable.players,
      {
        fieldName: "overstat_id",
        comparator: "eq",
        value: overstatId,
      },
      ["id", "display_name", "discord_id"],
    );
    if (dbData.length > 0) {
      return {
        discordId: dbData[0].discord_id as string,
        displayName: dbData[0].display_name as string,
        id: dbData[0].id as string,
        overstatId,
      };
    } else {
      return undefined;
    }
  }

  async getScrimsByDiscordChannel(discordChannelID: string): Promise<Scrim[]> {
    const dbResult = await this.get(
      DbTable.scrims,
      {
        fieldName: "discord_channel",
        comparator: "eq",
        value: discordChannelID,
      },
      ["id", "overstat_id", "date_time_field", "active", "scrim_type"],
    );
    return dbResult.map((entry) => ({
      id: entry.id as string,
      dateTime: new Date(entry.date_time_field as string),
      overstatId: entry.overstat_id as string,
      discordChannel: discordChannelID,
      active: entry.active as boolean,
      scrimType: parseScrimType(entry.scrim_type as string),
    }));
  }

  async getActiveScrims(): Promise<
    {
      discordChannel: string;
      id: string;
      dateTimeField: string;
      scrimType: ScrimType;
    }[]
  > {
    const dbData = (await this.get(
      DbTable.scrims,
      { fieldName: "active", comparator: "eq", value: true },
      ["discord_channel", "id", "date_time_field", "scrim_type"],
    )) as {
      discord_channel: string;
      id: string;
      date_time_field: string;
      scrim_type: string;
    }[];
    return dbData.map((dbScrim) => ({
      discordChannel: dbScrim.discord_channel as string,
      id: dbScrim.id as string,
      dateTimeField: dbScrim.date_time_field as string,
      scrimType: parseScrimType(dbScrim.scrim_type),
    }));
  }

  async getActiveLeagueSeason(date: Date = new Date()): Promise<{
    id: string;
    signupSheet: GoogleSheetConfig;
    subSheet: GoogleSheetConfig;
    rosterChangeSheet: GoogleSheetConfig;
    rosterSheet: GoogleSheetConfig | null;
    signupPrioEndDate: string;
    signupEndDate: string;
    startDate: string;
    /** The season's league application form, if it has one. */
    applicationFormId: string | null;
  } | null> {
    const dbData = await this.get(
      DbTable.leagueSeasons,
      {
        operator: "and",
        expressions: [
          {
            fieldName: "signup_start_date",
            comparator: "lte",
            value: date,
          },
          {
            fieldName: "signup_end_date",
            comparator: "gte",
            value: date,
          },
        ],
      },
      [
        "id",
        "signup_prio_end_date",
        "signup_end_date",
        "start_date",
        "application_form_id",
        { signup_sheet: ["sheet_id", "tab_name", "range_start"] },
        { sub_sheet: ["sheet_id", "tab_name", "range_start"] },
        { roster_change_sheet: ["sheet_id", "tab_name", "range_start"] },
        { roster_sheet: ["sheet_id", "tab_name", "range_start"] },
      ],
    );

    if (dbData.length > 0) {
      const row = dbData[0];
      return {
        id: row.id as string,
        signupPrioEndDate: row.signup_prio_end_date as string,
        signupEndDate: row.signup_end_date as string,
        startDate: row.start_date as string,
        applicationFormId: (row.application_form_id as string | null) ?? null,
        signupSheet: {
          spreadsheetId: row.signup_sheet.sheet_id as string,
          tabName: row.signup_sheet.tab_name as string,
          rangeStart: row.signup_sheet.range_start as string,
        },
        subSheet: {
          spreadsheetId: row.sub_sheet.sheet_id as string,
          tabName: row.sub_sheet.tab_name as string,
          rangeStart: row.sub_sheet.range_start as string,
        },
        rosterChangeSheet: {
          spreadsheetId: row.roster_change_sheet.sheet_id as string,
          tabName: row.roster_change_sheet.tab_name as string,
          rangeStart: row.roster_change_sheet.range_start as string,
        },
        rosterSheet: row.roster_sheet
          ? {
              spreadsheetId: row.roster_sheet.sheet_id as string,
              tabName: row.roster_sheet.tab_name as string,
              rangeStart: row.roster_sheet.range_start as string,
            }
          : null,
      };
    } else {
      return null;
    }
  }
  /**
   * Creates a season, its schedule and its four google_sheets rows in one nested insert,
   * so a failure leaves nothing half-created. Returns the season id.
   */
  async insertLeagueSeason(season: LeagueSeasonInsert): Promise<string> {
    const sheet = (s: GoogleSheetInsert) => ({
      data: {
        name: s.name,
        sheet_id: s.spreadsheetId,
        tab_name: s.tabName,
        range_start: s.rangeStart,
      },
    });
    const object = gqlLiteral({
      name: season.name,
      signup_start_date: season.signupStartDate.toISOString(),
      signup_prio_end_date: season.signupPrioEndDate.toISOString(),
      signup_end_date: season.signupEndDate.toISOString(),
      start_date: season.startDate.toISOString(),
      end_date: season.endDate.toISOString(),
      roster_change_limit: season.rules.rosterChangeLimit,
      review_cutoff: season.rules.reviewCutoff,
      match_days: { data: season.schedule.map(matchDayObject) },
      application_form_id: season.applicationFormId ?? null,
      signup_sheet: sheet(season.signupSheet),
      sub_sheet: sheet(season.subSheet),
      roster_change_sheet: sheet(season.rosterChangeSheet),
      roster_sheet: sheet(season.rosterSheet),
    });
    const query = `
      mutation {
        insert_league_seasons_one(object: ${object}) {
          id
        }
      }
    `;
    const result = (await this.customQuery(query)) as {
      insert_league_seasons_one: { id: string };
    };
    return result.insert_league_seasons_one.id;
  }

  /** Every league season, newest signup window first. */
  async getLeagueSeasons(): Promise<LeagueSeasonRecord[]> {
    const sheetFields = "{ id sheet_id tab_name range_start }";
    const query = `
      query {
        league_seasons(order_by: { signup_start_date: desc }) {
          id
          name
          signup_start_date
          signup_prio_end_date
          signup_end_date
          start_date
          end_date
          roster_change_limit
          review_cutoff
          match_days { id type number starts { division starts_at } }
          application_form_id
          signup_sheet ${sheetFields}
          sub_sheet ${sheetFields}
          roster_change_sheet ${sheetFields}
          roster_sheet ${sheetFields}
        }
      }
    `;
    type SheetRow = {
      id: string;
      sheet_id: string;
      tab_name: string;
      range_start: string;
    };
    const toConfig = (row: SheetRow): LeagueSeasonSheet => ({
      id: row.id,
      spreadsheetId: row.sheet_id,
      tabName: row.tab_name,
      rangeStart: row.range_start,
    });
    const result = (await this.customQuery(query)) as {
      league_seasons: {
        id: string;
        name: string;
        signup_start_date: string;
        signup_prio_end_date: string;
        signup_end_date: string;
        start_date: string;
        end_date: string;
        roster_change_limit: number;
        review_cutoff: string;
        match_days: {
          id: string;
          type: MatchDayType;
          number: number;
          starts: { division: LeagueDivisionName; starts_at: string }[];
        }[];
        application_form_id: string | null;
        signup_sheet: SheetRow;
        sub_sheet: SheetRow;
        roster_change_sheet: SheetRow;
        roster_sheet: SheetRow;
      }[];
    };
    return result.league_seasons.map((row) => ({
      id: row.id,
      name: row.name,
      signupStartDate: row.signup_start_date,
      signupPrioEndDate: row.signup_prio_end_date,
      signupEndDate: row.signup_end_date,
      startDate: row.start_date,
      endDate: row.end_date,
      rules: {
        rosterChangeLimit: row.roster_change_limit,
        // "19:00:00" from Postgres.
        reviewCutoff: row.review_cutoff.slice(0, 5),
      },
      schedule: sortMatchDays(
        row.match_days.map(({ id, type, number, starts }) => ({
          id,
          type,
          number,
          startTimes: Object.fromEntries(
            starts.map((start) => [start.division, start.starts_at]),
          ) as LeagueMatchDay["startTimes"],
        })),
      ),
      signupSheet: toConfig(row.signup_sheet),
      subSheet: toConfig(row.sub_sheet),
      rosterChangeSheet: toConfig(row.roster_change_sheet),
      rosterSheet: toConfig(row.roster_sheet),
      applicationFormId: row.application_form_id,
    }));
  }

  /**
   * Changes a season, its schedule and its google_sheets rows in one mutation, which Hasura
   * runs as one transaction: if any field errors, none of the changes land.
   * An id that matches no row isn't an error to Hasura, so that is checked
   * afterwards (the other rows' changes have landed by then).
   * Returns the ids Nhost gave the new match days, in the order of `save`.
   */
  async updateLeagueSeason(
    seasonId: string,
    update: LeagueSeasonUpdate,
  ): Promise<{ newMatchDayIds: string[] }> {
    const columns: Record<keyof LeagueSeasonDates, string> = {
      signupStartDate: "signup_start_date",
      signupPrioEndDate: "signup_prio_end_date",
      signupEndDate: "signup_end_date",
      startDate: "start_date",
      endDate: "end_date",
    };
    const set: Record<string, GqlInput> = {};
    if (update.name !== undefined) {
      set.name = update.name;
    }
    for (const [key, column] of Object.entries(columns)) {
      const value = update.dates?.[key as keyof LeagueSeasonDates];
      if (value) set[column] = value.toISOString();
    }
    if (update.applicationFormId !== undefined) {
      set.application_form_id = update.applicationFormId;
    }
    if (update.rules?.rosterChangeLimit !== undefined) {
      set.roster_change_limit = update.rules.rosterChangeLimit;
    }
    if (update.rules?.reviewCutoff !== undefined) {
      set.review_cutoff = update.rules.reviewCutoff;
    }
    const fields: string[] = [];
    if (Object.keys(set).length) {
      fields.push(
        `season: update_league_seasons_by_pk(pk_columns: { id: ${gqlLiteral(seasonId)} }, _set: ${gqlLiteral(set)}) { id }`,
      );
    }
    const { save = [], removeIds = [] } = update.schedule ?? {};
    // Days keep their id when they move or are renumbered, so whatever refers
    // to a day goes with it.
    removeIds.forEach((id, i) => {
      fields.push(
        `removedDay${i}: delete_league_match_days_by_pk(id: ${gqlLiteral(id)}) { id }`,
      );
    });
    save.forEach((day, i) => {
      if (day.id === undefined) {
        const object = gqlLiteral({
          season_id: seasonId,
          ...matchDayObject(day),
        });
        fields.push(
          `newDay${i}: insert_league_match_days_one(object: ${object}) { id }`,
        );
        return;
      }
      const starts = gqlLiteral(
        matchDayStarts(day).map((start) => ({
          match_day_id: day.id as string,
          ...start,
        })),
      );
      fields.push(
        `day${i}: update_league_match_days_by_pk(pk_columns: { id: ${gqlLiteral(day.id)} }, _set: { number: ${day.number} }) { id }`,
        `dayStarts${i}: insert_league_match_day_starts(objects: ${starts}, on_conflict: { constraint: league_match_day_starts_pkey, update_columns: [starts_at] }) { affected_rows }`,
      );
    });
    (update.sheets ?? []).forEach((sheet, i) => {
      const sheetSet = gqlLiteral({
        name: sheet.name,
        sheet_id: sheet.spreadsheetId,
        tab_name: sheet.tabName,
        range_start: sheet.rangeStart,
      });
      fields.push(
        `sheet${i}: update_google_sheets_by_pk(pk_columns: { id: ${gqlLiteral(sheet.id)} }, _set: ${sheetSet}) { id }`,
      );
    });
    if (!fields.length) return { newMatchDayIds: [] };
    const result = (await this.customQuery(
      `mutation {\n${fields.join("\n")}\n}`,
    )) as Record<string, object | null>;
    const missing = Object.entries(result)
      .filter(([, row]) => row === null)
      .map(([field]) => field);
    if (missing.length) {
      throw new Error(
        `League season update found no row for: ${missing.join(", ")}`,
      );
    }
    return {
      newMatchDayIds: save.flatMap((day, i) =>
        day.id === undefined
          ? [(result[`newDay${i}`] as { id: string }).id]
          : [],
      ),
    };
  }

  async getScrimSignupsWithPlayers(
    scrimId: string,
  ): Promise<ScrimSignupsWithPlayers[]> {
    const query = `
      query GetScrimSignupsWithPlayers {
        get_scrim_signups_with_players(args: { scrim_id_search: ${gqlString(scrimId)} }) {
          scrim_id
          date_time
          team_name
          signup_player_id
          signup_player_discord_id
          signup_player_display_name
          player_one_id
          player_one_discord_id
          player_one_display_name
          player_one_overstat_id
          player_one_elo
          player_two_id
          player_two_discord_id
          player_two_display_name
          player_two_overstat_id
          player_two_elo
          player_three_id
          player_three_discord_id
          player_three_display_name
          player_three_overstat_id
          player_three_elo
        }
      }
    `;

    const result: JSONValue = await this.customQuery(query);
    const returnedData: {
      get_scrim_signups_with_players: ScrimSignupsWithPlayers[];
    } = result as unknown as {
      get_scrim_signups_with_players: ScrimSignupsWithPlayers[];
    };
    return returnedData.get_scrim_signups_with_players;
  }

  // to be called if user role is admin
  changeTeamNameNoAuth(
    scrimId: string,
    oldTeamName: string,
    newTeamName: string,
  ): Promise<JSONValue> {
    return this.update(
      DbTable.scrimSignups,
      {
        operator: "and",
        expressions: [
          {
            fieldName: "scrim_id",
            comparator: "eq",
            value: scrimId,
          },
          {
            fieldName: "team_name",
            comparator: "eq",
            value: oldTeamName,
          },
        ],
      },
      { team_name: newTeamName },
      [
        "team_name",
        "player_one_id",
        "player_two_id",
        "player_three_id",
        "scrim_id",
      ],
    ) as Promise<
      {
        team_name: string;
        player_one_id: string;
        player_two_id: string;
        player_three_id: string;
        scrim_id: string;
      }[]
    >;
  }

  async setPrio(
    playerIds: string[],
    startDate: Date,
    endDate: Date,
    amount: number,
    reason: string,
  ): Promise<string[]> {
    return this.post(
      DbTable.prio,
      playerIds.map((playerId) => ({
        player_id: playerId,
        start_date: startDate,
        end_date: endDate,
        amount,
        reason,
      })),
    );
  }

  async addBans(
    playerIds: string[],
    startDate: Date,
    endDate: Date,
    reason: string,
  ): Promise<string[]> {
    return this.post(
      DbTable.scrimBans,
      playerIds.map((playerId) => ({
        player_id: playerId,
        start_date: startDate,
        end_date: endDate,
        reason,
      })),
    );
  }

  abstract expungePrio(prioIds: string[]): Promise<ExpungedPlayerPrio[]>;
  abstract expungeBans(banIds: string[]): Promise<
    {
      playerDiscordId: string;
      playerDisplayName: string;
      endDate: Date;
    }[]
  >;

  async getPrio(
    date: Date,
  ): Promise<
    { id: string; discordId: string; amount: number; reason: string }[]
  > {
    const dbData = await this.get(
      DbTable.prio,
      {
        operator: "and",
        expressions: [
          {
            fieldName: "start_date",
            comparator: "lte",
            value: date,
          },
          {
            fieldName: "end_date",
            comparator: "gte",
            value: date,
          },
        ],
      },
      [{ player: ["discord_id", "id"] }, "amount", "reason"],
    );
    return dbData.map(({ player, amount, reason }) => ({
      id: player.id as string,
      discordId: player.discord_id as string,
      amount: amount as number,
      reason: reason as string,
    }));
  }

  async getBans(
    date: Date,
    players: Player[],
  ): Promise<{ id: string; name: string; reason: string }[]> {
    const dbData = await this.get(
      DbTable.scrimBans,
      {
        operator: "and",
        expressions: [
          {
            fieldName: "start_date",
            comparator: "lte",
            value: date,
          },
          {
            fieldName: "end_date",
            comparator: "gte",
            value: date,
          },
          {
            operator: "or",
            expressions: players.map((player) => ({
              fieldName: "player_id",
              comparator: "eq",
              value: player.id,
            })),
          },
        ],
      },
      [{ player: ["display_name", "id"] }, "reason"],
    );
    return dbData.map(({ player, reason }) => ({
      id: player.id as string,
      name: player.display_name as string,
      reason: reason as string,
    }));
  }

  async getRolePermissions(): Promise<RolePermission[]> {
    const results = await this.get(DbTable.rolePermissions, undefined, [
      "discord_role_id",
      "role_name",
      "permission",
      "guild_id",
    ]);
    return results
      .filter((row) => isPermission(row.permission))
      .map((row) => ({
        discordRoleId: row.discord_role_id as string,
        roleName: row.role_name as string,
        permission: row.permission as Permission,
        guildId: (row.guild_id as string | null) ?? null,
      }));
  }

  // Upserts on (discord_role_id, permission), so granting a role that already
  // has the permission just refreshes its name instead of failing.
  async addRolePermissions(rows: RolePermission[]): Promise<string[]> {
    if (rows.length === 0) {
      return [];
    }
    const objects = rows.map((row) => {
      if (!isPermission(row.permission)) {
        throw new Error(`Unknown permission: ${row.permission}`);
      }
      // permission is a Hasura enum (permissions_enum), so it goes in as a bare
      // literal; validated above, so it can't inject anything.
      const fields = [
        `discord_role_id: ${gqlString(row.discordRoleId)}`,
        `role_name: ${gqlString(row.roleName)}`,
        `permission: ${row.permission}`,
      ];
      if (row.guildId) {
        fields.push(`guild_id: ${gqlString(row.guildId)}`);
      }
      return `{ ${fields.join(", ")} }`;
    });
    const query = `
      mutation {
        insert_role_permissions(
          objects: [${objects.join(", ")}]
          on_conflict: {
            constraint: role_permissions_discord_role_id_permission_key
            update_columns: [role_name]
          }
        ) {
          returning {
            id
          }
        }
      }
    `;
    const result = (await this.customQuery(query)) as {
      insert_role_permissions: { returning: { id: string }[] };
    };
    return result.insert_role_permissions.returning.map((row) => row.id);
  }

  async removeRolePermissions(
    discordRoleIds: string[],
    permission: Permission,
  ): Promise<string[]> {
    if (!isPermission(permission)) {
      throw new Error(`Unknown permission: ${permission}`);
    }
    if (discordRoleIds.length === 0) {
      return [];
    }
    const query = `
      mutation {
        delete_role_permissions(
          where: {
            discord_role_id: { _in: [${discordRoleIds.map(gqlString).join(",")}] }
            permission: { _eq: ${permission} }
          }
        ) {
          returning {
            id
          }
        }
      }
    `;
    const result = (await this.customQuery(query)) as {
      delete_role_permissions: { returning: { id: string }[] };
    };
    return result.delete_role_permissions.returning.map((row) => row.id);
  }

  /**
   * Inserts a league team, its three players and, when given, its league
   * application, in one GraphQL request. Hasura runs every field of one
   * mutation in a single transaction, so either all of it is saved or none
   * of it is. Storing an application also locks its form, so its questions can't
   * change under answers that exist.
   *
   * Before saving, refuses the signup when any of the players is already on a
   * team this season that hasn't dropped or been rejected in review, so a
   * retried or repeated signup can't make a second team. The signup number is counted in that same
   * read, so nothing that can fail runs after the team is saved.
   */
  async insertLeagueSignup(
    seasonId: string,
    team: {
      teamName: string;
      daysUnableToPlay: string;
      compKnowledge: string;
      additionalComments: string | null;
    },
    players: LeagueTeamPlayerInsert[],
    application?: {
      formId: string;
      /** The form's updatedAt the answers were checked against. */
      formUpdatedAt: string;
      answers: LeagueApplicationAnswers;
      submittedByPlayerId: string;
    },
  ): Promise<{ teamId: string; signupNumber: number }> {
    const submittedAt = new Date();
    const activeTeams = activeLeagueTeams(seasonId);
    const before = (await this.customQuery(`
      query LeagueSignupCheck {
        league_teams_aggregate(where: ${activeTeams}) {
          aggregate {
            count
          }
        }
        league_team_players(
          where: {
            player_id: { _in: ${gqlLiteral(players.map((p) => p.playerId))} }
            league_team: ${activeTeams}
          }
        ) {
          player {
            display_name
          }
          league_team {
            team_name
          }
        }
      }
    `)) as {
      league_teams_aggregate: { aggregate: { count: number } };
      league_team_players: {
        player: { display_name: string | null };
        league_team: { team_name: string };
      }[];
    };
    throwIfPlayersTaken(
      before.league_team_players,
      " If that team is yours, it's already signed up.",
    );

    // Nested inserts: Hasura inserts the team, then its players and
    // application with the team id Postgres generated.
    const teamRow = gqlLiteral({
      season_id: seasonId,
      team_name: team.teamName,
      days_unable_to_play: team.daysUnableToPlay,
      comp_knowledge: team.compKnowledge,
      additional_comments: team.additionalComments,
      status: "pending",
      submitted_at: submittedAt.toISOString(),
      league_team_players: {
        data: players.map((p) => ({
          player_id: p.playerId,
          slot: p.slot,
          apex_rank: p.apexRank,
          platform: p.platform,
          prev_season_division: p.prevSeasonDivision,
          prev_season_team_name: p.prevSeasonTeamName ?? null,
          elo: p.elo ?? null,
        })),
      },
      ...(application && {
        application: {
          data: {
            form_id: application.formId,
            // Fails the form version key if the form was edited since.
            form_updated_at: application.formUpdatedAt,
            answers: application.answers as GqlInput,
            submitted_by_player_id: application.submittedByPlayerId,
          },
        },
      }),
    });
    const lockForm = application
      ? `
        update_league_application_forms(
          where: { id: { _eq: ${gqlLiteral(application.formId)} }, locked_at: { _is_null: true } }
          _set: { locked_at: "now" }
        ) {
          affected_rows
        }`
      : "";

    const inserted = (await this.customQuery(`
      mutation InsertLeagueSignup {
        insert_league_teams_one(object: ${teamRow}) {
          id
        }${lockForm}
      }
    `)) as { insert_league_teams_one: { id: string } };
    const teamId = inserted.insert_league_teams_one.id;

    // Teams signed up before this one, plus this one. Two signups at the same
    // moment can share a number; it's only used in the signup reply.
    const signupNumber = before.league_teams_aggregate.aggregate.count + 1;

    return { teamId, signupNumber };
  }

  /**
   * A league team as signed up: its fields, its players in slot order and,
   * when the season had a form, its application (without the review's score
   * and notes). Null when there's no such team.
   */
  async getLeagueTeamSignup(
    teamId: string,
  ): Promise<LeagueTeamSignupRow | null> {
    const result = (await this.customQuery(`
      query GetLeagueTeamSignup {
        league_teams_by_pk(id: ${gqlLiteral(teamId)}) {
          id
          season_id
          team_name
          days_unable_to_play
          comp_knowledge
          additional_comments
          status
          league_season { signup_end_date signup_prio_end_date start_date }
          league_team_players(order_by: { slot: asc }) {
            slot
            apex_rank
            platform
            prev_season_division
            prev_season_team_name
            elo
            player { id discord_id display_name overstat_id }
          }
          application { form_id answers updated_at review_status }
        }
      }
    `)) as unknown as {
      league_teams_by_pk: {
        id: string;
        season_id: string;
        team_name: string;
        days_unable_to_play: string;
        comp_knowledge: string;
        additional_comments: string | null;
        status: string;
        league_season: {
          signup_end_date: string;
          signup_prio_end_date: string;
          start_date: string;
        };
        league_team_players: {
          slot: number;
          apex_rank: string;
          platform: string;
          prev_season_division: string;
          prev_season_team_name: string | null;
          elo: number | string | null;
          player: {
            id: string;
            discord_id: string;
            display_name: string | null;
            overstat_id: string | null;
          };
        }[];
        application: {
          form_id: string;
          answers: LeagueApplicationAnswers;
          updated_at: string;
          review_status: string;
        } | null;
      } | null;
    };
    const team = result.league_teams_by_pk;
    if (!team) {
      return null;
    }
    return {
      teamId: team.id,
      seasonId: team.season_id,
      teamName: team.team_name,
      daysUnableToPlay: team.days_unable_to_play,
      compKnowledge: team.comp_knowledge,
      additionalComments: team.additional_comments,
      status: team.status,
      signupEndDate: team.league_season.signup_end_date,
      signupPrioEndDate: team.league_season.signup_prio_end_date,
      startDate: team.league_season.start_date,
      players: team.league_team_players.map((row) => ({
        slot: row.slot,
        apexRank: row.apex_rank,
        platform: row.platform,
        prevSeasonDivision: row.prev_season_division,
        prevSeasonTeamName: row.prev_season_team_name,
        elo: row.elo === null ? null : Number(row.elo),
        playerId: row.player.id,
        discordId: row.player.discord_id,
        displayName: row.player.display_name,
        overstatId: row.player.overstat_id,
      })),
      application: team.application
        ? {
            formId: team.application.form_id,
            answers: team.application.answers,
            updatedAt: team.application.updated_at,
            reviewStatus: team.application.review_status,
          }
        : null,
    };
  }

  /**
   * Changes a signed-up team: its fields, its three players (by slot) and,
   * when given, its application answers, in one GraphQL request (one
   * transaction). Only a team with an application can be edited this way:
   * the application's updated_at, as the editor loaded it, guards the edit.
   *
   * The first statement claims the application by moving its updated_at
   * from `loadedUpdatedAt` to a new timestamp, and only while the team
   * hasn't dropped. Every later statement applies only when the application
   * carries that new timestamp, so if the claim matched nothing (a teammate
   * saved first), nothing changes. Two edits at once queue on the
   * application row; the second then finds the old updated_at gone.
   *
   * `history` is written in the same request, as a league_team_signup_history
   * row stamped with the new updated_at; a last statement deletes it again if
   * the claim matched nothing, so a refused edit leaves no history.
   *
   * With `resetReview`, the claim also sets review_status back to pending,
   * so reviewers look at the changed signup again. Its review score and notes
   * stay. A review records only against the updated_at it was loaded with
   * (see LeagueApplicationRepository.setReview), so a review that was open
   * during the edit is refused rather than landing on answers it didn't see.
   *
   * Like a signup, refuses players already on another team this season that
   * hasn't dropped or been rejected in review.
   *
   * Returns the application's new updated_at, or null when nothing changed.
   */
  async updateLeagueSignup(
    teamId: string,
    seasonId: string,
    team: {
      teamName: string;
      daysUnableToPlay: string;
      compKnowledge: string;
      additionalComments: string | null;
    },
    players: LeagueTeamPlayerInsert[],
    loadedUpdatedAt: string,
    answers?: LeagueApplicationAnswers,
    options: {
      resetReview?: boolean;
      history?: LeagueTeamSignupHistoryInsert;
      /** Marks this pending edit request approved, in the same transaction. */
      approveRequest?: {
        id: string;
        decidedByPlayerId: string | null;
        note: string | null;
      };
    } = {},
  ): Promise<string | null> {
    await this.refusePlayersOnOtherTeams(
      seasonId,
      players.map((p) => p.playerId),
      teamId,
    );
    const stamp = new Date().toISOString();
    const claimed = `league_team: { application: { updated_at: { _eq: ${gqlLiteral(stamp)} } } }`;
    const playerUpdates = players
      .map(
        (p) => `
        slot${p.slot}: update_league_team_players(
          where: { team_id: { _eq: ${gqlLiteral(teamId)} }, slot: { _eq: ${gqlLiteral(p.slot)} }, ${claimed} }
          _set: ${gqlLiteral({
            player_id: p.playerId,
            apex_rank: p.apexRank,
            platform: p.platform,
            prev_season_division: p.prevSeasonDivision,
            prev_season_team_name: p.prevSeasonTeamName ?? null,
            elo: p.elo ?? null,
          })}
        ) {
          affected_rows
        }`,
      )
      .join("");
    const { approveRequest } = options;
    // An approval goes first, under the same conditions as the claim, and the
    // claim then needs it to have taken: the request is approved exactly when
    // the change is applied, with no window where it shows approved but
    // isn't, and nothing to roll back.
    const approve = approveRequest
      ? `
        approve: update_league_signup_edit_requests(
          where: {
            id: { _eq: ${gqlLiteral(approveRequest.id)} }
            team_id: { _eq: ${gqlLiteral(teamId)} }
            status: { _eq: "pending" }
            league_team: {
              status: { _neq: "dropped" }
              application: { updated_at: { _eq: ${gqlLiteral(loadedUpdatedAt)} } }
            }
          }
          _set: ${gqlLiteral({
            status: "approved",
            decided_by_player_id: approveRequest.decidedByPlayerId,
            decided_at: stamp,
            decision_note: approveRequest.note,
          })}
        ) {
          affected_rows
        }`
      : "";
    const approved = approveRequest
      ? `league_signup_edit_requests: { id: { _eq: ${gqlLiteral(approveRequest.id)} }, status: { _eq: "approved" }, decided_at: { _eq: ${gqlLiteral(stamp)} } }`
      : "";
    const result = (await this.customQuery(`
      mutation UpdateLeagueSignup {${approve}
        claim: update_league_team_applications(
          where: {
            team_id: { _eq: ${gqlLiteral(teamId)} }
            updated_at: { _eq: ${gqlLiteral(loadedUpdatedAt)} }
            league_team: { status: { _neq: "dropped" } ${approved} }
          }
          _set: ${gqlLiteral({
            updated_at: stamp,
            ...(answers && { answers: answers as GqlInput }),
            ...(options.resetReview && { review_status: "pending" }),
          })}
        ) {
          affected_rows
          returning {
            updated_at
          }
        }
        team: update_league_teams(
          where: {
            id: { _eq: ${gqlLiteral(teamId)} }
            application: { updated_at: { _eq: ${gqlLiteral(stamp)} } }
          }
          _set: ${gqlLiteral({
            team_name: team.teamName,
            days_unable_to_play: team.daysUnableToPlay,
            comp_knowledge: team.compKnowledge,
            additional_comments: team.additionalComments,
          })}
        ) {
          affected_rows
        }${playerUpdates}${options.history ? historyStatements(teamId, stamp, options.history) : ""}
      }
    `)) as unknown as {
      claim: { affected_rows: number; returning: { updated_at: string }[] };
    };
    // The stored value, as Hasura formats it ("...00.12+00:00"), so the
    // caller can pass it back and match what a fresh read returns.
    return result.claim.returning[0]?.updated_at ?? null;
  }

  /**
   * Stores a team's request to change its signup, marking any request of
   * the team's still pending as replaced, in one transaction: a team has at
   * most one open request (league_signup_edit_requests_one_pending_idx).
   */
  async insertLeagueSignupEditRequest(request: {
    teamId: string;
    requestedByPlayerId: string;
    previous: GqlInput;
    proposed: GqlInput;
    baseUpdatedAt: string;
  }): Promise<string> {
    const result = (await this.customQuery(`
      mutation InsertLeagueSignupEditRequest {
        replace: update_league_signup_edit_requests(
          where: {
            team_id: { _eq: ${gqlLiteral(request.teamId)} }
            status: { _eq: "pending" }
          }
          _set: { status: "replaced", decided_at: "now" }
        ) {
          affected_rows
        }
        insert_league_signup_edit_requests_one(
          object: ${gqlLiteral({
            team_id: request.teamId,
            requested_by_player_id: request.requestedByPlayerId,
            previous: request.previous,
            proposed: request.proposed,
            base_updated_at: request.baseUpdatedAt,
          })}
        ) {
          id
        }
      }
    `)) as unknown as {
      insert_league_signup_edit_requests_one: { id: string };
    };
    return result.insert_league_signup_edit_requests_one.id;
  }

  /** Signup edit requests, newest first, filtered by any of id, team, season and status. */
  async getLeagueSignupEditRequests(filter: {
    id?: string;
    teamId?: string;
    seasonId?: string;
    status?: LeagueSignupEditRequestStatus;
  }): Promise<LeagueSignupEditRequestRow[]> {
    const where: string[] = [];
    if (filter.id !== undefined) {
      where.push(`id: { _eq: ${gqlLiteral(filter.id)} }`);
    }
    if (filter.teamId !== undefined) {
      where.push(`team_id: { _eq: ${gqlLiteral(filter.teamId)} }`);
    }
    if (filter.seasonId !== undefined) {
      where.push(
        `league_team: { season_id: { _eq: ${gqlLiteral(filter.seasonId)} } }`,
      );
    }
    if (filter.status !== undefined) {
      where.push(`status: { _eq: ${gqlLiteral(filter.status)} }`);
    }
    const result = (await this.customQuery(`
      query GetLeagueSignupEditRequests {
        league_signup_edit_requests(
          where: { ${where.join(", ")} }
          order_by: { requested_at: desc }
        ) {
          id
          team_id
          league_team { team_name season_id }
          requested_by_player_id
          requested_by { discord_id display_name }
          requested_at
          previous
          proposed
          base_updated_at
          status
          decided_by_player_id
          decided_by { display_name }
          decided_at
          decision_note
        }
      }
    `)) as unknown as {
      league_signup_edit_requests: {
        id: string;
        team_id: string;
        league_team: { team_name: string; season_id: string };
        requested_by_player_id: string;
        requested_by: { discord_id: string; display_name: string | null };
        requested_at: string;
        previous: unknown;
        proposed: unknown;
        base_updated_at: string;
        status: LeagueSignupEditRequestStatus;
        decided_by_player_id: string | null;
        decided_by: { display_name: string | null } | null;
        decided_at: string | null;
        decision_note: string | null;
      }[];
    };
    return result.league_signup_edit_requests.map((row) => ({
      id: row.id,
      teamId: row.team_id,
      teamName: row.league_team.team_name,
      seasonId: row.league_team.season_id,
      requestedByPlayerId: row.requested_by_player_id,
      requestedByDiscordId: row.requested_by.discord_id,
      requestedByName: row.requested_by.display_name,
      requestedAt: row.requested_at,
      previous: row.previous,
      proposed: row.proposed,
      baseUpdatedAt: row.base_updated_at,
      status: row.status,
      decidedByPlayerId: row.decided_by_player_id,
      decidedByName: row.decided_by?.display_name ?? null,
      decidedAt: row.decided_at,
      decisionNote: row.decision_note,
    }));
  }

  /**
   * Moves a request from `from` to `to`, recording who and why. Returns
   * false when the request wasn't in `from` (someone else decided it first).
   */
  async setLeagueSignupEditRequestStatus(
    id: string,
    from: LeagueSignupEditRequestStatus,
    to: LeagueSignupEditRequestStatus,
    decision: { decidedByPlayerId: string | null; note: string | null },
  ): Promise<boolean> {
    const result = (await this.customQuery(`
      mutation SetLeagueSignupEditRequestStatus {
        update_league_signup_edit_requests(
          where: { id: { _eq: ${gqlLiteral(id)} }, status: { _eq: ${gqlLiteral(from)} } }
          _set: ${gqlLiteral({
            status: to,
            decided_by_player_id: decision.decidedByPlayerId,
            decided_at: to === "pending" ? null : new Date().toISOString(),
            decision_note: decision.note,
          })}
        ) {
          affected_rows
        }
      }
    `)) as unknown as {
      update_league_signup_edit_requests: { affected_rows: number };
    };
    return result.update_league_signup_edit_requests.affected_rows === 1;
  }

  /**
   * League teams' signup change history, oldest first: for one team or
   * several, and only changes after `after` when given.
   */
  async getLeagueTeamSignupHistory(
    teamIds: string[],
    after?: string,
  ): Promise<LeagueTeamSignupHistoryRow[]> {
    const where = [`team_id: { _in: ${gqlLiteral(teamIds)} }`];
    if (after) {
      where.push(`changed_at: { _gt: ${gqlLiteral(after)} }`);
    }
    const result = (await this.customQuery(`
      query GetLeagueTeamSignupHistory {
        league_team_signup_history(
          where: { ${where.join(", ")} }
          order_by: [{ changed_at: asc }, { id: asc }]
        ) {
          id
          team_id
          changed_at
          changed_by { discord_id display_name }
          source
          request_id
          approved_by { display_name }
          before
          after
          changed_fields
          review_status_before
          review_status_after
        }
      }
    `)) as unknown as {
      league_team_signup_history: {
        id: string;
        team_id: string;
        changed_at: string;
        changed_by: { discord_id: string; display_name: string | null };
        source: "team_edit" | "approved_request";
        request_id: string | null;
        approved_by: { display_name: string | null } | null;
        before: unknown;
        after: unknown;
        changed_fields: string[];
        review_status_before: string;
        review_status_after: string;
      }[];
    };
    return result.league_team_signup_history.map((row) => ({
      id: row.id,
      teamId: row.team_id,
      changedAt: row.changed_at,
      changedByDiscordId: row.changed_by.discord_id,
      changedByName: row.changed_by.display_name,
      source: row.source,
      requestId: row.request_id,
      approvedByName: row.approved_by?.display_name ?? null,
      before: row.before,
      after: row.after,
      changedFields: row.changed_fields,
      reviewStatusBefore: row.review_status_before,
      reviewStatusAfter: row.review_status_after,
    }));
  }

  /**
   * Throws, naming them, when any of these players is on a team this season
   * that hasn't dropped or been rejected in review (other than `exceptTeamId`).
   */
  private async refusePlayersOnOtherTeams(
    seasonId: string,
    playerIds: string[],
    exceptTeamId: string,
  ): Promise<void> {
    await this.refuseOnOtherTeams(
      seasonId,
      `player_id: { _in: ${gqlLiteral(playerIds)} }`,
      exceptTeamId,
    );
  }

  /**
   * As refusePlayersOnOtherTeams, by Discord ID: for players who may not
   * have a players row yet, such as those named in a signup edit request.
   */
  async refuseDiscordIdsOnOtherTeams(
    seasonId: string,
    discordIds: string[],
    exceptTeamId: string,
  ): Promise<void> {
    await this.refuseOnOtherTeams(
      seasonId,
      `player: { discord_id: { _in: ${gqlLiteral(discordIds)} } }`,
      exceptTeamId,
    );
  }

  private async refuseOnOtherTeams(
    seasonId: string,
    playerWhere: string,
    exceptTeamId: string,
  ): Promise<void> {
    const result = (await this.customQuery(`
      query LeagueSignupEditCheck {
        league_team_players(
          where: {
            ${playerWhere}
            league_team: { _and: [${activeLeagueTeams(seasonId)}, { id: { _neq: ${gqlLiteral(exceptTeamId)} } }] }
          }
        ) {
          player {
            display_name
          }
          league_team {
            team_name
          }
        }
      }
    `)) as unknown as {
      league_team_players: {
        player: { display_name: string | null };
        league_team: { team_name: string };
      }[];
    };
    throwIfPlayersTaken(result.league_team_players, "");
  }

  /**
   * The team a typed name means in a season (see leagueTeamsNamed). Null when
   * there's none, or several and not exactly one is spelled as typed.
   */
  async getLeagueTeamIdByName(
    seasonId: string,
    teamName: string,
  ): Promise<string | null> {
    const teams = await this.leagueTeamsNamed(seasonId, teamName);
    const matches =
      teams.length > 1
        ? teams.filter((team) => team.team_name.trim() === teamName.trim())
        : teams;
    return matches.length === 1 ? matches[0].id : null;
  }

  /** Whether a team in the season goes by this name (see leagueTeamsNamed). */
  async hasLeagueTeamNamed(
    seasonId: string,
    teamName: string,
  ): Promise<boolean> {
    return (await this.leagueTeamsNamed(seasonId, teamName)).length > 0;
  }

  /**
   * The season's teams that go by a typed name, ignoring case and spaces
   * around it. Teams that dropped out don't count.
   */
  private async leagueTeamsNamed(
    seasonId: string,
    teamName: string,
  ): Promise<{ id: string; team_name: string }[]> {
    const teams = (await this.get(
      DbTable.leagueTeams,
      {
        operator: "and",
        expressions: [
          { fieldName: "season_id", comparator: "eq", value: seasonId },
          { fieldName: "status", comparator: "neq", value: "dropped" },
        ],
      },
      ["id", "team_name"],
    )) as { id: string; team_name: string }[];
    // Compared here rather than with _ilike, where % and _ in a name are wildcards.
    const normalize = (name: string) => name.trim().toLowerCase();
    return teams.filter(
      (team) => normalize(team.team_name) === normalize(teamName),
    );
  }

  async insertLeagueSubRequest(data: LeagueSubRequestInsert): Promise<string> {
    const [id] = await this.post(DbTable.leagueSubRequests, [
      {
        season_id: data.seasonId,
        team_id: data.teamId,
        team_name: data.teamName,
        division: data.division,
        week_number: data.weekNumber,
        player_out_id: data.playerOutId,
        player_in_id: data.playerInId,
        player_in_division: data.playerInDivision,
        requested_by_id: data.requestedById,
        additional_comments: data.additionalComments,
        status: "pending",
        submitted_at: new Date(),
      },
    ]);
    return id;
  }

  async insertLeagueRosterChange(
    data: LeagueRosterChangeInsert,
  ): Promise<string> {
    const [id] = await this.post(DbTable.leagueRosterChanges, [
      {
        season_id: data.seasonId,
        team_id: data.teamId,
        team_name: data.teamName,
        division: data.division,
        player_out_id: data.playerOutId,
        player_in_id: data.playerInId,
        requested_by_id: data.requestedById,
        additional_comments: data.additionalComments,
        status: "pending",
        submitted_at: new Date(),
      },
    ]);
    return id;
  }

  /** Every team in a season that hasn't dropped, with its players. */
  async getLeagueTeamRosters(seasonId: string): Promise<LeagueTeamRoster[]> {
    const result = (await this.customQuery(`
      query GetLeagueTeamRosters {
        league_teams(
          where: { season_id: { _eq: ${gqlLiteral(seasonId)} }, status: { _neq: "dropped" } }
          order_by: [{ submitted_at: asc }, { id: asc }]
        ) {
          id
          team_name
          application { review_status }
          league_team_players(order_by: { slot: asc }) {
            player { discord_id display_name }
          }
        }
      }
    `)) as unknown as {
      league_teams: {
        id: string;
        team_name: string;
        application: { review_status: ApplicationReviewStatus } | null;
        league_team_players: {
          player: { discord_id: string; display_name: string | null };
        }[];
      }[];
    };
    return result.league_teams.map((team) => ({
      teamId: team.id,
      teamName: team.team_name,
      reviewStatus: team.application?.review_status ?? null,
      players: team.league_team_players.map(({ player }) => ({
        discordId: player.discord_id,
        name: player.display_name,
      })),
    }));
  }

  private generatePlayerUpdateQuery(
    player: PlayerInsert,
    uniqueQueryName: string,
  ) {
    const overstatSet = player.overstatId
      ? `overstat_id: ${gqlString(player.overstatId)}`
      : "";
    const eloSet = player.elo ? `elo: ${player.elo}` : "";
    return `
      update_player_${uniqueQueryName}: update_players(
         where: {discord_id: {_eq: ${gqlString(player.discordId)}}},
          _set: {
            display_name: ${gqlString(player.displayName)},
            ${overstatSet}${overstatSet && eloSet ? "," : ""}
            ${eloSet}
          }
        ) {
          affected_rows
        }
    `;
  }
}

/**
 * Where-clause for teams still in this season: not dropped, and not turned
 * down in review, so a rejected team's players can sign up again on a new team.
 */
function activeLeagueTeams(seasonId: string): string {
  return `{ season_id: { _eq: ${gqlString(seasonId)} }, status: { _neq: "dropped" }, _not: { application: { review_status: { _eq: "rejected" } } } }`;
}

function throwIfPlayersTaken(
  taken: {
    player: { display_name: string | null };
    league_team: { team_name: string };
  }[],
  hint: string,
): void {
  if (taken.length > 0) {
    const who = taken
      .map(
        (row) =>
          `${row.player.display_name ?? "A player"} is already on ${row.league_team.team_name}`,
      )
      .join("; ");
    throw new Error(`${who} this season.${hint}`);
  }
}

/**
 * GraphQL mutation fields that record a signup change in
 * league_team_signup_history, for a mutation whose first statement claims the
 * team's application by setting its updated_at to `stamp`: the row is
 * inserted, then deleted again unless the claim took. Hasura runs a
 * mutation's fields in order, in one transaction.
 */
export function historyStatements(
  teamId: string,
  stamp: string,
  history: LeagueTeamSignupHistoryInsert,
): string {
  const id = crypto.randomUUID();
  return `
        history: insert_league_team_signup_history_one(
          object: ${gqlLiteral({
            id,
            team_id: teamId,
            changed_by_player_id: history.changedByPlayerId,
            source: history.source,
            request_id: history.requestId,
            approved_by_player_id: history.approvedByPlayerId,
            before: history.before as GqlInput,
            after: history.after as GqlInput,
            changed_fields: history.changedFields,
            review_status_before: history.reviewStatusBefore,
            review_status_after: history.reviewStatusAfter,
            application_updated_at: stamp,
          })}
        ) {
          id
        }
        unclaimed: delete_league_team_signup_history(
          where: {
            id: { _eq: ${gqlLiteral(id)} }
            _not: { league_team: { application: { updated_at: { _eq: ${gqlLiteral(stamp)} } } } }
          }
        ) {
          affected_rows
        }`;
}

function matchDayStarts(
  day: LeagueMatchDayWrite,
): { division: string; starts_at: string }[] {
  return LEAGUE_DIVISIONS.map((division) => ({
    division,
    starts_at: day.startTimes[division].toISOString(),
  }));
}

/** A new league_match_days row with its starts, for a nested insert. */
function matchDayObject(day: LeagueMatchDayWrite) {
  return {
    type: day.type,
    number: day.number,
    starts: { data: matchDayStarts(day) },
  };
}
