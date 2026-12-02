import { OAuthUserTokenProvider } from "../../src/google/auth";
import { GoogleDriveClient } from "../../src/google/drive-client";

type FetchCall = { url: string; init: RequestInit };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

describe("OAuthUserTokenProvider", () => {
  let calls: FetchCall[];
  let responses: Response[];
  const fetchMock = (async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    calls.push({ url: String(input), init: init ?? {} });
    return responses.shift()!;
  }) as typeof fetch;

  const creds = {
    clientId: "client-id",
    clientSecret: "client-secret",
    refreshToken: "refresh-token",
  };

  beforeEach(() => {
    calls = [];
    responses = [];
  });

  it("exchanges the refresh token and caches the access token", async () => {
    const tokens = new OAuthUserTokenProvider(creds, fetchMock);
    responses.push(
      jsonResponse({ access_token: "user-tok", expires_in: 3599 }),
    );

    expect(await tokens.getAccessToken()).toBe("user-tok");
    expect(await tokens.getAccessToken()).toBe("user-tok");

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://oauth2.googleapis.com/token");
    expect(
      Object.fromEntries(new URLSearchParams(String(calls[0].init.body))),
    ).toEqual({
      grant_type: "refresh_token",
      client_id: "client-id",
      client_secret: "client-secret",
      refresh_token: "refresh-token",
    });
  });

  it("rejects incomplete credentials", () => {
    expect(
      () =>
        new OAuthUserTokenProvider({ ...creds, refreshToken: "" }, fetchMock),
    ).toThrow("clientId, clientSecret and refreshToken");
  });

  it("surfaces a revoked refresh token clearly", async () => {
    const tokens = new OAuthUserTokenProvider(async () => creds, fetchMock);
    responses.push(jsonResponse({ error: "invalid_grant" }, 400));
    await expect(tokens.getAccessToken()).rejects.toThrow(
      /Google token exchange failed \(400\).*invalid_grant/,
    );
  });
});

describe("GoogleDriveClient", () => {
  let calls: FetchCall[];
  let responses: Response[];
  const fetchMock = (async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    calls.push({ url: String(input), init: init ?? {} });
    return responses.shift()!;
  }) as typeof fetch;
  const drive = new GoogleDriveClient(
    { getAccessToken: async () => "tok" },
    fetchMock,
  );

  beforeEach(() => {
    calls = [];
    responses = [];
  });

  it("copies a file into a folder with a new name", async () => {
    responses.push(
      jsonResponse({ id: "new", name: "S16 Rosters", mimeType: "x" }),
    );
    const file = await drive.copyFile("tpl", "S16 Rosters", "folder");

    expect(file.id).toBe("new");
    expect(calls[0].url).toBe(
      "https://www.googleapis.com/drive/v3/files/tpl/copy?supportsAllDrives=true&fields=id,name,mimeType,webViewLink,parents",
    );
    expect(calls[0].init.method).toBe("POST");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      name: "S16 Rosters",
      parents: ["folder"],
    });
    expect(calls[0].init.headers).toMatchObject({
      Authorization: "Bearer tok",
    });
  });

  it("lists every page of a folder and escapes the folder id", async () => {
    responses.push(
      jsonResponse({
        files: [{ id: "1", name: "a", mimeType: "x" }],
        nextPageToken: "p2",
      }),
    );
    responses.push(
      jsonResponse({ files: [{ id: "2", name: "b", mimeType: "x" }] }),
    );

    const files = await drive.listFolder("it's");

    expect(files.map((f) => f.id)).toEqual(["1", "2"]);
    const first = new URL(calls[0].url);
    expect(first.searchParams.get("q")).toBe(
      "'it\\'s' in parents and trashed = false",
    );
    expect(first.searchParams.get("pageToken")).toBeNull();
    expect(new URL(calls[1].url).searchParams.get("pageToken")).toBe("p2");
  });

  it("trashes rather than deletes", async () => {
    responses.push(jsonResponse({ id: "f" }));
    await drive.trashFile("f");
    expect(calls[0].init.method).toBe("PATCH");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ trashed: true });
  });

  it("surfaces Google's error body", async () => {
    responses.push(
      jsonResponse(
        { error: { errors: [{ reason: "storageQuotaExceeded" }] } },
        403,
      ),
    );
    await expect(drive.copyFile("tpl", "n", "folder")).rejects.toThrow(
      /Google Drive request failed \(403\).*storageQuotaExceeded/,
    );
  });
});
