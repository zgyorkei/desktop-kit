import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFeedHandler, feedFileName, nodeFeedHandler, type FeedServerOptions, type VerifiedUser } from '../src/update/server-index.ts';

// APPS.UPDATE: the feed's server half. A stand-in for firebase-admin's verifyIdToken and for the storage's signed links.
const USERS: Record<string, VerifiedUser> = {
  'owner-token': { uid: 'owner-uid', email: 'someone@example.com', email_verified: true },
  'mail-token': { uid: 'other-uid', email: 'Me@Example.com', email_verified: true },
  'unverified-token': { uid: 'third-uid', email: 'me@example.com', email_verified: false },
  'stranger-token': { uid: 'stranger', email: 'x@example.org', email_verified: true },
};
const options = (over: Partial<FeedServerOptions> = {}): FeedServerOptions => ({
  verifyIdToken: async (t) => {
    const u = USERS[t];
    if (!u) throw new Error('auth/id-token-expired');
    return u;
  },
  owners: { uids: ['owner-uid'], emails: ['me@example.com'] },
  signedUrl: async (file) => (file.startsWith('Missing') ? null : `https://storage.example/feed/${file}?X-Goog-Signature=abc&X-Goog-Expires=300`),
  ...over,
});
const handler = createFeedHandler(options());
const get = (file: string, authorization: string | null = 'Bearer owner-token', method = 'GET') => handler({ method, file, authorization });

describe('the feed file names', () => {
  it('takes the files electron-builder writes for a feed, and nothing with a folder in it', () => {
    for (const ok of ['latest.yml', 'beta.yml', 'latest-mac.yml', 'SmakMal-Setup-0.2.0.exe', 'SmakMal-Setup-0.2.0.exe.blockmap', 'App-1.3.0-arm64.dmg', 'App-1.3.0-mac.zip', 'Brick_Tracker-0.3.0.exe']) {
      expect(feedFileName(ok), ok).toBe(ok);
    }
    for (const bad of ['../latest.yml', '..%2Flatest.yml', '%2e%2e%2flatest.yml', 'a/b.exe', 'a%5Cb.exe', 'notes.txt', '.latest.yml', 'latest.yml.exe/', 'x..exe', '%E0%A4%A.yml', '']) {
      expect(feedFileName(bad), bad).toBeNull();
    }
    expect(feedFileName('SmakMal-Setup-0.2.0.exe%2Eblockmap')).toBe('SmakMal-Setup-0.2.0.exe.blockmap');
  });
});

describe('the feed handler', () => {
  it('refuses anything but GET and HEAD, and files that are not the feed', async () => {
    expect((await get('latest.yml', 'Bearer owner-token', 'POST')).status).toBe(405);
    expect((await get('../secrets.yml')).status).toBe(404);
  });

  it('asks for the sign-in without a token, and again for a token Firebase refuses', async () => {
    const none = await get('latest.yml', null);
    expect(none.status).toBe(401);
    expect(none.headers['www-authenticate']).toBe('Bearer');
    expect((await get('latest.yml', 'Basic dXNlcjpwdw==')).status).toBe(401);
    const expired = await get('latest.yml', 'Bearer expired-token');
    expect(expired.status).toBe(401);
    expect(expired.headers['www-authenticate']).toMatch(/invalid_token/);
  });

  it('answers only an owner: by user id, or by a verified e-mail address in any case', async () => {
    expect((await get('latest.yml', 'Bearer stranger-token')).status).toBe(403);
    expect((await get('latest.yml', 'Bearer unverified-token')).status).toBe(403);
    for (const token of ['owner-token', 'mail-token']) expect((await get('latest.yml', `Bearer ${token}`)).status, token).toBe(302);
  });

  it('hands an owner the file by a redirect to its short-lived link, kept out of every cache, the token never echoed', async () => {
    const r = await get('SmakMal-Setup-0.2.0.exe', 'bearer   owner-token');
    expect(r).toEqual({
      status: 302,
      headers: { 'cache-control': 'private, no-store', 'content-type': 'text/plain; charset=utf-8', location: 'https://storage.example/feed/SmakMal-Setup-0.2.0.exe?X-Goog-Signature=abc&X-Goog-Expires=300' },
      body: '',
    });
    for (const x of [await get('latest.yml', null), await get('latest.yml', 'Bearer stranger-token'), r]) expect(JSON.stringify(x)).not.toMatch(/owner-token|stranger-token/);
    expect((await get('Missing-1.0.0.exe')).status).toBe(404);
  });

  it('needs at least one owner', () => {
    expect(() => createFeedHandler(options({ owners: {} }))).toThrow(/at least one owner/);
  });
});

describe('the feed on a Node server (a Vercel function or an Express route)', () => {
  let server: http.Server;
  let base: string;
  beforeAll(async () => {
    server = http.createServer(nodeFeedHandler(handler));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/updates`;
  });
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('takes the file from the path and the token from the header', async () => {
    const r = await fetch(`${base}/latest.yml?t=1`, { headers: { authorization: 'Bearer owner-token' }, redirect: 'manual' });
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toBe('https://storage.example/feed/latest.yml?X-Goog-Signature=abc&X-Goog-Expires=300');
    expect(r.headers.get('cache-control')).toBe('private, no-store');
    const denied = await fetch(`${base}/latest.yml`, { redirect: 'manual' });
    expect(denied.status).toBe(401);
    expect(await denied.text()).toBe('Sign in first');
    const head = await fetch(`${base}/latest.yml`, { method: 'HEAD', headers: { authorization: 'Bearer owner-token' }, redirect: 'manual' });
    expect(head.status).toBe(302);
  });

  const listen = async (listener: http.RequestListener) => {
    const s = http.createServer(listener);
    await new Promise<void>((resolve) => s.listen(0, '127.0.0.1', resolve));
    return { base: `http://127.0.0.1:${(s.address() as AddressInfo).port}/api/updates`, close: () => new Promise((resolve) => s.close(resolve)) };
  };
  const owner = { headers: { authorization: 'Bearer owner-token' }, redirect: 'manual' as const };

  it('answers 500 with no detail when the storage fails, logs why, and keeps serving', async () => {
    const lines: string[] = [];
    const failing = createFeedHandler(
      options({
        log: (l) => lines.push(l),
        signedUrl: (file) =>
          file.startsWith('Broken')
            ? Promise.reject(new Error('storage: 503 Service Unavailable (backend error)'))
            : Promise.resolve(`https://storage.example/feed/${file}`),
      })
    );
    const s = await listen(nodeFeedHandler(failing));
    try {
      const r = await fetch(`${s.base}/Broken-1.0.0.exe`, owner);
      expect(r.status).toBe(500);
      expect(r.headers.get('cache-control')).toBe('private, no-store');
      expect(await r.text()).toBe('Try again later');
      expect(lines).toEqual([expect.stringMatching(/^update feed: Broken-1\.0\.0\.exe failed at the storage: Error: storage: 503 Service Unavailable/)]);
      const next = await fetch(`${s.base}/latest.yml`, owner);
      expect(next.status).toBe(302);
      expect(next.headers.get('location')).toBe('https://storage.example/feed/latest.yml');
    } finally {
      await s.close();
    }
  });

  it('answers 500 and keeps serving when the listener itself fails (a throwing fileOf), the error in the handler log', async () => {
    const lines: string[] = [];
    const fileOf = (req: http.IncomingMessage) => {
      if (req.url?.includes('boom')) throw new Error('no file in the route');
      return (req.url ?? '').split('/').pop() ?? '';
    };
    const s = await listen(nodeFeedHandler(createFeedHandler(options({ log: (l) => lines.push(l) })), fileOf));
    try {
      const r = await fetch(`${s.base}/boom.yml?x=1`, owner);
      expect(r.status).toBe(500);
      expect(await r.text()).toBe('Try again later');
      expect(lines).toEqual([expect.stringMatching(/^update feed: GET \/api\/updates\/boom\.yml failed: Error: no file in the route/)]);
      expect((await fetch(`${s.base}/latest.yml`, owner)).status).toBe(302);
    } finally {
      await s.close();
    }
  });
});
