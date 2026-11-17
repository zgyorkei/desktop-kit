import type { IncomingMessage, ServerResponse } from 'node:http';

/**
 * The update feed's server half, for the app's own site (a Vercel function or an Express route under api/): it answers
 * only the signed-in owner, then hands the file over by a redirect to a short-lived link into private storage, so no
 * build is public and no PC keeps a token. electron-updater sends the token to the site and drops it on the redirect to
 * another origin (checked with Electron 45 and electron-updater 6.8.11, APPS.UPDATE), so the storage never sees it.
 */

/** What the app's Firebase Admin `auth().verifyIdToken(token)` returns, as far as the feed reads it. */
export interface VerifiedUser {
  uid: string;
  email?: string;
  email_verified?: boolean;
}

export interface FeedServerOptions {
  /** firebase-admin's `getAuth().verifyIdToken`: rejects an expired, forged or revoked token. */
  verifyIdToken: (token: string) => Promise<VerifiedUser>;
  /** Who may update: Firebase user ids, or verified e-mail addresses. */
  owners: { uids?: string[]; emails?: string[] };
  /** A short-lived read link to the file in private storage (minutes, not days); null when there is no such file. */
  signedUrl: (file: string) => Promise<string | null>;
  log?: (line: string) => void;
}

export interface FeedRequest {
  method: string;
  /** The requested file's name, as it came (still URL-encoded). */
  file: string;
  authorization?: string | null;
}

export interface FeedResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

// The files electron-builder writes for a feed: <channel>.yml, the installer, its blockmap, the macOS dmg and zip.
const FEED_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}\.(yml|exe|blockmap|dmg|zip)$/;

/** The file name when it is one of the feed's, else null: no folders, no "..", nothing encoded into either. */
export function feedFileName(raw: string): string | null {
  let name: string;
  try {
    name = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (name.includes('/') || name.includes('\\') || name.includes('..')) return null;
  return FEED_FILE.test(name) ? name : null;
}

const answer = (status: number, body: string, headers: Record<string, string> = {}): FeedResponse => ({
  status,
  headers: { 'cache-control': 'private, no-store', 'content-type': 'text/plain; charset=utf-8', ...headers },
  body,
});

/** The feed's handler; `log` is where its failures go, and where nodeFeedHandler writes its own. */
export type FeedHandler = ((req: FeedRequest) => Promise<FeedResponse>) & { readonly log?: (line: string) => void };

const errorText = (e: unknown): string => (e instanceof Error ? (e.stack ?? e.message) : String(e));
const consoleLog = (line: string): void => console.error(line);

export function isOwner(user: VerifiedUser, owners: FeedServerOptions['owners']): boolean {
  if (owners.uids?.includes(user.uid)) return true;
  const email = user.email?.toLowerCase();
  return !!email && user.email_verified === true && (owners.emails ?? []).some((e) => e.toLowerCase() === email);
}

/**
 * The feed's handler, free of any framework: GET or HEAD a feed file, signed in as an owner, gets a 302 to storage; a
 * failed storage call is a 500 with no detail, its error in the log (the console without one).
 */
export function createFeedHandler(o: FeedServerOptions): FeedHandler {
  if (!o.owners.uids?.length && !o.owners.emails?.length) throw new Error('desktop-kit/update/server: name at least one owner');
  const log = o.log ?? (() => {});
  const fail = o.log ?? consoleLog;
  const handle = async (req: FeedRequest): Promise<FeedResponse> => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return answer(405, 'Method not allowed', { allow: 'GET, HEAD' });
    const file = feedFileName(req.file);
    if (!file) return answer(404, 'Not found');
    const m = /^Bearer\s+(\S+)$/i.exec(req.authorization?.trim() ?? '');
    if (!m) return answer(401, 'Sign in first', { 'www-authenticate': 'Bearer' });
    let user: VerifiedUser;
    try {
      user = await o.verifyIdToken(m[1]);
    } catch {
      return answer(401, 'Sign in again', { 'www-authenticate': 'Bearer error="invalid_token"' });
    }
    if (!isOwner(user, o.owners)) {
      log(`update feed: ${file} refused to ${user.uid}`);
      return answer(403, 'Not yours');
    }
    let url: string | null;
    try {
      url = await o.signedUrl(file);
    } catch (e) {
      fail(`update feed: ${file} failed at the storage: ${errorText(e)}`);
      return answer(500, 'Try again later');
    }
    if (!url) return answer(404, 'Not found');
    log(`update feed: ${file} to ${user.uid}`);
    return answer(302, '', { location: url });
  };
  return Object.assign(handle, { log: fail });
}

/**
 * The handler on Node's request and response (a Vercel Node function, Express): the file is the last part of the
 * path unless `fileOf` says (Express: `(req) => req.params.file`). The listener returns nothing: a throw or a rejection
 * anywhere in it is caught, written to the handler's log (the console without one), and answered 500 with no detail,
 * so the server keeps serving and no response is left open.
 */
export function nodeFeedHandler(
  handler: FeedHandler,
  fileOf: (req: IncomingMessage) => string = (req) => (req.url ?? '').split('?')[0].split('/').pop() ?? ''
): (req: IncomingMessage, res: ServerResponse) => void {
  const log = handler.log ?? consoleLog;
  const send = (req: IncomingMessage, res: ServerResponse, r: FeedResponse): void => {
    res.writeHead(r.status, r.headers);
    res.end(req.method === 'HEAD' ? undefined : r.body);
  };
  const serve = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    send(req, res, await handler({ method: req.method ?? 'GET', file: fileOf(req), authorization: req.headers.authorization ?? null }));
  };
  return (req, res) => {
    serve(req, res).catch((e: unknown) => {
      try {
        log(`update feed: ${req.method ?? 'GET'} ${(req.url ?? '').split('?')[0]} failed: ${errorText(e)}`);
      } catch {
        // a failing log must not leave the response open
      }
      try {
        if (!res.headersSent) send(req, res, answer(500, 'Try again later'));
        else if (!res.writableEnded) res.end();
      } catch {
        res.destroy();
      }
    });
  };
}
