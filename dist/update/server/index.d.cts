import { IncomingMessage, ServerResponse } from 'node:http';

/**
 * The update feed's server half, for the app's own site (a Vercel function or an Express route under api/): it answers
 * only the signed-in owner, then hands the file over by a redirect to a short-lived link into private storage, so no
 * build is public and no PC keeps a token. electron-updater sends the token to the site and drops it on the redirect to
 * another origin (checked with Electron 45 and electron-updater 6.8.11, APPS.UPDATE), so the storage never sees it.
 */
/** What the app's Firebase Admin `auth().verifyIdToken(token)` returns, as far as the feed reads it. */
interface VerifiedUser {
    uid: string;
    email?: string;
    email_verified?: boolean;
}
interface FeedServerOptions {
    /** firebase-admin's `getAuth().verifyIdToken`: rejects an expired, forged or revoked token. */
    verifyIdToken: (token: string) => Promise<VerifiedUser>;
    /** Who may update: Firebase user ids, or verified e-mail addresses. */
    owners: {
        uids?: string[];
        emails?: string[];
    };
    /** A short-lived read link to the file in private storage (minutes, not days); null when there is no such file. */
    signedUrl: (file: string) => Promise<string | null>;
    log?: (line: string) => void;
}
interface FeedRequest {
    method: string;
    /** The requested file's name, as it came (still URL-encoded). */
    file: string;
    authorization?: string | null;
}
interface FeedResponse {
    status: number;
    headers: Record<string, string>;
    body: string;
}
/** The file name when it is one of the feed's, else null: no folders, no "..", nothing encoded into either. */
declare function feedFileName(raw: string): string | null;
/** The feed's handler; `log` is where its failures go, and where nodeFeedHandler writes its own. */
type FeedHandler = ((req: FeedRequest) => Promise<FeedResponse>) & {
    readonly log?: (line: string) => void;
};
declare function isOwner(user: VerifiedUser, owners: FeedServerOptions['owners']): boolean;
/**
 * The feed's handler, free of any framework: GET or HEAD a feed file, signed in as an owner, gets a 302 to storage; a
 * failed storage call is a 500 with no detail, its error in the log (the console without one).
 */
declare function createFeedHandler(o: FeedServerOptions): FeedHandler;
/**
 * The handler on Node's request and response (a Vercel Node function, Express): the file is the last part of the
 * path unless `fileOf` says (Express: `(req) => req.params.file`). The listener returns nothing: a throw or a rejection
 * anywhere in it is caught, written to the handler's log (the console without one), and answered 500 with no detail,
 * so the server keeps serving and no response is left open.
 */
declare function nodeFeedHandler(handler: FeedHandler, fileOf?: (req: IncomingMessage) => string): (req: IncomingMessage, res: ServerResponse) => void;

export { createFeedHandler, feedFileName, isOwner, nodeFeedHandler };
export type { FeedHandler, FeedRequest, FeedResponse, FeedServerOptions, VerifiedUser };
