import { RejectedOp, MailboxRequest, DriveClient, DriveReplyStatus, TokenSource, DriveWorkerStatus } from '../index.cjs';
import { EventEmitter } from 'node:events';

/**
 * What the mailbox needs of the app's copy (lego-tracker: its LocalStore): the payload it publishes, the details it
 * publishes one file each, how a checked batch applies, and when these change. An AccountStore gives the account
 * parts (isOpen, accountId, accountDir, its 'opened' and 'change' events); the app adds the rest.
 */
interface MailboxSource<P extends object, B> {
    isOpen(): boolean;
    accountId(): string | null;
    /** The open account's folder: the mailbox keeps drive.json there. */
    accountDir(): string | null;
    /** The app's part of the snapshot (lego-tracker: { sets, priceSources }), never a userId or a secret. */
    snapshot(): P;
    /** The ids that may have a detail file now (lego-tracker: the sets the app shows). */
    detailIds(): string[];
    /** One id's detail rows, oldest first (lego-tracker: a set's price history). */
    detail(id: string): Promise<unknown[]>;
    /** A batch the validator passed, applied to the copy: what it refused here, and the requests to run and answer. */
    applyBatch(batch: B): Promise<{
        rejected: RejectedOp[];
        requests: MailboxRequest[];
    }>;
    onChange(listener: () => void): () => void;
    onDetail(listener: (id: string) => void): () => void;
    onOpened(listener: (account: string) => void): () => void;
}
/** The app's check of a batch a website left (lego-tracker: validateOpBatch): the batch, its id and what it refused, or why it is refused whole. */
type BatchCheck<B> = (raw: unknown) => {
    batch: B;
    batchId: string;
    rejected?: RejectedOp[];
} | {
    error: string;
};
/** How a detail's rows are told apart from the version last published: the count and the last row's id. */
declare function detailSignature(rows: unknown[]): string;

interface MailboxStateData {
    fileIds: Record<string, string>;
    applied: string[];
    rejected: Record<string, RejectedOp[]>;
    /** Per detail id, the version last published (detailSignature). */
    details: Record<string, string>;
}
/** How many batches' refusals are kept for the website to show. */
declare const MAX_REJECTED_BATCHES = 50;
declare class MailboxState {
    private readonly file;
    readonly data: MailboxStateData;
    private writing;
    private constructor();
    /** Reads <accountDir>/<file>; lego-tracker's own drive.json (its `history`) reads as the details. */
    static load(accountDir: string, file?: string): Promise<MailboxState>;
    noteRejected(batchId: string, rejected: RejectedOp[]): void;
    save(): Promise<void>;
}

interface PublisherEvents {
    published(at: string): void;
    paused(otherName: string | null): void;
    failed(err: unknown): void;
}
interface PublisherOptions {
    /** This install's id and the PC's name, as status.json names the publisher. */
    self: {
        id: string;
        name: string;
    };
    /** What the app says it runs as (lego-tracker: 'local' or 'both'). */
    mode: string;
    appVersion: string;
    /** The detail files' name prefix (lego-tracker: 'history-'). */
    detailPrefix?: string;
    /** The snapshot field that says how far each detail file goes (lego-tracker: 'history'). */
    detailsKey?: string;
}
declare class Publisher<P extends object, B> {
    private readonly drive;
    private readonly source;
    private readonly state;
    private readonly o;
    private readonly events;
    paused: boolean;
    private stopped;
    private lastPublish;
    private snapshotTimer;
    private timers;
    private detailQueue;
    private detailBusy;
    private publishing;
    private readonly offs;
    private readonly prefix;
    constructor(drive: DriveClient, source: MailboxSource<P, B>, state: MailboxState, o: PublisherOptions, events: PublisherEvents);
    start(): Promise<void>;
    stop(): void;
    /** Publishes after a change, at most every 10 s. */
    schedule(): void;
    /** Publishes the snapshot now (after a batch was applied, say). */
    publishNow(): Promise<void>;
    /** Writes (or rewrites) a file by name, remembering its id; a file gone from the folder is made again. */
    put(name: string, bytes: Uint8Array, mimeType: string): Promise<void>;
    /** The heartbeat (the timer runs it every 2 minutes): who publishes, and a wiped folder published again. */
    heartbeat(): Promise<void>;
    /** Reads the folder's file ids; true when the snapshot this PC wrote is gone. */
    private syncFileIds;
    /** Pauses while another PC's heartbeat is fresh; resumes when it is gone. */
    private checkOthers;
    private writeStatus;
    /** Every detail id is checked again (start, a resume, a wiped folder). */
    queueAllDetails(): void;
    /** Publishes every waiting detail file now, one after another. */
    drainDetails(): Promise<void>;
    /** One detail file, if it changed since it was last published. */
    private nextDetail;
}

interface InboxEvents {
    request(request: MailboxRequest): void;
    failed(err: unknown): void;
}
declare class Inbox<P extends object, B> {
    private readonly drive;
    private readonly source;
    private readonly validate;
    private readonly state;
    private readonly publisher;
    private readonly events;
    private timer;
    private busy;
    private stopped;
    constructor(drive: DriveClient, source: MailboxSource<P, B>, validate: BatchCheck<B>, state: MailboxState, publisher: Publisher<P, B>, events: InboxEvents);
    start(): void;
    stop(): void;
    /** Checks for batches now (and is what the timer runs). */
    poll(): Promise<void>;
    private take;
    /** How a request a website made went. */
    reply(requestId: string, status: DriveReplyStatus, error?: string): Promise<void>;
}

/** What the worker needs of the Google session (the app supplies it; the kit no longer ships a sign-in). */
interface DriveSession {
    account(): {
        sub: string;
        email: string | null;
    } | null;
    hasScope(scope: string): boolean;
    onChange(listener: () => void): () => void;
    accessToken: TokenSource;
}
interface DriveWorkerOptions<B> {
    /** Whether Drive is on in the app's settings, and what the app runs as (status.json's mode). */
    settings(): {
        drive: boolean;
        mode: string;
    };
    /** The app's check of a batch. */
    validate: BatchCheck<B>;
    /** <userData>/drive-publisher.json: this install's id and name, made once. */
    selfFile: string;
    appVersion: string;
    detailPrefix?: string;
    detailsKey?: string;
    /** The scope that reaches the folder (drive.appdata). */
    scope?: string;
    /** A Drive client of the test's own; one from the session's tokens by default. */
    client?: DriveClient;
}
declare class DriveWorker<P extends object, B> extends EventEmitter {
    private readonly source;
    private readonly session;
    private readonly o;
    private current;
    private starting;
    private retryTimer;
    private self;
    private value;
    private readonly offs;
    constructor(source: MailboxSource<P, B>, session: DriveSession, o: DriveWorkerOptions<B>);
    status(): DriveWorkerStatus;
    private set;
    /** Starts, stops or switches the mailbox to match the settings, the session and the open copy. */
    update(): Promise<void>;
    private start;
    stop(): void;
    /** Stops for good: the listeners on the copy and the session go too. */
    close(): void;
    /** How a request asked for over Drive went (the page reports it). */
    reply(requestId: string, status: DriveReplyStatus, error?: string): Promise<void>;
    private failed;
    /** This install's id and the PC's name, made once. */
    private identity;
}

export { DriveWorker, Inbox, MAX_REJECTED_BATCHES, MailboxState, Publisher, detailSignature };
export type { BatchCheck, DriveSession, DriveWorkerOptions, InboxEvents, MailboxSource, MailboxStateData, PublisherEvents, PublisherOptions };
