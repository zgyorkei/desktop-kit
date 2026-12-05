import { a as DocumentData, F as FirestoreApi, D as Db } from './api-Zt0UbT19.cjs';

declare const DEFAULT_DATABASE = "(default)";
interface FirebaseWebConfig {
    apiKey: string;
    authDomain: string;
    projectId: string;
    appId: string;
    storageBucket?: string;
    messagingSenderId?: string;
    /** A named database; the project's (default) one when absent. */
    firestoreDatabaseId?: string;
}
/** The config checked, or an error naming the field (never its value: the api key is not shown). */
declare function parseFirebaseConfig(raw: unknown): FirebaseWebConfig;
interface StoreId {
    projectId: string;
    databaseId: string;
}
/** The store a config names: its project and database. */
declare const storeOf: (config: Pick<FirebaseWebConfig, "projectId" | "firestoreDatabaseId">) => StoreId;
/** "<project>/<database>", one key per store. */
declare const storeKey: (store: StoreId) => string;
declare const sameStore: (a: StoreId, b: StoreId) => boolean;
/**
 * A Firebase Auth uid (the rules' request.auth.uid, the copy's source.uid) that is safe as a folder name: 1 to 128
 * letters, digits, - or _ (Google sign-in's are 28 letters and digits), never a Windows device name.
 */
declare const isFirebaseUid: (uid: unknown) => uid is string;
/** A folder name for a store: "<project>~<database>", (default) as "default". Both parts are already folder-safe. */
declare const storeFolder: (store: StoreId) => string;

type SyncWrite = {
    op: 'set';
    path: string;
    data: DocumentData;
    merge?: boolean;
} | {
    op: 'update';
    path: string;
    data: DocumentData;
} | {
    op: 'delete';
    path: string;
};
/** Writes per batch: under Firestore's 500, with room for the field transforms a write may carry. */
declare const MAX_BATCH = 400;
/** A document's path: an even number of non-empty segments, none of them "." or "..". */
declare function isDocPath(path: string): boolean;
/** A collection's path: an odd number of non-empty segments. */
declare function isCollectionPath(path: string): boolean;
declare function chunk<T>(items: readonly T[], size?: number): T[][];
/** The fields with updatedAt set to the server's time (the rules check `updatedAt == request.time`). */
declare const stamped: <T extends DocumentData>(api: Pick<FirestoreApi, "serverTimestamp">, fields: T) => T & {
    updatedAt: unknown;
};
interface CommitResult {
    batches: number;
    /** The paths of the batches committed, in order; a failed batch's are not in it. */
    written: string[];
}
/**
 * Commits the writes in batches of `size`, one after another. A failed batch stops the rest and rejects with an error
 * carrying what was written before it (`written`), so a caller can undo it.
 */
declare function commitWrites(api: Pick<FirestoreApi, 'writeBatch' | 'doc'>, db: Db, writes: readonly SyncWrite[], { size }?: {
    size?: number;
}): Promise<CommitResult>;

declare const COPY_FORMAT = "desktop-kit/sync-copy";
type PlainData = Record<string, unknown>;
interface SyncCopy {
    format: typeof COPY_FORMAT;
    version: 1;
    /** The store and account it was taken from; null only for the empty copy a backup starts from. */
    source: (StoreId & {
        uid: string;
    }) | null;
    takenAt: string;
    /** Collection path -> document id -> the document. */
    collections: Record<string, Record<string, PlainData>>;
}
declare const emptyCopy: () => SyncCopy;
declare function isSyncCopy(raw: unknown): raw is SyncCopy;
/** How many documents the copy holds. */
declare const countCopy: (copy: SyncCopy) => number;
/** Every document's path in the copy. */
declare const pathsOf: (copy: SyncCopy) => string[];
/** A Firestore value as plain JSON. */
declare function toPlain(value: unknown): unknown;
/** Plain JSON back as Firestore values. */
declare function fromPlain(api: Pick<FirestoreApi, 'Timestamp' | 'GeoPoint' | 'Bytes' | 'doc'>, db: Db, value: unknown): unknown;
interface CopySpec {
    source: StoreId & {
        uid: string;
    };
    /** Collections read whole ("users/<uid>/entries"). */
    collections?: string[];
    /** Single documents ("kitchens/<id>"), for a collection the rules do not let the account list. */
    docs?: string[];
}
/**
 * The account's data read from the SERVER, never from the offline copy: offline, a plain read answers from the cache,
 * often partly or wholly empty, and a backup or a migration check must not take that for the data. Rejects when the
 * server cannot be reached.
 */
declare function readCopy(api: Pick<FirestoreApi, 'collection' | 'doc' | 'getDocsFromServer' | 'getDocFromServer'>, db: Db, spec: CopySpec, now?: Date): Promise<SyncCopy>;
/** One step of a restore, in plain data (not a SyncWrite: the data is converted back first, by `restoreBatch`). */
type RestoreStep = {
    op: 'put';
    path: string;
    plain: PlainData;
} | {
    op: 'delete';
    path: string;
};
/**
 * What makes the store hold exactly `backup` for the collections either copy names: every document of the backup
 * put whole, every document only `current` has deleted.
 */
declare function restoreSteps(current: SyncCopy, backup: SyncCopy): RestoreStep[];
/**
 * The restore's writes ready to commit: each backed-up document converted back to Firestore values. The time fields
 * the rules require to equal the server's time (`restamp`, updatedAt by default) are set to it where the document has
 * them; a rule that also pins createdAt (LEGO Tracker's sets) passes ['createdAt', 'updatedAt'].
 */
declare function restoreBatch(api: Pick<FirestoreApi, 'Timestamp' | 'GeoPoint' | 'Bytes' | 'doc' | 'serverTimestamp'>, db: Db, current: SyncCopy, backup: SyncCopy, { restamp }?: {
    restamp?: string[];
}): SyncWrite[];
/** "Download a copy" on the phone and the website: the copy saved as a JSON file by the browser. */
declare function downloadCopy(copy: SyncCopy, fileName: string, doc?: Document): void;

declare const BACKUP_CHANNELS: {
    readonly open: "desktop-kit:backup:open";
    readonly put: "desktop-kit:backup:put";
    readonly status: "desktop-kit:backup:status";
    readonly confirmHeld: "desktop-kit:backup:confirm-held";
    readonly dropHeld: "desktop-kit:backup:drop-held";
    readonly list: "desktop-kit:backup:list";
    readonly read: "desktop-kit:backup:read";
    readonly saveNamed: "desktop-kit:backup:save-named";
};
/** A copy that would drop many documents at once, held until the user confirms it (LEGO Tracker's mass-delete hold). */
interface HeldCopy {
    /** Documents the backup has that the new copy lacks. */
    removed: number;
    /** Documents in the backup now. */
    total: number;
    /** Documents in the held copy. */
    incoming: number;
    at: string;
}
interface BackupStatus {
    /** The store's folder ("<project>~<database>"), null before open. */
    store: string | null;
    account: string | null;
    count: number;
    lastWrittenAt: string | null;
    lastBackupDay: string | null;
    /** A write that failed or was refused, until the next good one. */
    error: string | null;
    held: HeldCopy | null;
}
interface BackupEntry {
    /** What `read` takes: "state.json", "backup/state-<day>.bak", "backup/before-<label>-<stamp>.json". */
    name: string;
    kind: 'current' | 'daily' | 'named';
    takenAt: string | null;
    count: number;
}
interface BackupBridge {
    /** Opens the signed-in account's backup by its Firebase Auth uid, the uid the feed's copies carry. */
    open(uid: string): Promise<BackupStatus>;
    put(copy: SyncCopy): Promise<BackupStatus>;
    status(): Promise<BackupStatus>;
    confirmHeld(): Promise<BackupStatus>;
    dropHeld(): Promise<BackupStatus>;
    list(): Promise<BackupEntry[]>;
    read(name: string): Promise<SyncCopy | null>;
    /** A copy kept for good beside the daily ones ("before-restore", "before-firestore"); resolves with its name. */
    saveNamed(label: string, copy: SyncCopy): Promise<string>;
}
/**
 * The page's side, for the app's preload: `contextBridge.exposeInMainWorld('backup', backupBridge((c, ...a) =>
 * ipcRenderer.invoke(c, ...a)))`.
 */
declare function backupBridge(invoke: (channel: string, ...args: unknown[]) => Promise<unknown>): BackupBridge;

export { storeKey as A, COPY_FORMAT as C, DEFAULT_DATABASE as D, storeOf as E, toPlain as G, MAX_BATCH as M, BACKUP_CHANNELS as c, backupBridge as h, chunk as i, commitWrites as j, countCopy as k, downloadCopy as l, emptyCopy as m, fromPlain as n, isCollectionPath as o, isDocPath as p, isFirebaseUid as q, isSyncCopy as r, parseFirebaseConfig as s, pathsOf as t, readCopy as u, restoreBatch as v, restoreSteps as w, sameStore as x, stamped as y, storeFolder as z };
export type { BackupStatus as B, FirebaseWebConfig as F, HeldCopy as H, PlainData as P, RestoreStep as R, StoreId as S, BackupEntry as a, SyncCopy as b, BackupBridge as d, CommitResult as e, CopySpec as f, SyncWrite as g };
