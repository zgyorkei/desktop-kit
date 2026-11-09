import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DRIVE_APPDATA_SCOPE,
  GOOGLE_AUTH_URI,
  GOOGLE_REVOKE_URI,
  GOOGLE_TOKEN_URI,
  GoogleSession,
  SessionRevokedError,
  SignInCancelledError,
  claimsOf,
  googleSignIn,
  parseOAuthClient,
  refreshGoogleTokens,
  type Fetch,
  type OAuthClient,
  type SecretBox,
} from '../src/google-signin/index.ts';

// DK.SIGNIN: the desktop Google sign-in. The loopback is served for real on 127.0.0.1; Google's endpoints are a fake
// fetch. Nothing here may log: the client secret and the tokens never reach a log.
const SECRET = 'client-secret-never-logged';
const client: OAuthClient = { clientId: 'cid.apps.googleusercontent.com', clientSecret: SECRET, authUri: GOOGLE_AUTH_URI, tokenUri: GOOGLE_TOKEN_URI };
const idTokenFor = (sub: string, email: string | null = 'ann@example.com', name: string | null = 'Ann') =>
  `header.${Buffer.from(JSON.stringify({ sub, email, name })).toString('base64url')}.signature`;
const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Google's token and revoke endpoints: each call answered in turn, recorded with its form. */
function google(answers: Array<{ status: number; body: Record<string, unknown> }>) {
  const calls: { url: string; form: URLSearchParams }[] = [];
  const f: Fetch = async (input, init) => {
    calls.push({ url: String(input), form: new URLSearchParams(String(init?.body ?? '')) });
    const a = answers.shift() ?? { status: 500, body: { error: 'unexpected' } };
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { 'content-type': 'application/json' } });
  };
  return { f, calls };
}

/** The user's browser: the consent URL the app opens. */
function browser() {
  let open!: (u: URL) => void;
  const opened = new Promise<URL>((r) => { open = r; });
  return { openBrowser: async (u: string) => { open(new URL(u)); }, opened };
}

/** A request to the loopback, with no kept-alive connection (so a closed server refuses the next one). */
function get(url: string): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    http.get(url, { agent: false }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => { text += c; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text }));
    }).on('error', reject);
  });
}

const okTokens = (extra: Record<string, unknown> = {}) => ({
  status: 200,
  body: { id_token: idTokenFor('1234567890'), access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3599, scope: `openid email profile ${DRIVE_APPDATA_SCOPE}`, ...extra },
});

let logged: ReturnType<typeof vi.spyOn>[] = [];
beforeEach(() => { logged = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m)); });
afterEach(() => {
  for (const s of logged) { expect(s, 'nothing is logged').not.toHaveBeenCalled(); s.mockRestore(); }
});

describe('the browser sign-in', () => {
  it('a good callback: the consent URL asks what was given, the code is exchanged with its PKCE verifier', async () => {
    const g = google([okTokens()]);
    const b = browser();
    const run = googleSignIn(client, { productName: 'Test App', openBrowser: b.openBrowser, fetch: g.f, scopes: [DRIVE_APPDATA_SCOPE], offline: true });
    const auth = await b.opened;
    const q = auth.searchParams;
    expect(`${auth.origin}${auth.pathname}`).toBe(GOOGLE_AUTH_URI);
    expect(q.get('client_id')).toBe(client.clientId);
    expect(q.get('scope')).toBe(`openid email profile ${DRIVE_APPDATA_SCOPE}`);
    expect(q.get('response_type')).toBe('code');
    expect(q.get('code_challenge_method')).toBe('S256');
    expect(q.get('access_type')).toBe('offline');
    expect(q.get('prompt')).toBe('consent select_account');
    expect(q.has('client_secret')).toBe(false);
    const redirect = q.get('redirect_uri')!;
    expect(redirect).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

    expect((await get(`${redirect}/favicon.ico`)).status).toBe(404);
    const page = await get(`${redirect}/?code=the-code&state=${q.get('state')}`);
    expect(page.status).toBe(200);
    expect(page.text).toContain('You can close this tab and return to Test App.');

    expect(await run).toEqual({ idToken: idTokenFor('1234567890'), refreshToken: 'refresh-1', accessToken: 'access-1', expiresIn: 3599, scope: `openid email profile ${DRIVE_APPDATA_SCOPE}` });
    const sent = g.calls[0]!;
    expect(sent.url).toBe(GOOGLE_TOKEN_URI);
    expect(Object.fromEntries(sent.form)).toMatchObject({ grant_type: 'authorization_code', code: 'the-code', redirect_uri: redirect, client_id: client.clientId, client_secret: SECRET });
    expect(b64url(createHash('sha256').update(sent.form.get('code_verifier')!).digest())).toBe(q.get('code_challenge'));
    // the one-off port is closed
    await expect(get(redirect)).rejects.toThrow();
  });

  it('without offline access asks only who the user is, and sends no secret the client lacks', async () => {
    const g = google([okTokens({ refresh_token: undefined })]);
    const b = browser();
    const run = googleSignIn({ clientId: 'public', authUri: GOOGLE_AUTH_URI, tokenUri: GOOGLE_TOKEN_URI }, { productName: 'P', openBrowser: b.openBrowser, fetch: g.f });
    const q = (await b.opened).searchParams;
    expect(q.get('scope')).toBe('openid email profile');
    expect(q.get('prompt')).toBe('select_account');
    expect(q.has('access_type')).toBe(false);
    await get(`${q.get('redirect_uri')}/?code=c&state=${q.get('state')}`);
    expect((await run).refreshToken).toBeNull();
    expect(g.calls[0]!.form.has('client_secret')).toBe(false);
  });

  it('a wrong state is refused with 400 and the sign-in keeps waiting for the real callback', async () => {
    const g = google([okTokens()]);
    const b = browser();
    const run = googleSignIn(client, { productName: 'Test App', openBrowser: b.openBrowser, fetch: g.f });
    const q = (await b.opened).searchParams;
    const redirect = q.get('redirect_uri')!;
    const forged = await get(`${redirect}/?code=injected&state=not-the-state`);
    expect(forged.status).toBe(400);
    expect((await get(`${redirect}/?state=${q.get('state')}`)).status).toBe(400); // neither code nor error
    expect(g.calls).toHaveLength(0);
    await get(`${redirect}/?code=the-code&state=${q.get('state')}`);
    await run;
    expect(g.calls.map((c) => c.form.get('code'))).toEqual(['the-code']);
  });

  it('a cancelled sign-in: Google\'s access_denied, the app\'s abort, and the timeout end it, with no code exchanged', async () => {
    const g = google([]);
    const b = browser();
    const run = googleSignIn(client, { productName: 'Test App', openBrowser: b.openBrowser, fetch: g.f });
    const cancelled = expect(run).rejects.toBeInstanceOf(SignInCancelledError);
    const q = (await b.opened).searchParams;
    const page = await get(`${q.get('redirect_uri')}/?error=access_denied&state=${q.get('state')}`);
    expect(page.text).toContain('Sign-in cancelled');
    await cancelled;

    const abort = new AbortController();
    const b2 = browser();
    const run2 = googleSignIn(client, { productName: 'Test App', openBrowser: b2.openBrowser, fetch: g.f, signal: abort.signal });
    const redirect2 = (await b2.opened).searchParams.get('redirect_uri')!;
    abort.abort();
    await expect(run2).rejects.toBeInstanceOf(SignInCancelledError);
    await expect(get(redirect2)).rejects.toThrow();

    const b3 = browser();
    await expect(googleSignIn(client, { productName: 'Test App', openBrowser: b3.openBrowser, fetch: g.f, timeoutMs: 50 })).rejects.toThrow('Sign-in timed out');
    expect(g.calls).toHaveLength(0);
  });

  it('a failed exchange names Google\'s error code only, never the secret', async () => {
    const g = google([{ status: 400, body: { error: 'invalid_client', error_description: `bad ${SECRET}` } }]);
    const b = browser();
    const run = googleSignIn(client, { productName: 'Test App', openBrowser: b.openBrowser, fetch: g.f });
    const failed = expect(run).rejects.toThrow(/^Token exchange failed: invalid_client$/);
    const q = (await b.opened).searchParams;
    await get(`${q.get('redirect_uri')}/?code=c&state=${q.get('state')}`);
    await failed;
  });
});

describe('the refresh', () => {
  it('a refused refresh (invalid_grant) is SessionRevokedError; another failure is a plain error', async () => {
    await expect(refreshGoogleTokens(client, 'r', { fetch: google([{ status: 400, body: { error: 'invalid_grant' } }]).f })).rejects.toBeInstanceOf(SessionRevokedError);
    const other = refreshGoogleTokens(client, 'r', { fetch: google([{ status: 503, body: {} }]).f });
    await expect(other).rejects.toThrow('Token refresh failed: 503');
    await expect(refreshGoogleTokens(client, 'r', { fetch: google([{ status: 503, body: {} }]).f })).rejects.not.toBeInstanceOf(SessionRevokedError);
    const g = google([{ status: 200, body: { access_token: 'a2', id_token: 'i2', expires_in: 100, scope: 's' } }]);
    expect(await refreshGoogleTokens(client, 'r', { fetch: g.f })).toEqual({ idToken: 'i2', accessToken: 'a2', expiresIn: 100, scope: 's' });
    expect(Object.fromEntries(g.calls[0]!.form)).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'r', client_secret: SECRET });
  });
});

describe('the kept session', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dk-signin-')); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  /** A stand-in for Electron's safeStorage: reversible, and never the plain text on disk. */
  const box = (available = true): SecretBox => ({
    isEncryptionAvailable: () => available,
    encryptString: (s) => Buffer.from(`enc:${Buffer.from(s).toString('base64')}`),
    decryptString: (b) => { const s = b.toString(); if (!s.startsWith('enc:')) throw new Error('not ours'); return Buffer.from(s.slice(4), 'base64').toString(); },
  });
  const session = (g: ReturnType<typeof google>, b: ReturnType<typeof browser>, extra: Partial<ConstructorParameters<typeof GoogleSession>[0]> = {}) =>
    new GoogleSession({ file: path.join(dir, 'google-session.bin'), client: () => client, secrets: box(), productName: 'Test App', openBrowser: b.openBrowser, scopes: [DRIVE_APPDATA_SCOPE], fetch: g.f, ...extra });
  const signIn = async (s: GoogleSession, b: ReturnType<typeof browser>) => {
    const run = s.signIn();
    const q = (await b.opened).searchParams;
    await get(`${q.get('redirect_uri')}/?code=c&state=${q.get('state')}`);
    return run;
  };

  it('keeps the refresh token encrypted, reads it back, and gives fresh ID tokens', async () => {
    const g = google([okTokens(), { status: 200, body: { access_token: 'access-2', id_token: 'fresh-id', expires_in: 3599 } }]);
    const b = browser();
    const s = session(g, b);
    const changes = vi.fn();
    s.onChange(changes);
    expect(await signIn(s, b)).toBe(idTokenFor('1234567890'));
    expect(changes).toHaveBeenCalledTimes(1);
    const file = path.join(dir, 'google-session.bin');
    expect(fs.readFileSync(file, 'utf8')).not.toContain('refresh-1');

    const again = session(g, browser());
    again.load();
    expect(again.account()).toEqual({ sub: '1234567890', email: 'ann@example.com', name: 'Ann', scopes: ['openid', 'email', 'profile', DRIVE_APPDATA_SCOPE] });
    expect(again.hasScope(DRIVE_APPDATA_SCOPE)).toBe(true);
    expect(await again.idToken()).toBe('fresh-id');
    expect(await again.accessToken()).toBe('access-2');
    expect(g.calls.at(-1)!.form.get('refresh_token')).toBe('refresh-1');
  });

  it('a refused refresh forgets the session and marks why, until the next sign-in', async () => {
    const g = google([okTokens(), { status: 400, body: { error: 'invalid_grant' } }, okTokens()]);
    const b = browser();
    const s = session(g, b, { now: () => Date.UTC(2026, 10, 9, 12) });
    await signIn(s, b);
    const changes = vi.fn();
    s.onChange(changes);
    await expect(s.accessToken({ refresh: true })).rejects.toBeInstanceOf(SessionRevokedError);
    expect(s.account()).toBeNull();
    expect(fs.existsSync(path.join(dir, 'google-session.bin'))).toBe(false);
    expect(s.ended()).toEqual({ at: '2026-11-09T12:00:00.000Z', why: 'refused' });
    expect(changes).toHaveBeenCalled();
    expect(await s.idToken()).toBeNull();

    const b2 = browser();
    const s2 = session(g, b2);
    expect(s2.ended()?.why).toBe('refused'); // still known after a restart
    await signIn(s2, b2);
    expect(s2.ended()).toBeNull();
  });

  it('an unreadable kept session is discarded and marked', () => {
    fs.writeFileSync(path.join(dir, 'google-session.bin'), 'garbage');
    const s = session(google([]), browser());
    s.load();
    expect(s.account()).toBeNull();
    expect(fs.existsSync(path.join(dir, 'google-session.bin'))).toBe(false);
    expect(s.ended()?.why).toBe('unreadable');
  });

  it('a sign-in without keeping stores nothing; a new sign-in cancels the one open', async () => {
    const g = google([okTokens()]);
    const b = browser();
    const s = session(g, b);
    const first = s.signIn({ keep: false });
    const q = (await b.opened).searchParams;
    expect(q.get('scope')).toBe('openid email profile');
    s.cancel();
    await expect(first).rejects.toBeInstanceOf(SignInCancelledError);
    expect(s.account()).toBeNull();
    expect(fs.existsSync(path.join(dir, 'google-session.bin'))).toBe(false);
  });

  it('forget() drops it on this PC without a revoke, unless revokeOnForget asks for one', async () => {
    const g = google([okTokens()]);
    const b = browser();
    const s = session(g, b);
    await signIn(s, b);
    await s.forget();
    expect(s.account()).toBeNull();
    expect(g.calls.map((c) => c.url)).toEqual([GOOGLE_TOKEN_URI]);

    const g2 = google([okTokens(), { status: 200, body: {} }]);
    const b2 = browser();
    const s2 = session(g2, b2, { revokeOnForget: true });
    await signIn(s2, b2);
    await s2.forget();
    expect(g2.calls.at(-1)!.url).toBe(`${GOOGLE_REVOKE_URI}?token=refresh-1`);
  });
});

describe('the client file and the ID token', () => {
  it('reads a Desktop app or web client, the secret optional, the endpoints defaulted', () => {
    expect(parseOAuthClient({ installed: { client_id: 'a', client_secret: 'b' } })).toEqual({ clientId: 'a', clientSecret: 'b', authUri: GOOGLE_AUTH_URI, tokenUri: GOOGLE_TOKEN_URI });
    expect(parseOAuthClient({ web: { client_id: 'w', token_uri: 'https://t.example/token' } })).toEqual({ clientId: 'w', authUri: GOOGLE_AUTH_URI, tokenUri: 'https://t.example/token' });
    expect(() => parseOAuthClient({ installed: {} }, 'oauth-client.json')).toThrow('oauth-client.json is not a Google OAuth client file (no client_id)');
  });

  it('takes the account from the ID token, refusing one with no account id', () => {
    expect(claimsOf(idTokenFor('42', null, null))).toEqual({ sub: '42', email: null, name: null });
    expect(() => claimsOf(idTokenFor('not-a-number'))).toThrow('Google sent no account id');
    expect(() => claimsOf('nonsense')).toThrow();
  });
});
