import {
  GoogleSheetsClient,
  SHEETS_SCOPE,
} from "../../src/google/sheets-client";

type FetchCall = { url: string; init: RequestInit };

function base64UrlDecode(part: string): Uint8Array {
  const base64 = part.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}

function toPem(pkcs8: ArrayBuffer): string {
  const base64 = btoa(String.fromCharCode(...new Uint8Array(pkcs8)));
  const lines = base64.match(/.{1,64}/g)!.join("\n");
  return `-----BEGIN PRIVATE KEY-----\n${lines}\n-----END PRIVATE KEY-----\n`;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

describe("GoogleSheetsClient", () => {
  let privateKeyPem: string;
  let publicKey: Awaited<ReturnType<typeof crypto.subtle.importKey>>;
  let calls: FetchCall[];
  let responses: Response[];
  let fetchMock: typeof fetch;

  beforeAll(async () => {
    const pair = await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    );
    privateKeyPem = toPem(
      await crypto.subtle.exportKey("pkcs8", pair.privateKey),
    );
    publicKey = pair.publicKey;
  });

  beforeEach(() => {
    calls = [];
    responses = [];
    fetchMock = (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), init: init ?? {} });
      const next = responses.shift();
      if (!next) throw new Error(`Unexpected fetch to ${String(input)}`);
      return next;
    }) as typeof fetch;
  });

  function client(privateKey = privateKeyPem) {
    return new GoogleSheetsClient(
      {
        client_email: "svc@project.iam.gserviceaccount.com",
        private_key: privateKey,
      },
      fetchMock,
    );
  }

  it("rejects credentials missing client_email or private_key", () => {
    expect(
      () =>
        new GoogleSheetsClient({
          client_email: "",
          private_key: "x",
        }),
    ).toThrow("client_email and private_key");
  });

  it("loads credentials lazily on first use and retries a failed load", async () => {
    const loader = jest
      .fn<Promise<{ client_email: string; private_key: string }>, []>()
      .mockRejectedValueOnce(new Error("ENOENT: service-account-key.json"))
      .mockResolvedValue({
        client_email: "svc@project.iam.gserviceaccount.com",
        private_key: privateKeyPem,
      });
    const sheets = new GoogleSheetsClient(loader, fetchMock);
    expect(loader).not.toHaveBeenCalled();

    await expect(sheets.getValues("sheet-id", "A1")).rejects.toThrow("ENOENT");

    responses.push(jsonResponse({ access_token: "tok", expires_in: 3600 }));
    responses.push(jsonResponse({ values: [] }));
    await expect(sheets.getValues("sheet-id", "A1")).resolves.toEqual([]);
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it("rejects loaded credentials missing a field on first use", async () => {
    const sheets = new GoogleSheetsClient(
      async () => ({ client_email: "svc@x", private_key: "" }),
      fetchMock,
    );
    await expect(sheets.getValues("sheet-id", "A1")).rejects.toThrow(
      "client_email and private_key",
    );
  });

  it("exchanges a correctly signed service-account JWT for a token", async () => {
    responses.push(jsonResponse({ access_token: "tok-1", expires_in: 3600 }));
    responses.push(jsonResponse({ updates: { updatedRange: "Tab!A7:Z7" } }));

    await client().appendRow("sheet-id", "Tab!A1", ["a"]);

    const tokenCall = calls[0];
    expect(tokenCall.url).toBe("https://oauth2.googleapis.com/token");
    const form = new URLSearchParams(String(tokenCall.init.body));
    expect(form.get("grant_type")).toBe(
      "urn:ietf:params:oauth:grant-type:jwt-bearer",
    );

    const [header, claims, signature] = form.get("assertion")!.split(".");
    expect(
      JSON.parse(new TextDecoder().decode(base64UrlDecode(header))),
    ).toEqual({ alg: "RS256", typ: "JWT" });
    const decodedClaims = JSON.parse(
      new TextDecoder().decode(base64UrlDecode(claims)),
    );
    expect(decodedClaims).toMatchObject({
      iss: "svc@project.iam.gserviceaccount.com",
      scope: SHEETS_SCOPE,
      aud: "https://oauth2.googleapis.com/token",
    });
    expect(decodedClaims.exp - decodedClaims.iat).toBe(3600);

    const valid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      publicKey,
      base64UrlDecode(signature),
      new TextEncoder().encode(`${header}.${claims}`),
    );
    expect(valid).toBe(true);
  });

  it("appends a row with USER_ENTERED / INSERT_ROWS and returns the updated range", async () => {
    responses.push(jsonResponse({ access_token: "tok-1", expires_in: 3600 }));
    responses.push(
      jsonResponse({ updates: { updatedRange: "'Discord Submittals'!A7:Z7" } }),
    );

    const result = await client().appendRow(
      "sheet-id",
      "Discord Submittals!A1",
      ["2026-12-13T00:00:00.000Z", "Team", 1500],
    );

    expect(result).toEqual({ updatedRange: "'Discord Submittals'!A7:Z7" });
    const appendCall = calls[1];
    expect(appendCall.url).toBe(
      "https://sheets.googleapis.com/v4/spreadsheets/sheet-id/values/" +
        encodeURIComponent("Discord Submittals!A1") +
        ":append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS",
    );
    expect(appendCall.init.method).toBe("POST");
    expect(appendCall.init.headers).toMatchObject({
      Authorization: "Bearer tok-1",
    });
    expect(JSON.parse(String(appendCall.init.body))).toEqual({
      values: [["2026-12-13T00:00:00.000Z", "Team", 1500]],
    });
  });

  it("reuses the access token until it is close to expiring", async () => {
    const sheets = client();
    responses.push(jsonResponse({ access_token: "tok-1", expires_in: 3600 }));
    responses.push(jsonResponse({ values: [["a"]] }));
    responses.push(jsonResponse({ values: [["b"]] }));

    await sheets.getValues("sheet-id", "DIV 1!A2:J");
    await sheets.getValues("sheet-id", "DIV 2!A2:J");

    expect(calls.map((c) => c.url)).toEqual([
      "https://oauth2.googleapis.com/token",
      expect.stringContaining("/values/DIV%201!A2%3AJ"),
      expect.stringContaining("/values/DIV%202!A2%3AJ"),
    ]);

    // An expires_in shorter than the refresh margin forces a new token next call.
    const shortLived = client();
    responses.push(jsonResponse({ access_token: "tok-a", expires_in: 30 }));
    responses.push(jsonResponse({ values: [] }));
    responses.push(jsonResponse({ access_token: "tok-b", expires_in: 3600 }));
    responses.push(jsonResponse({ values: [] }));
    await shortLived.getValues("sheet-id", "A1");
    await shortLived.getValues("sheet-id", "A1");
    expect(calls.slice(3).map((c) => c.url)[2]).toBe(
      "https://oauth2.googleapis.com/token",
    );
  });

  it("returns [] when a range has no values", async () => {
    responses.push(jsonResponse({ access_token: "tok", expires_in: 3600 }));
    responses.push(jsonResponse({ range: "DIV 1!A2:J" }));
    await expect(client().getValues("sheet-id", "DIV 1!A2:J")).resolves.toEqual(
      [],
    );
  });

  it("lists sheet titles", async () => {
    responses.push(jsonResponse({ access_token: "tok", expires_in: 3600 }));
    responses.push(
      jsonResponse({
        sheets: [
          { properties: { title: "DIV 1" } },
          { properties: {} },
          { properties: { title: "DIV 2" } },
        ],
      }),
    );

    await expect(client().getSheetTitles("sheet-id")).resolves.toEqual([
      "DIV 1",
      "DIV 2",
    ]);
    expect(calls[1].url).toBe(
      "https://sheets.googleapis.com/v4/spreadsheets/sheet-id?fields=sheets.properties.title",
    );
  });

  it("checks edit access by writing the title back unchanged", async () => {
    responses.push(jsonResponse({ access_token: "tok", expires_in: 3600 }));
    responses.push(jsonResponse({ properties: { title: "S16 Rosters" } }));
    responses.push(jsonResponse({ replies: [{}] }));

    await expect(client().canEdit("sheet-id")).resolves.toBe(true);
    expect(calls[1].url).toBe(
      "https://sheets.googleapis.com/v4/spreadsheets/sheet-id?fields=properties.title",
    );
    expect(calls[2].url).toBe(
      "https://sheets.googleapis.com/v4/spreadsheets/sheet-id:batchUpdate",
    );
    expect(JSON.parse(calls[2].init.body as string)).toEqual({
      requests: [
        {
          updateSpreadsheetProperties: {
            properties: { title: "S16 Rosters" },
            fields: "title",
          },
        },
      ],
    });
  });

  it("reports a view-only spreadsheet as not editable", async () => {
    responses.push(jsonResponse({ access_token: "tok", expires_in: 3600 }));
    responses.push(jsonResponse({ properties: { title: "S16 Rosters" } }));
    responses.push(
      jsonResponse({ error: { status: "PERMISSION_DENIED" } }, 403),
    );
    await expect(client().canEdit("sheet-id")).resolves.toBe(false);
  });

  it("throws when it can't read the spreadsheet at all", async () => {
    responses.push(jsonResponse({ access_token: "tok", expires_in: 3600 }));
    responses.push(jsonResponse({ error: { status: "NOT_FOUND" } }, 404));
    await expect(client().canEdit("sheet-id")).rejects.toThrow(/\(404\)/);
  });

  it("accepts a private key whose newlines are literal \\n escapes", async () => {
    responses.push(jsonResponse({ access_token: "tok", expires_in: 3600 }));
    responses.push(jsonResponse({ values: [] }));
    const escaped = privateKeyPem.replace(/\n/g, "\\n");
    await expect(client(escaped).getValues("sheet-id", "A1")).resolves.toEqual(
      [],
    );
  });

  it("surfaces Google's error body when the token exchange fails", async () => {
    responses.push(jsonResponse({ error: "invalid_grant" }, 400));
    await expect(client().getValues("sheet-id", "A1")).rejects.toThrow(
      /Google token exchange failed \(400\).*invalid_grant/,
    );
  });

  it("surfaces Google's error body when a Sheets call fails", async () => {
    responses.push(jsonResponse({ access_token: "tok", expires_in: 3600 }));
    responses.push(
      jsonResponse(
        { error: { status: "PERMISSION_DENIED", message: "no access" } },
        403,
      ),
    );
    await expect(
      client().appendRow("sheet-id", "Tab!A1", ["x"]),
    ).rejects.toThrow(
      /Google Sheets request failed \(403\).*PERMISSION_DENIED/,
    );
  });
});
