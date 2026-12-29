/**
 * Runtime-neutral entry point: `@vesa-gg/core/web`.
 *
 * Everything here uses web-standard APIs only (fetch, Web Crypto, URL), so it
 * runs in Node and in Cloudflare Workers alike. CI bundles this file for a
 * non-Node target to keep it that way. Node-only services (MmrService's file
 * cache, HuggingFaceService's undici agent) are exported from the root entry
 * point only.
 */

// Types
export * from "./types/discord-ref";
export * from "./types/notifications";

// DB layer
export * from "./db/db";
export * from "./db/nhost.db";
export * from "./db/types";
export * from "./db/table.interfaces";
export * from "./db/graphql-literal";

// Models
export * from "./models/Player";
export * from "./models/Permission";
export * from "./models/Prio";
export * from "./models/Role";
export * from "./models/Scrims";
export * from "./models/league-models";
export * from "./models/league-schedule";
export * from "./models/league-teams";
export * from "./models/league-application";
export * from "./models/league-signup-history";
export * from "./models/lobby-board";
export * from "./models/overstatModels";

// Services
export * from "./services/auth";
export * from "./services/ban";
export * from "./services/league";
export * from "./services/league-application";
export * from "./services/league-season";
export * from "./services/lobby-board";
export * from "./services/overstat";
export * from "./services/prio";
export * from "./services/rosters";
export * from "./services/scrim-service";
export * from "./services/signups";
export * from "./services/static-values";

// Google Sheets (fetch + Web Crypto)
export * from "./google/sheets-client";

// Repositories
export * from "./repositories/league-application.repository";
export * from "./repositories/lobby-board.repository";
export * from "./repositories/league-data.repository";
export * from "./repositories/league-db.repository";
export * from "./repositories/league-sheet.repository";
export * from "./repositories/mirror-league.repository";
export {
  REVIEW_BOARD_SUBSCRIPTION,
  toReviewBoardRows,
} from "./repositories/review-board";

// Utility
export * from "./utility/time";
export * from "./utility/utility";
export * from "./utility/sheet-helper";
