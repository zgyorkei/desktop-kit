import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import http from 'node:http';

// Google sign-in for a desktop app (RFC 8252). Google refuses OAuth inside an
// embedded browser such as Electron's, so the consent screen opens in the
// user's own browser, the authorisation code comes back to a one-off loopback
// port on 127.0.0.1, and PKCE (S256) protects it. The ID token it yields is
// what a renderer signs in to Firebase with (signInWithCredential).
//
// Runs in the main process only: the client secret and the tokens never
// leave it, and nothing here logs.

/** A Google "Desktop app" OAuth client. The secret is optional: PKCE is enough for a public client. */
export interface OAuthClient {
  clientId: string;
  clientSecret?: string;
  authUri: string;
  tokenUri: string;
}

export const GOOGLE_AUTH_URI = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URI = 'https://oauth2.googleapis.com/token';
export const GOOGLE_REVOKE_URI = 'https://oauth2.googleapis.com/revoke';
/** Google Drive's hidden app-data folder. */
export const DRIVE_APPDATA_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
/** Only the Drive files (and Sheets) the app created itself. */
export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
/** Always asked: who the user is. */
export const BASE_SCOPES = ['openid', 'email', 'profile'];

export const SIGN_IN_TIMEOUT_MS = 5 * 60 * 1000;

export interface GoogleTokens {
  idToken: string;
  /** Only with offline access: Google sends one with prompt=consent. */
  refreshToken: string | null;
  accessToken: string;
  /** Seconds the access token lasts. */
  expiresIn: number;
  /** The scopes granted: the user may untick an extra one on the consent screen. */
  scope: string;
}

export type Fetch = typeof fetch;

export interface SignInOptions {
  /** The app's name, for the page the browser shows when the sign-in ends. */
  productName: string;
  /** Opens the consent screen in the user's browser: Electron's shell.openExternal. */
  openBrowser: (url: string) => Promise<unknown>;
  /** Scopes beyond BASE_SCOPES, such as DRIVE_APPDATA_SCOPE. */
  scopes?: string[];
  /** Ask for offline access, so Google sends a refresh token (access_type=offline, prompt=consent). */
  offline?: boolean;
  /** Ends the sign-in early with SignInCancelledError (a new sign-in, a sign-out, the app quitting). */
  signal?: AbortSignal;
  timeoutMs?: number;
  fetch?: Fetch;
}

/** Google refused the refresh token (revoked, expired, replaced): the session is gone. */
export class SessionRevokedError extends Error {
  constructor() {
    super('The Google sign-in is no longer valid; sign in again.');
    this.name = 'SessionRevokedError';
  }
}

/** The user cancelled on Google's consent screen, or the app ended the sign-in. */
export class SignInCancelledError extends Error {
  constructor(message = 'Sign-in was cancelled') {
    super(message);
    this.name = 'SignInCancelledError';
  }
}

/** The client from the JSON the Google Cloud console downloads for a "Desktop app" (installed) or web client. */
export function parseOAuthClient(json: unknown, source = 'the OAuth client'): OAuthClient {
  const o = json as { installed?: Record<string, unknown>; web?: Record<string, unknown> } & Record<string, unknown>;
  const c = (o?.installed ?? o?.web ?? o) as Record<string, unknown> | undefined;
  if (typeof c?.client_id !== 'string' || !c.client_id) throw new Error(`${source} is not a Google OAuth client file (no client_id)`);
  return {
    clientId: c.client_id,
    ...(typeof c.client_secret === 'string' && c.client_secret ? { clientSecret: c.client_secret } : {}),
    authUri: typeof c.auth_uri === 'string' ? c.auth_uri : GOOGLE_AUTH_URI,
    tokenUri: typeof c.token_uri === 'string' ? c.token_uri : GOOGLE_TOKEN_URI,
  };
}

/** Reads a client file; the app keeps it out of the repository (oauth-client.json is gitignored). */
export function loadOAuthClient(file: string): OAuthClient {
  return parseOAuthClient(JSON.parse(readFileSync(file, 'utf8')), file);
}

interface TokenResponse {
  id_token?: string;
  refresh_token?: string;
  access_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
}

/** A form POST to the token endpoint; the error names only Google's code or the HTTP status. */
async function requestToken(client: OAuthClient, params: Record<string, string>, f: Fetch): Promise<{ ok: boolean; status: number; body: TokenResponse }> {
  const body = new URLSearchParams({ client_id: client.clientId, ...params });
  if (client.clientSecret) body.set('client_secret', client.clientSecret);
  const res = await f(client.tokenUri, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  return { ok: res.ok, status: res.status, body: (await res.json().catch(() => ({}))) as TokenResponse };
}

/** A new access token (and, usually, ID token) from a refresh token. */
export async function refreshGoogleTokens(
  client: OAuthClient,
  refreshToken: string,
  { fetch: f = fetch }: { fetch?: Fetch } = {},
): Promise<Omit<GoogleTokens, 'refreshToken' | 'idToken'> & { idToken: string | null }> {
  const r = await requestToken(client, { refresh_token: refreshToken, grant_type: 'refresh_token' }, f);
  if (r.body.error === 'invalid_grant') throw new SessionRevokedError();
  if (!r.ok || !r.body.access_token) throw new Error(`Token refresh failed: ${r.body.error || r.status}`);
  return { idToken: r.body.id_token ?? null, accessToken: r.body.access_token, expiresIn: r.body.expires_in ?? 3600, scope: r.body.scope ?? '' };
}

const base64url = (buf: Buffer): string => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const page = (productName: string, title: string, message: string): string => {
  const p = escapeHtml(productName);
  return '<!doctype html><html><head><meta charset="utf-8">'
    + `<title>${p}</title></head><body style="font-family:system-ui,sans-serif;display:grid;place-items:center;height:90vh;margin:0">`
    + `<div style="text-align:center"><h1 style="font-size:1.3rem;margin:0 0 8px">${escapeHtml(title)}</h1><p style="margin:0">${escapeHtml(message)}</p></div></body></html>`;
};

/**
 * Runs the browser sign-in and exchanges the code. A callback whose state does not match (another local page) is
 * refused with 400 and the sign-in keeps waiting; Google's access_denied, an abort or the timeout end it.
 */
export async function googleSignIn(client: OAuthClient, o: SignInOptions): Promise<GoogleTokens> {
  const f = o.fetch ?? fetch;
  if (o.signal?.aborted) throw new SignInCancelledError();
  const verifier = base64url(randomBytes(32));
  const challenge = base64url(createHash('sha256').update(verifier).digest());
  const state = base64url(randomBytes(16));
  const name = o.productName;

  const server = http.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const { port } = server.address() as { port: number };
  const redirectUri = `http://127.0.0.1:${port}`;

  try {
    const code = await new Promise<string>((resolve, reject) => {
      let settled = false;
      const finish = (err: Error | null, value?: string): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        o.signal?.removeEventListener('abort', onAbort);
        if (err) reject(err); else resolve(value!);
      };
      const timer = setTimeout(() => finish(new Error('Sign-in timed out')), o.timeoutMs ?? SIGN_IN_TIMEOUT_MS);
      const onAbort = (): void => finish(new SignInCancelledError());
      o.signal?.addEventListener('abort', onAbort, { once: true });

      server.on('request', (req, res) => {
        const url = new URL(req.url || '/', redirectUri);
        // the browser also asks for /favicon.ico; only the callback matters
        if (url.pathname !== '/') { res.writeHead(404).end(); return; }
        const error = url.searchParams.get('error');
        const got = url.searchParams.get('code');
        // the state check stops another local page from injecting its own code
        if (settled || url.searchParams.get('state') !== state || (!got && !error)) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' }).end(page(name, 'Sign-in failed', 'This is not the sign-in the app is waiting for.'));
          return;
        }
        if (error || !got) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page(name, 'Sign-in cancelled', 'You can close this tab.'));
          finish(error === 'access_denied' ? new SignInCancelledError() : new Error(`Sign-in failed: ${error}`));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page(name, 'Signed in', `You can close this tab and return to ${name}.`));
        finish(null, got);
      });

      const auth = new URL(client.authUri);
      auth.search = new URLSearchParams({
        client_id: client.clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: [...new Set([...BASE_SCOPES, ...(o.scopes ?? [])])].join(' '),
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state,
        ...(o.offline ? { access_type: 'offline', prompt: 'consent select_account' } : { prompt: 'select_account' }),
      }).toString();
      o.openBrowser(auth.toString()).catch((e: unknown) => finish(e instanceof Error ? e : new Error(String(e))));
    });

    const r = await requestToken(client, { code, redirect_uri: redirectUri, grant_type: 'authorization_code', code_verifier: verifier }, f);
    if (!r.ok || !r.body.id_token || !r.body.access_token) throw new Error(`Token exchange failed: ${r.body.error || r.status}`);
    return {
      idToken: r.body.id_token,
      refreshToken: r.body.refresh_token ?? null,
      accessToken: r.body.access_token,
      expiresIn: r.body.expires_in ?? 3600,
      scope: r.body.scope ?? '',
    };
  } finally {
    server.close();
  }
}

/** Who an ID token straight from Google's token endpoint (over TLS) is for; its signature is not checked here. */
export function claimsOf(idToken: string): { sub: string; email: string | null; name: string | null } {
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<string, unknown>;
  } catch {
    throw new Error('Google sent an unreadable ID token');
  }
  if (typeof payload.sub !== 'string' || !/^[0-9]{1,64}$/.test(payload.sub)) throw new Error('Google sent no account id');
  return {
    sub: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : null,
    name: typeof payload.name === 'string' ? payload.name : null,
  };
}
