import { F as FirestoreApi, D as Db, a as DocumentData } from '../api-Zt0UbT19.cjs';
import { S as StoreId, b as SyncCopy } from '../channels-m9NoKnox.cjs';
export { c as BACKUP_CHANNELS, d as BackupBridge, a as BackupEntry, B as BackupStatus, C as COPY_FORMAT, e as CommitResult, f as CopySpec, D as DEFAULT_DATABASE, F as FirebaseWebConfig, H as HeldCopy, M as MAX_BATCH, P as PlainData, R as RestoreStep, g as SyncWrite, h as backupBridge, i as chunk, j as commitWrites, k as countCopy, l as downloadCopy, m as emptyCopy, n as fromPlain, o as isCollectionPath, p as isDocPath, q as isFirebaseUid, r as isSyncCopy, s as parseFirebaseConfig, t as pathsOf, u as readCopy, v as restoreBatch, w as restoreSteps, x as sameStore, y as stamped, z as storeFolder, A as storeKey, E as storeOf, G as toPlain } from '../channels-m9NoKnox.cjs';
import { FirebaseApp } from 'firebase/app';
import 'firebase/firestore';

interface OpenFirestoreOptions {
    /** A named database; the project's (default) one when absent. */
    databaseId?: string;
    /**
     * 'persistent' (the standard): Firestore's own copy on disk, shared by the app's tabs, so changes made offline
     * survive a reload and are sent when the device is online again. 'memory' only where a disk copy is unwanted.
     */
    cache?: 'persistent' | 'memory';
}
/**
 * The app's Firestore, with the offline copy on disk on every device (the phone, the website and the desktop's page).
 * A second call for the same app and database returns the instance the first made.
 */
declare function openFirestore(api: FirestoreApi, app: FirebaseApp, { databaseId, cache }?: OpenFirestoreOptions): Db;

interface PendingSnapshot {
    docs?: ReadonlyArray<{
        metadata: {
            hasPendingWrites: boolean;
        };
    }>;
    metadata: {
        hasPendingWrites: boolean;
    };
}
declare class PendingWrites {
    private readonly observed;
    private tracked;
    private earlier;
    private readonly listeners;
    private last;
    /**
     * A snapshot from one of the app's listeners, under a key of its own (the collection's path). Listen with
     * `{ includeMetadataChanges: true }`, or the snapshot that clears the flag never arrives.
     */
    observe(key: string, snapshot: PendingSnapshot): void;
    /** A listener the app stopped: its documents no longer count. */
    forget(key: string): void;
    /** A write this page made, counted until Firestore answers it (either way). */
    track<T>(write: Promise<T>): Promise<T>;
    /** Counts what earlier sessions queued until Firestore confirms it all. Call once, after opening Firestore. */
    start(api: Pick<FirestoreApi, 'waitForPendingWrites'>, db: Db): Promise<void>;
    count(): number;
    /** Called with the count whenever it changes; returns the stop. */
    onChange(fn: (n: number) => void): () => void;
    private changed;
}

type OutcomeKind = 'deleted-elsewhere' | 'refused' | 'failed';
interface WriteLabel {
    /** What the change was, in the app's words ("Amount of Rent, March"). */
    what: string;
    /** The document it wrote. */
    path: string;
}
interface WriteOutcome extends WriteLabel {
    id: string;
    kind: OutcomeKind;
    /** Firestore's error code ("not-found", "permission-denied"). */
    code: string;
    at: string;
}
/** The kind of a write's failure, from Firestore's error code. */
declare function classifyWriteError(err: unknown): {
    kind: OutcomeKind;
    code: string;
};
/** The part of the Web Storage API the log uses (localStorage in a page). */
type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem'>;
interface OutcomeLogOptions {
    /** Where the log lives; keyed per store and account, so two stores or accounts never mix (`outcomeKey`). */
    key: string;
    storage?: KeyValueStorage;
    /** The newest kept (50 by default). */
    keep?: number;
    now?: () => Date;
}
declare const outcomeKey: (storeKey: string, uid: string) => string;
declare class OutcomeLog {
    private readonly o;
    private readonly storage;
    private readonly listeners;
    private seq;
    constructor(o: OutcomeLogOptions);
    list(): WriteOutcome[];
    add(label: WriteLabel, err: unknown): WriteOutcome;
    /** The user read it ("Forget it"). */
    forget(id: string): void;
    onChange(fn: (list: WriteOutcome[]) => void): () => void;
    private save;
}
/**
 * Sends a write without waiting for it (offline, its promise settles only when the device is online again): counted
 * as not sent until Firestore answers, and a refusal kept in the log. The page has already shown the change.
 */
declare function sendWrite(write: Promise<unknown>, label: WriteLabel, { pending, outcomes }: {
    pending?: PendingWrites;
    outcomes?: OutcomeLog;
}): void;

interface FeedQuerySnapshot {
    docs: ReadonlyArray<{
        id: string;
        data(): DocumentData;
    }>;
    metadata: {
        fromCache: boolean;
    };
}
interface FeedDocSnapshot {
    exists(): boolean;
    data(): DocumentData | undefined;
    metadata: {
        fromCache: boolean;
    };
}
interface BackupFeedOptions {
    source: StoreId & {
        uid: string;
    };
    /** The collections the backup holds whole ("users/<uid>/entries"). */
    collections?: string[];
    /** Single documents it holds ("kitchens/<id>"). */
    docs?: string[];
    send(copy: SyncCopy): void | Promise<void>;
    /** Sent this long after the last change (10 s by default). */
    debounceMs?: number;
    now?: () => Date;
    warn?: (message: string) => void;
}
declare class BackupFeed {
    private readonly o;
    private readonly collections;
    private readonly docs;
    private timer;
    private stopped;
    constructor(o: BackupFeedOptions);
    /** A snapshot of one of the named collections (listen with includeMetadataChanges, or the server's answer may never arrive). */
    collection(path: string, snap: FeedQuerySnapshot): void;
    /** A snapshot of one of the named documents. */
    doc(path: string, snap: FeedDocSnapshot): void;
    /** Every named collection and document has had a server answer. */
    ready(): boolean;
    /** The copy as the feed holds it now (null until ready). */
    copy(): SyncCopy | null;
    /** Sends now, when ready (the app quitting, the user asking for a backup). */
    flush(): Promise<void>;
    /** Signing out or switching account: nothing more is sent. */
    stop(): void;
    private schedule;
}

export { BackupFeed, Db, DocumentData, FirestoreApi, OutcomeLog, PendingWrites, StoreId, SyncCopy, classifyWriteError, openFirestore, outcomeKey, sendWrite };
export type { BackupFeedOptions, FeedDocSnapshot, FeedQuerySnapshot, KeyValueStorage, OpenFirestoreOptions, OutcomeKind, OutcomeLogOptions, PendingSnapshot, WriteLabel, WriteOutcome };
