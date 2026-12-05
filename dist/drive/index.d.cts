type DriveWorkerState = 'off' | 'not-connected' | 'wrong-account' | 'starting' | 'publishing' | 'paused' | 'error';
interface DriveWorkerStatus {
    state: DriveWorkerState;
    /** The Google account Drive is connected with. */
    account: string | null;
    lastPublishedAt: string | null;
    /** paused: the PC that publishes instead. */
    otherPublisher: string | null;
    /** error: what Google Drive said. */
    detail: string | null;
}
type DriveReplyStatus = 'running' | 'done' | 'failed';
/** A request a website left in a batch for the desktop to run and answer (lego-tracker: a price refresh). */
interface MailboxRequest {
    requestId: string;
    [field: string]: unknown;
}

declare const LAYOUT_VERSION = 1;
declare const SNAPSHOT_FILE = "snapshot.json.gz";
declare const STATUS_FILE = "status.json";
declare const REPLY_PREFIX = "reply-";
declare const OPS_PREFIX = "ops-";
/** A batch's id, and a request's: 8 to 64 letters, digits, - or _ (lego-tracker's BATCH_ID_RE). */
declare const BATCH_ID_RE: RegExp;
declare const REQUEST_ID_RE: RegExp;
/** A detail's id: 1 to 128 letters, digits, - or _. */
declare const DETAIL_ID_RE: RegExp;
declare const detailFile: (prefix: string, id: string) => string;
declare const replyFile: (requestId: string) => string;
declare const opsFile: (at: number, batchId: string) => string;
/** How often the publishing desktop writes status.json. */
declare const HEARTBEAT_MS: number;
/** A publisher not heard from for this long is gone (another PC may take over). */
declare const STALE_MS: number;
/** How many applied batch ids the snapshot keeps naming. */
declare const MAX_APPLIED = 500;
/** An op of a batch the desktop refused, by its place in the batch (-1: the whole batch). */
interface RejectedOp {
    index: number;
    reason: string;
}
/**
 * The protocol's part of the snapshot; the app's own payload (lego-tracker: sets and price sources) sits beside it.
 * `details` says how far each detail file goes, so a website knows when to load it again; an app may publish it under
 * another name (lego-tracker: `history`).
 */
interface MailboxSnapshotBase {
    version: typeof LAYOUT_VERSION;
    publishedAt: string;
    /** The publishing desktop's install id. */
    publisher: string;
    mode: string;
    /** Batches applied, oldest first (the newest MAX_APPLIED). */
    applied: string[];
    /** Ops refused, per batch id, for the website to show (the newest batches). */
    rejected: Record<string, RejectedOp[]>;
}
interface DetailSummary {
    rows: number;
    lastId: string | null;
}
interface DriveStatus {
    version: typeof LAYOUT_VERSION;
    publisher: string;
    /** A name for the PC, to say which one publishes. */
    publisherName: string;
    heartbeatAt: string;
    mode: string;
    appVersion: string;
}
interface DriveReply {
    requestId: string;
    status: 'running' | 'done' | 'failed';
    at: string;
    error?: string;
}
/** The time and batch id an ops file's name carries, or null for anything else. */
declare function parseOpsFile(name: string): {
    at: number;
    batchId: string;
} | null;
/** The id a detail file's name carries, or null. */
declare function parseDetailFile(prefix: string, name: string): string | null;
/** The ops files still to apply, oldest first: named like one, and not in `applied` (a file can outlive its batch if deleting it failed). */
declare function pendingBatches<F extends {
    name: string;
}>(files: F[], applied: readonly string[]): (F & {
    at: number;
    batchId: string;
})[];
/** Whether a publisher's heartbeat is recent (a clock a little ahead still counts). */
declare function isFresh(status: Pick<DriveStatus, 'heartbeatAt'> | null, now?: number): boolean;
/** Another PC is publishing to this folder now, so this one must not. */
declare function anotherPublisher(status: Pick<DriveStatus, 'publisher' | 'heartbeatAt'> | null, self: string, now?: number): boolean;
/** Keeps the newest `max` ids, oldest first, without repeats. */
declare function remember(ids: readonly string[], id: string, max?: number): string[];
declare const encodeJson: (value: unknown) => Uint8Array;
declare const decodeJson: (bytes: Uint8Array) => unknown;
declare const encodeJsonGz: (value: unknown) => Promise<Uint8Array>;
declare const decodeJsonGz: (bytes: Uint8Array) => Promise<unknown>;

interface DriveFile {
    id: string;
    name: string;
    modifiedTime?: string;
    size?: string;
}
declare class DriveError extends Error {
    readonly status: number;
    constructor(status: number, message: string);
}
/** An access token for drive.appdata; `refresh` asks for a new one (the old one was refused). desktop-kit/google-signin's GoogleSession.accessToken is one. */
type TokenSource = (opts: {
    refresh: boolean;
}) => Promise<string>;
interface DriveClient {
    /** Files in the app-data folder, optionally only those whose name starts with `prefix`. */
    list(prefix?: string): Promise<DriveFile[]>;
    download(id: string): Promise<Uint8Array>;
    create(name: string, body: Uint8Array | string, mimeType: string): Promise<DriveFile>;
    update(id: string, body: Uint8Array | string, mimeType: string): Promise<DriveFile>;
    /** Removes a file; one already gone counts as removed. */
    remove(id: string): Promise<void>;
}
declare function createDriveClient(getToken: TokenSource, fetchImpl?: typeof fetch): DriveClient;

export { BATCH_ID_RE, DETAIL_ID_RE, DriveError, HEARTBEAT_MS, LAYOUT_VERSION, MAX_APPLIED, OPS_PREFIX, REPLY_PREFIX, REQUEST_ID_RE, SNAPSHOT_FILE, STALE_MS, STATUS_FILE, anotherPublisher, createDriveClient, decodeJson, decodeJsonGz, detailFile, encodeJson, encodeJsonGz, isFresh, opsFile, parseDetailFile, parseOpsFile, pendingBatches, remember, replyFile };
export type { DetailSummary, DriveClient, DriveFile, DriveReply, DriveReplyStatus, DriveStatus, DriveWorkerState, DriveWorkerStatus, MailboxRequest, MailboxSnapshotBase, RejectedOp, TokenSource };
