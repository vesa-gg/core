/**
 * Minimal Google Sheets v4 client built on `fetch` and Web Crypto only, so
 * it runs unchanged in Node (scrim-bot) and in Cloudflare Workers (VESAWeb).
 * Replaces `@googleapis/sheets` + `google-auth-library`, which are Node-only
 * and read the service-account key from a file path. Authenticates as a
 * service account (see ./auth.ts).
 */
import {
  AccessTokenProvider,
  ServiceAccountCredentials,
  ServiceAccountCredentialsSource,
  ServiceAccountTokenProvider,
  googleApiRequest,
} from "./auth";

export { ServiceAccountCredentials, ServiceAccountCredentialsSource };

export const SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets";
const SHEETS_BASE_URL = "https://sheets.googleapis.com/v4/spreadsheets";

export type SheetCell = string | number;

export interface SheetsAppendResult {
  /** A1 range the appended row landed in, e.g. `'Discord Submittals'!A5:AA5`. */
  updatedRange: string | null;
}

/**
 * The Sheets operations the league repository uses. Kept as an interface so
 * tests (and any future non-Google sink) can substitute their own.
 */
export interface SheetsClient {
  appendRow(
    spreadsheetId: string,
    range: string,
    row: SheetCell[],
  ): Promise<SheetsAppendResult>;
  getValues(spreadsheetId: string, range: string): Promise<string[][]>;
  getSheetTitles(spreadsheetId: string): Promise<string[]>;
}

export class GoogleSheetsClient implements SheetsClient {
  private tokens: AccessTokenProvider;

  /**
   * @param credentialsSource the service-account key JSON (only
   *   `client_email` and `private_key` are read), or a loader for it
   * @param fetchImpl injectable for tests; defaults to the global `fetch`
   */
  constructor(
    credentialsSource: ServiceAccountCredentialsSource,
    private fetchImpl: typeof fetch = (input, init) => fetch(input, init),
  ) {
    this.tokens = new ServiceAccountTokenProvider(
      credentialsSource,
      [SHEETS_SCOPE],
      fetchImpl,
    );
  }

  async appendRow(
    spreadsheetId: string,
    range: string,
    row: SheetCell[],
  ): Promise<SheetsAppendResult> {
    const url =
      `${SHEETS_BASE_URL}/${encodeURIComponent(spreadsheetId)}` +
      `/values/${encodeURIComponent(range)}:append` +
      `?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;
    const data = await this.request<{
      updates?: { updatedRange?: string | null };
    }>(url, {
      method: "POST",
      body: JSON.stringify({ values: [row] }),
    });
    return { updatedRange: data.updates?.updatedRange ?? null };
  }

  async getValues(spreadsheetId: string, range: string): Promise<string[][]> {
    const url =
      `${SHEETS_BASE_URL}/${encodeURIComponent(spreadsheetId)}` +
      `/values/${encodeURIComponent(range)}`;
    const data = await this.request<{ values?: string[][] }>(url, {
      method: "GET",
    });
    return data.values ?? [];
  }

  async getSheetTitles(spreadsheetId: string): Promise<string[]> {
    const url =
      `${SHEETS_BASE_URL}/${encodeURIComponent(spreadsheetId)}` +
      `?fields=${encodeURIComponent("sheets.properties.title")}`;
    const data = await this.request<{
      sheets?: { properties?: { title?: string } }[];
    }>(url, { method: "GET" });
    return (data.sheets ?? [])
      .map((s) => s.properties?.title)
      .filter((title): title is string => !!title);
  }

  private request<T>(url: string, init: RequestInit): Promise<T> {
    return googleApiRequest<T>(
      this.tokens,
      this.fetchImpl,
      "Google Sheets",
      url,
      init,
    );
  }
}
