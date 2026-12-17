/**
 * Minimal Google Sheets v4 client built on `fetch` and Web Crypto only, so
 * it runs unchanged in Node (scrim-bot) and in Cloudflare Workers (VESAWeb).
 * Replaces `@googleapis/sheets` + `google-auth-library`, which are Node-only
 * and read the service-account key from a file path.
 *
 * Auth is the standard service-account flow: sign an RS256 JWT with the
 * account's private key, exchange it at Google's token endpoint for an
 * access token, and cache that token until shortly before it expires.
 */

export const SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SHEETS_BASE_URL = "https://sheets.googleapis.com/v4/spreadsheets";
const TOKEN_LIFETIME_SECONDS = 3600;
// Refresh this long before Google's expiry so an in-flight request never
// carries a token that expires mid-call.
const TOKEN_REFRESH_MARGIN_MS = 60_000;

/** The two fields this client needs from a service-account key JSON file. */
export interface ServiceAccountCredentials {
  client_email: string;
  private_key: string;
}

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
  /** Overwrites the cells of one row, starting at `range` (e.g. `Tab!B5`). */
  updateRow(
    spreadsheetId: string,
    range: string,
    row: SheetCell[],
  ): Promise<void>;
  getSheetTitles(spreadsheetId: string): Promise<string[]>;
  /**
   * Whether the service account can edit the spreadsheet (false when it can
   * only view it). Throws for any other failure, such as no access at all.
   */
  canEdit(spreadsheetId: string): Promise<boolean>;
}

// Derived rather than named: the package compiles without DOM lib types, and
// Node's `CryptoKey` type lives under `node:crypto`, which would tie this
// file's types to Node.
type SigningKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>;

/**
 * Either the parsed key JSON, or a loader called on first use. A loader keeps
 * a missing or unreadable key from failing at startup: as with the old
 * `google-auth-library` keyFile, the error surfaces on the first Sheets call.
 */
export type ServiceAccountCredentialsSource =
  ServiceAccountCredentials | (() => Promise<ServiceAccountCredentials>);

/** A failed Sheets API call, with Google's status code and error body. */
export class SheetsRequestError extends Error {
  constructor(
    public status: number,
    body: string,
  ) {
    super(`Google Sheets request failed (${status}): ${body}`);
    this.name = "SheetsRequestError";
  }
}

export class GoogleSheetsClient implements SheetsClient {
  private cachedToken: { value: string; expiresAt: number } | null = null;
  private credentials: Promise<ServiceAccountCredentials> | null = null;
  private cryptoKey: Promise<SigningKey> | null = null;

  /**
   * @param credentialsSource the service-account key JSON (only
   *   `client_email` and `private_key` are read), or a loader for it
   * @param fetchImpl injectable for tests; defaults to the global `fetch`
   */
  constructor(
    private credentialsSource: ServiceAccountCredentialsSource,
    private fetchImpl: typeof fetch = (input, init) => fetch(input, init),
  ) {
    if (typeof credentialsSource !== "function") {
      validateCredentials(credentialsSource);
    }
  }

  async appendRow(
    spreadsheetId: string,
    range: string,
    row: SheetCell[],
  ): Promise<SheetsAppendResult> {
    // OVERWRITE fills the first empty row below the table instead of
    // inserting a new one. Signup tabs are pre-formatted (data validation,
    // conditional formatting) a long way down; INSERT_ROWS pushed those rows
    // down and the inserted row copied the formatting of the row above it,
    // which is the header for the first signup. Past the end of the grid,
    // Sheets still adds rows, so a full tab keeps working.
    const url =
      `${SHEETS_BASE_URL}/${encodeURIComponent(spreadsheetId)}` +
      `/values/${encodeURIComponent(range)}:append` +
      `?valueInputOption=USER_ENTERED&insertDataOption=OVERWRITE`;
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

  async updateRow(
    spreadsheetId: string,
    range: string,
    row: SheetCell[],
  ): Promise<void> {
    // USER_ENTERED, as appendRow: cells are parsed as if typed, so callers
    // make free text formula-safe the same way.
    const url =
      `${SHEETS_BASE_URL}/${encodeURIComponent(spreadsheetId)}` +
      `/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`;
    await this.request(url, {
      method: "PUT",
      body: JSON.stringify({ range, majorDimension: "ROWS", values: [row] }),
    });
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

  async canEdit(spreadsheetId: string): Promise<boolean> {
    const base = `${SHEETS_BASE_URL}/${encodeURIComponent(spreadsheetId)}`;
    const { properties } = await this.request<{
      properties?: { title?: string };
    }>(`${base}?fields=${encodeURIComponent("properties.title")}`, {
      method: "GET",
    });
    // The Sheets API has no "can I edit?" call, so write the title back
    // unchanged: Google answers 403 to anyone without edit access.
    try {
      await this.request(`${base}:batchUpdate`, {
        method: "POST",
        body: JSON.stringify({
          requests: [
            {
              updateSpreadsheetProperties: {
                properties: { title: properties?.title ?? "" },
                fields: "title",
              },
            },
          ],
        }),
      });
      return true;
    } catch (err) {
      if (err instanceof SheetsRequestError && err.status === 403) {
        return false;
      }
      throw err;
    }
  }

  private async request<T>(url: string, init: RequestInit): Promise<T> {
    const token = await this.getAccessToken();
    const response = await this.fetchImpl(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
    });
    const body = await response.text();
    if (!response.ok) {
      throw new SheetsRequestError(response.status, body);
    }
    return (body ? JSON.parse(body) : {}) as T;
  }

  private async getAccessToken(): Promise<string> {
    if (this.cachedToken && Date.now() < this.cachedToken.expiresAt) {
      return this.cachedToken.value;
    }

    const now = Math.floor(Date.now() / 1000);
    const header = { alg: "RS256", typ: "JWT" };
    const { client_email } = await this.getCredentials();
    const claims = {
      iss: client_email,
      scope: SHEETS_SCOPE,
      aud: TOKEN_URL,
      iat: now,
      exp: now + TOKEN_LIFETIME_SECONDS,
    };
    const unsigned = `${base64UrlEncode(JSON.stringify(header))}.${base64UrlEncode(JSON.stringify(claims))}`;
    const signature = await crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      await this.getCryptoKey(),
      new TextEncoder().encode(unsigned),
    );
    const assertion = `${unsigned}.${base64UrlEncode(signature)}`;

    const response = await this.fetchImpl(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body:
        `grant_type=${encodeURIComponent("urn:ietf:params:oauth:grant-type:jwt-bearer")}` +
        `&assertion=${encodeURIComponent(assertion)}`,
    });
    const body = await response.text();
    if (!response.ok) {
      throw new Error(
        `Google token exchange failed (${response.status}): ${body}`,
      );
    }
    const data = JSON.parse(body) as {
      access_token: string;
      expires_in?: number;
    };
    const lifetimeMs = (data.expires_in ?? TOKEN_LIFETIME_SECONDS) * 1000;
    this.cachedToken = {
      value: data.access_token,
      expiresAt: Date.now() + lifetimeMs - TOKEN_REFRESH_MARGIN_MS,
    };
    return data.access_token;
  }

  private getCredentials(): Promise<ServiceAccountCredentials> {
    if (!this.credentials) {
      const source = this.credentialsSource;
      this.credentials = (
        typeof source === "function" ? source() : Promise.resolve(source)
      )
        .then((credentials) => {
          validateCredentials(credentials);
          return credentials;
        })
        .catch((err) => {
          // Don't cache a failed load; let the next call retry.
          this.credentials = null;
          throw err;
        });
    }
    return this.credentials;
  }

  private getCryptoKey(): Promise<SigningKey> {
    if (!this.cryptoKey) {
      this.cryptoKey = this.getCredentials()
        .then(({ private_key }) =>
          crypto.subtle.importKey(
            "pkcs8",
            pemToArrayBuffer(private_key),
            { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
            false,
            ["sign"],
          ),
        )
        .catch((err) => {
          // Don't cache a failed import; let the next call retry.
          this.cryptoKey = null;
          throw err;
        });
    }
    return this.cryptoKey;
  }
}

function validateCredentials(credentials: ServiceAccountCredentials): void {
  if (!credentials?.client_email || !credentials?.private_key) {
    throw new Error(
      "GoogleSheetsClient: credentials must include client_email and private_key",
    );
  }
}

function base64UrlEncode(input: string | ArrayBuffer): string {
  const bytes =
    typeof input === "string"
      ? new TextEncoder().encode(input)
      : new Uint8Array(input);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  // Key JSON stored in env vars sometimes keeps "\n" as a literal escape.
  const base64 = pem
    .replace(/\\n/g, "\n")
    .replace(/-----BEGIN PRIVATE KEY-----/, "")
    .replace(/-----END PRIVATE KEY-----/, "")
    .replace(/\s+/g, "");
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}
