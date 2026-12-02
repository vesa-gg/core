/**
 * Google OAuth2 access tokens, built on `fetch` and Web Crypto only so it runs
 * in Node and in Cloudflare Workers.
 *
 * Two ways to authenticate:
 * - `ServiceAccountTokenProvider`: a service account signs its own JWT. Used
 *   for reading and writing sheet rows.
 * - `OAuthUserTokenProvider`: acts as a real Google account through a
 *   long-lived refresh token from a one-time consent. Needed to create files
 *   (copying season templates), because Google no longer lets service
 *   accounts own new files in a personal Drive.
 */

export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const SERVICE_ACCOUNT_TOKEN_LIFETIME_SECONDS = 3600;
// Refresh this long before Google's expiry so an in-flight request never
// carries a token that expires mid-call.
const TOKEN_REFRESH_MARGIN_MS = 60_000;

export interface AccessTokenProvider {
  getAccessToken(): Promise<string>;
}

/** The two fields read from a service-account key JSON file. */
export interface ServiceAccountCredentials {
  client_email: string;
  private_key: string;
}

/** An OAuth client plus a refresh token granted by one Google account. */
export interface OAuthUserCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

/**
 * Either the credentials themselves, or a loader called on first use, so a
 * missing secret fails the first Google call rather than app startup.
 */
export type CredentialsSource<T> = T | (() => Promise<T>);
export type ServiceAccountCredentialsSource =
  CredentialsSource<ServiceAccountCredentials>;

type FetchImpl = typeof fetch;
const defaultFetch: FetchImpl = (input, init) => fetch(input, init);

// Derived rather than named: the package compiles without DOM lib types, and
// Node's `CryptoKey` type lives under `node:crypto`, which would tie this
// file's types to Node.
type SigningKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>;

/** Shared caching: load credentials once, reuse a token until near expiry. */
abstract class CachingTokenProvider<T> implements AccessTokenProvider {
  private cachedToken: { value: string; expiresAt: number } | null = null;
  private credentials: Promise<T> | null = null;

  protected constructor(
    private source: CredentialsSource<T>,
    protected fetchImpl: FetchImpl,
  ) {
    if (typeof source !== "function") {
      this.validate(source);
    }
  }

  protected abstract validate(credentials: T): void;
  protected abstract requestToken(
    credentials: T,
  ): Promise<{ access_token: string; expires_in?: number }>;

  async getAccessToken(): Promise<string> {
    if (this.cachedToken && Date.now() < this.cachedToken.expiresAt) {
      return this.cachedToken.value;
    }
    const data = await this.requestToken(await this.getCredentials());
    const lifetimeMs =
      (data.expires_in ?? SERVICE_ACCOUNT_TOKEN_LIFETIME_SECONDS) * 1000;
    this.cachedToken = {
      value: data.access_token,
      expiresAt: Date.now() + lifetimeMs - TOKEN_REFRESH_MARGIN_MS,
    };
    return data.access_token;
  }

  protected getCredentials(): Promise<T> {
    if (!this.credentials) {
      const source = this.source;
      this.credentials = (
        typeof source === "function"
          ? (source as () => Promise<T>)()
          : Promise.resolve(source)
      )
        .then((credentials) => {
          this.validate(credentials);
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

  protected async postTokenRequest(
    body: string,
  ): Promise<{ access_token: string; expires_in?: number }> {
    const response = await this.fetchImpl(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(
        `Google token exchange failed (${response.status}): ${text}`,
      );
    }
    return JSON.parse(text);
  }
}

export class ServiceAccountTokenProvider extends CachingTokenProvider<ServiceAccountCredentials> {
  private cryptoKey: Promise<SigningKey> | null = null;

  constructor(
    source: ServiceAccountCredentialsSource,
    private scopes: string[],
    fetchImpl: FetchImpl = defaultFetch,
  ) {
    super(source, fetchImpl);
  }

  protected validate(credentials: ServiceAccountCredentials): void {
    if (!credentials?.client_email || !credentials?.private_key) {
      throw new Error(
        "Google service account credentials must include client_email and private_key",
      );
    }
  }

  protected async requestToken(credentials: ServiceAccountCredentials) {
    const now = Math.floor(Date.now() / 1000);
    const header = { alg: "RS256", typ: "JWT" };
    const claims = {
      iss: credentials.client_email,
      scope: this.scopes.join(" "),
      aud: GOOGLE_TOKEN_URL,
      iat: now,
      exp: now + SERVICE_ACCOUNT_TOKEN_LIFETIME_SECONDS,
    };
    const unsigned = `${base64UrlEncode(JSON.stringify(header))}.${base64UrlEncode(JSON.stringify(claims))}`;
    const signature = await crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      await this.getCryptoKey(credentials),
      new TextEncoder().encode(unsigned),
    );
    const assertion = `${unsigned}.${base64UrlEncode(signature)}`;
    return this.postTokenRequest(
      `grant_type=${encodeURIComponent("urn:ietf:params:oauth:grant-type:jwt-bearer")}` +
        `&assertion=${encodeURIComponent(assertion)}`,
    );
  }

  private getCryptoKey(
    credentials: ServiceAccountCredentials,
  ): Promise<SigningKey> {
    if (!this.cryptoKey) {
      this.cryptoKey = crypto.subtle
        .importKey(
          "pkcs8",
          pemToArrayBuffer(credentials.private_key),
          { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
          false,
          ["sign"],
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

export class OAuthUserTokenProvider extends CachingTokenProvider<OAuthUserCredentials> {
  constructor(
    source: CredentialsSource<OAuthUserCredentials>,
    fetchImpl: FetchImpl = defaultFetch,
  ) {
    super(source, fetchImpl);
  }

  protected validate(credentials: OAuthUserCredentials): void {
    if (
      !credentials?.clientId ||
      !credentials?.clientSecret ||
      !credentials?.refreshToken
    ) {
      throw new Error(
        "Google OAuth credentials must include clientId, clientSecret and refreshToken",
      );
    }
  }

  protected requestToken(credentials: OAuthUserCredentials) {
    return this.postTokenRequest(
      new URLSearchParams({
        grant_type: "refresh_token",
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
        refresh_token: credentials.refreshToken,
      }).toString(),
    );
  }
}

/** Authenticated JSON request to a Google API; throws with Google's error body. */
export async function googleApiRequest<T>(
  tokens: AccessTokenProvider,
  fetchImpl: FetchImpl,
  label: string,
  url: string,
  init: RequestInit,
): Promise<T> {
  const token = await tokens.getAccessToken();
  const response = await fetchImpl(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`${label} request failed (${response.status}): ${body}`);
  }
  return (body ? JSON.parse(body) : {}) as T;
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
