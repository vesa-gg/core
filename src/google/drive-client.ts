/**
 * Minimal Google Drive v3 client on `fetch` (see ./auth.ts for tokens).
 *
 * Used to copy league season templates, as the service account. The league
 * files must be in a Shared Drive with the service account as a member
 * (Content manager): Google rejects new files owned by a service account in a
 * personal Drive ("Service Accounts do not have storage quota").
 */
import {
  AccessTokenProvider,
  googleApiRequest,
  ServiceAccountCredentialsSource,
  ServiceAccountTokenProvider,
} from "./auth";

/** Full Drive scope: copying files the app didn't create needs it. */
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive";
const DRIVE_BASE_URL = "https://www.googleapis.com/drive/v3/files";
const FOLDER_MIME_TYPE = "application/vnd.google-apps.folder";
export const SPREADSHEET_MIME_TYPE = "application/vnd.google-apps.spreadsheet";
const FILE_FIELDS = "id,name,mimeType,webViewLink,parents";

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  webViewLink?: string;
  parents?: string[];
}

export interface DriveClient {
  getFile(fileId: string): Promise<DriveFile>;
  listFolder(folderId: string): Promise<DriveFile[]>;
  copyFile(fileId: string, name: string, parentId: string): Promise<DriveFile>;
  trashFile(fileId: string): Promise<void>;
}

export class GoogleDriveClient implements DriveClient {
  /**
   * Drive client acting as the service account, e.g. with the same key JSON
   * as `GoogleSheetsClient`.
   */
  static fromServiceAccount(
    credentialsSource: ServiceAccountCredentialsSource,
    fetchImpl: typeof fetch = (input, init) => fetch(input, init),
  ): GoogleDriveClient {
    return new GoogleDriveClient(
      new ServiceAccountTokenProvider(
        credentialsSource,
        [DRIVE_SCOPE],
        fetchImpl,
      ),
      fetchImpl,
    );
  }

  constructor(
    private tokens: AccessTokenProvider,
    private fetchImpl: typeof fetch = (input, init) => fetch(input, init),
  ) {}

  getFile(fileId: string): Promise<DriveFile> {
    return this.request<DriveFile>(
      `${DRIVE_BASE_URL}/${encodeURIComponent(fileId)}?supportsAllDrives=true&fields=${FILE_FIELDS}`,
      { method: "GET" },
    );
  }

  /** Non-trashed files directly inside a folder (not recursive). */
  async listFolder(folderId: string): Promise<DriveFile[]> {
    const files: DriveFile[] = [];
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({
        q: `'${escapeDriveQuery(folderId)}' in parents and trashed = false`,
        fields: `nextPageToken,files(${FILE_FIELDS})`,
        pageSize: "100",
        supportsAllDrives: "true",
        includeItemsFromAllDrives: "true",
        // The default corpus ("user") leaves out Shared Drive files the
        // service account only reaches through drive membership.
        corpora: "allDrives",
      });
      if (pageToken) params.set("pageToken", pageToken);
      const page = await this.request<{
        files?: DriveFile[];
        nextPageToken?: string;
      }>(`${DRIVE_BASE_URL}?${params}`, { method: "GET" });
      files.push(...(page.files ?? []));
      pageToken = page.nextPageToken;
    } while (pageToken);
    return files;
  }

  copyFile(fileId: string, name: string, parentId: string): Promise<DriveFile> {
    return this.request<DriveFile>(
      `${DRIVE_BASE_URL}/${encodeURIComponent(fileId)}/copy?supportsAllDrives=true&fields=${FILE_FIELDS}`,
      { method: "POST", body: JSON.stringify({ name, parents: [parentId] }) },
    );
  }

  /** Moves to trash (recoverable for 30 days) rather than deleting. */
  async trashFile(fileId: string): Promise<void> {
    await this.request(
      `${DRIVE_BASE_URL}/${encodeURIComponent(fileId)}?supportsAllDrives=true`,
      { method: "PATCH", body: JSON.stringify({ trashed: true }) },
    );
  }

  private request<T>(url: string, init: RequestInit): Promise<T> {
    return googleApiRequest<T>(
      this.tokens,
      this.fetchImpl,
      "Google Drive",
      url,
      init,
    );
  }
}

/** Escapes `\` and `'` for a single-quoted Drive query string. */
function escapeDriveQuery(value: string): string {
  return value.replace(/[\\']/g, (c) => `\\${c}`);
}

export function isFolder(file: DriveFile): boolean {
  return file.mimeType === FOLDER_MIME_TYPE;
}
