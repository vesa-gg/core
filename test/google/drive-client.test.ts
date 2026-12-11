import { DRIVE_SCOPE, GoogleDriveClient } from "../../src/google/drive-client";

type FetchCall = { url: string; init: RequestInit };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

describe("GoogleDriveClient.fromServiceAccount", () => {
  it("authenticates as the service account with the Drive scope", async () => {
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
    const pkcs8 = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
    const privateKey = `-----BEGIN PRIVATE KEY-----
${btoa(String.fromCharCode(...new Uint8Array(pkcs8)))}
-----END PRIVATE KEY-----
`;

    const calls: FetchCall[] = [];
    const responses = [
      jsonResponse({ access_token: "tok", expires_in: 3600 }),
      jsonResponse({ id: "f", name: "n", mimeType: "x" }),
    ];
    const fetchMock = (async (
      input: string | URL | Request,
      init?: RequestInit,
    ) => {
      calls.push({ url: String(input), init: init ?? {} });
      return responses.shift()!;
    }) as typeof fetch;

    const drive = GoogleDriveClient.fromServiceAccount(
      {
        client_email: "svc@project.iam.gserviceaccount.com",
        private_key: privateKey,
      },
      fetchMock,
    );
    await drive.getFile("f");

    expect(calls[0].url).toBe("https://oauth2.googleapis.com/token");
    const assertion = new URLSearchParams(String(calls[0].init.body)).get(
      "assertion",
    )!;
    const claimsPart = assertion
      .split(".")[1]
      .replace(/-/g, "+")
      .replace(/_/g, "/");
    const claims = JSON.parse(
      atob(claimsPart + "=".repeat((4 - (claimsPart.length % 4)) % 4)),
    );
    expect(claims).toMatchObject({
      iss: "svc@project.iam.gserviceaccount.com",
      scope: DRIVE_SCOPE,
    });
    expect(calls[1].init.headers).toMatchObject({
      Authorization: "Bearer tok",
    });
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
    expect(first.searchParams.get("corpora")).toBe("allDrives");
    expect(first.searchParams.get("supportsAllDrives")).toBe("true");
    expect(first.searchParams.get("includeItemsFromAllDrives")).toBe("true");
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
