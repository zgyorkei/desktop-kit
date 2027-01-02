import http from 'node:http';
import { AddressInfo } from 'node:net';
import { L as Lease, a as LeaseContext, F as FirestoreLeaseSetting, b as LeaseHolder, c as Logger, d as ServiceContext, A as ApiHandler, e as AutostartControl } from '../host-g1uBg_5l.cjs';
export { f as APP_ID, C as CLOSE_DELAY_MS, g as CLOSE_PASSES, h as CLOSE_RETRY_MS, i as CONTROL_HEADER, j as ClaimOptions, k as CodeInfo, l as CodeStamp, m as ControlInfo, n as CreateLease, D as DAILY_MAX_ATTEMPTS, o as DAILY_RETRY_BACKOFF_MS, p as DATABASE_ID, q as DEFAULT_MENU, r as DEFAULT_PORT, E as EXIT_ID, s as EXIT_WAIT_ID, t as FileLoggerOptions, u as FirestoreLeaseApp, H as Health, v as HealthCode, w as HealthLease, x as HealthService, I as ICON_CHECK_MS, y as LeaseRole, z as LeaseSetting, B as LeaseState, M as MAX_ORIGINS, G as MAX_TITLES, J as MENU_MAX, K as MENU_TOKEN, N as MIN_RETRY_MS, O as ManifestSync, P as ManifestSyncHostOptions, Q as ManifestSyncOptions, R as ManifestSyncResult, T as PROJECT_ID, U as PendingModule, V as RestartState, W as RetryAt, X as RunningService, Y as SERVICE_ENTRY_MAX, Z as SETTINGS_FILE, _ as STATUS_MAX, $ as ServiceDefinition, a0 as ServiceEntry, a1 as ServiceHost, S as ServiceHostOptions, a2 as ServiceHttpHandler, a3 as ServiceKind, a4 as ServiceSettings, a5 as ServiceState, a6 as ServiceTray, a7 as SyncRole, a8 as TRAY_SCRIPT, a9 as TRAY_STATE_FILE, aa as Tray, ab as TrayAction, ac as TrayApp, ad as TrayAppState, ae as TrayAppStatus, af as TrayChild, ag as TrayEntry, ah as TrayLauncher, ai as TrayMenuItem, aj as TrayOptions, ak as TrayReport, al as TraySetting, am as TraySpawn, an as TrayUpdate, ao as TrayView, ap as UPDATE_ID, aq as WINDOW_TITLE_MAX, ar as addOrigin, as as appWord, at as asciiJson, au as assertDefinition, av as assertOutsideRepository, aw as checkEntries, ax as clearExitedInFile, ay as codeInfo, az as commitOf, aA as createManifestSync, aB as defaultSettings, aC as defineService, aD as definitionOf, aE as describeCode, aF as dueDay, aG as endOfDay, aH as exitEntry, aI as exitWaitEntry, aJ as failClosed, aK as fileLogger, aL as gitRootOf, aM as iconStamp, aN as isFirestoreLease, aO as isOn, aP as leaseFromSetting, aQ as loadOpenApp, aR as loadSettings, aS as localDay, aT as memoryLogger, aU as noLease, aV as parseSettings, aW as powershellPath, aX as publicMessage, aY as readControl, aZ as readTrayState, a_ as redact, a$ as registerService, b0 as removeLeaseApp, b1 as removeOrigin, b2 as removeTrayApp, b3 as retryAtOf, b4 as retryDelayMs, b5 as roleOfLease, b6 as saveSettings, b7 as serviceHome, b8 as setFirestoreLease, b9 as setLeaseApp, ba as setLeasePreferred, bb as setServiceOn, bc as setTrayApp, bd as setTrayOn, be as setTrayPwaKit, bf as settingsFile, bg as soloLease, bh as spawnTrayHost, bi as stampKit, bj as stampModule, bk as startServiceHost, bl as trayAppProblem, bm as trayArgs, bn as trayCount, bo as trayEnv, bp as trayLabel, bq as trayMenu, br as trayStatusText, bs as trayTip, bt as trayView, bu as unregisterService, bv as updateEntry, bw as updateSettings, bx as updateTip } from '../host-g1uBg_5l.cjs';
import { BackupEntry } from '../sync/desktop/index.cjs';
import { SyncCopy, PlainData, StoreId } from '../sync/index.cjs';
import '../api-Zt0UbT19.cjs';
import 'firebase/firestore';

// Types for manifest.mjs.


declare const MANIFEST_FILE: string;

declare const LOOPBACK = "127.0.0.1";
/** Throws for any host but 127.0.0.1. */
declare function assertLoopbackHost(host: unknown): asserts host is typeof LOOPBACK;
/** Listens on 127.0.0.1 and resolves with the address, or closes the server and throws if it is anything else. */
declare function listenLoopback(server: http.Server, port: number, host?: unknown): Promise<AddressInfo>;
/** Throws when this Node process was started with an inspector flag (on its command line or in NODE_OPTIONS). */
declare function assertNoInspector(execArgv?: readonly string[], nodeOptions?: string): void;

/** A field's value as the lease writes it. A Date is a Firestore timestamp. */
type FieldValue = string | number | boolean | null | Date;
type DocData = Record<string, FieldValue>;
/** A document as read: its fields and its version (Firestore's updateTime), for a write that must find it unchanged. */
interface StoredDoc {
    data: DocData;
    version: string;
}
/**
 * Where the lease keeps its documents. Every call either answers or throws; a throw means "could not be reached or
 * refused", and the lease then fails closed.
 */
interface LeaseStore {
    /** The document at `path` (e.g. "leases/lego-tracker"), or null when there is none. */
    get(path: string): Promise<StoredDoc | null>;
    /** Writes the document only if none exists there: true when this call created it, false when one was there. */
    create(path: string, data: DocData): Promise<boolean>;
    /** Replaces the document only if it is still at `version`: false when it changed (or went) since it was read. */
    update(path: string, data: DocData, version: string): Promise<boolean>;
}
declare const TOKEN_URL = "https://oauth2.googleapis.com/token";
declare const DATASTORE_SCOPE = "https://www.googleapis.com/auth/datastore";
declare const FIRESTORE_URL = "https://firestore.googleapis.com/v1";
/** The parts of a service account key file the sign-in uses. */
interface ServiceAccountKey {
    client_email: string;
    private_key: string;
    project_id?: string;
}
/** Checks a key file's text: a Google service account key (JSON). The error never quotes the text. */
declare function parseServiceAccountKey(text: string): ServiceAccountKey;
/** Throws unless the key file is given by its absolute path and lies outside every repository. */
declare function assertKeyFileOutsideRepository(file: string): void;
/** Reads and checks a service account key file in the profile. */
declare function readServiceAccountKey(file: string): ServiceAccountKey;
/** The signed JWT the token endpoint takes for a service account (RS256, an hour, Firestore's scope only). */
declare function signedAssertion(key: ServiceAccountKey, nowMs: number, scope?: string): string;
interface TokenOptions {
    fetch?: typeof fetch;
    now?: () => number;
    timeoutMs?: number;
}
/**
 * A source of access tokens for the service account in `keyFile`: one is fetched when needed and kept in memory
 * (never on disk) until five minutes before it runs out. The key file is read again at each fetch, so a replaced key
 * is used from the next token on.
 */
declare function serviceAccountToken(keyFile: string, o?: TokenOptions): () => Promise<string>;
/** A field's value in Firestore's REST form. */
declare function encodeValue(v: FieldValue): Record<string, unknown>;
/** A field's value from Firestore's REST form; undefined for a kind the lease never writes. */
declare function decodeValue(f: unknown): FieldValue | undefined;
declare const encodeFields: (data: DocData) => Record<string, unknown>;
declare function decodeFields(fields: unknown): DocData;
interface FirestoreStoreOptions {
    /** The app's Firebase project (its Google Cloud project id). */
    projectId: string;
    /** Default "(default)". */
    databaseId?: string;
    /** An access token for Firestore (serviceAccountToken). */
    token: () => Promise<string>;
    fetch?: typeof fetch;
    timeoutMs?: number;
}
/** The lease's store in one Firestore database, over REST. */
declare function firestoreStore(o: FirestoreStoreOptions): LeaseStore;

declare const LEASE_TTL_MS = 900000;
declare const LEASE_RENEW_MS = 300000;
declare const LEASE_MARGIN_MS = 15000;
declare const LEASE_RETRY_MS = 20000;
declare const HAND_BACK_TIMEOUT_MS = 60000;
/** A run that failed may be claimed once more (the next machine tries it again); then it is left. */
declare const MAX_RUN_ATTEMPTS = 2;
interface FirestoreLeaseOptions {
    machine: LeaseHolder;
    log: Logger;
    /** This machine is the preferred holder: it asks a holder that is not to hand the lease over. */
    preferred?: boolean;
    /** The store of an app's lease, or undefined when the app has none set on this machine (its lease is never held). */
    storeFor(app: string): LeaseStore | undefined;
    /** How long a hold lasts unless renewed (default 15 min). */
    ttlMs?: number;
    /** How often the holder renews and the others look (default 5 min). */
    renewMs?: number;
    /** Room for clocks that are a little off (default 15 s). */
    marginMs?: number;
    /** How soon to look again when the store failed or an ask waits for its answer (default 20 s). */
    retryMs?: number;
    /** How long a hand-back waits for the leased services here to stop (default 1 min). */
    handBackTimeoutMs?: number;
    now?: () => number;
    /** False: no timers; the lease moves only when check() is called (tests). Default true. */
    schedule?: boolean;
}
interface FirestoreLease extends Lease {
    readonly mode: 'firestore';
    readonly preferred: boolean;
    /** Looks at the app's lease now (takes, renews, asks for or hands it back as due) and resolves when that is done. */
    check(app: string): Promise<void>;
    /** Resolves once no look, hand-back or release is under way. */
    settled(): Promise<void>;
}
/** The path of a timed job's run document. Throws on a name Firestore would read as something else. */
declare function runPath(app: string, job: string, slot: string): string;
declare const leasePath: (app: string) => string;
/** The shared lease over the stores storeFor gives (createFirestoreLease builds them from the settings). */
declare function firestoreLease(o: FirestoreLeaseOptions): FirestoreLease;
/** What createFirestoreLease gets: the host's lease context and the setting. */
interface FirestoreLeaseContext extends LeaseContext {
    setting: FirestoreLeaseSetting;
    /** Default the global fetch (tests pass a fake). */
    fetch?: typeof fetch;
}
/**
 * The shared lease as the settings describe it: each app's documents in its own Firebase project, signed in with the
 * service account key file the setting names (in the profile).
 */
declare function createFirestoreLease(c: FirestoreLeaseContext, overrides?: Partial<Omit<FirestoreLeaseOptions, 'storeFor'>>): FirestoreLease;

/** A scalar an equality filter compares with. */
type FilterValue = string | number | boolean;
/** A copied Timestamp, as desktop-kit/sync's copy tags it: [seconds, nanoseconds]. */
type Ts = [number, number];
interface ReadDoc {
    id: string;
    /** "sets/abc", "sets/abc/priceHistory/r1". */
    path: string;
    data: PlainData;
}
interface CopyQueryOptions {
    /** Equality filters a document must all match ({ userId: uid }). */
    where?: Record<string, FilterValue>;
    /** Only documents whose timestamp `field` is later than `ts`. */
    after?: {
        field: string;
        ts: Ts;
    };
}
interface FirestoreReader {
    /** Documents read so far; a query or page that finds none counts one, as Firestore bills it. */
    readonly reads: number;
    /** The document at `path` as plain data, or null when there is none. */
    get(path: string): Promise<PlainData | null>;
    /** Every document of a collection. */
    list(collection: string): Promise<ReadDoc[]>;
    /** The documents of a collection that match. */
    query(collection: string, options: CopyQueryOptions): Promise<ReadDoc[]>;
}
interface FirestoreReaderOptions {
    projectId: string;
    /** Default "(default)". */
    databaseId?: string;
    /** An access token for Firestore (serviceAccountToken). */
    token: () => Promise<string>;
    fetch?: typeof fetch;
    /** Each request's own limit (30 s). */
    timeoutMs?: number;
    /** Documents per page (300). */
    pageSize?: number;
    /** Aborts the reads (the service stopping). */
    signal?: AbortSignal;
}
interface LeaseFirestoreOptions extends TokenOptions {
    /**
     * The name of an environment variable the user sets on this PC to the absolute path of a service account key file
     * (outside every repository, nothing of it kept by the service). While it is set, that key signs in, whatever key
     * the lease names, and the app need not be in the lease at all: its project is then the key's own `project_id` and
     * its database "(default)" (a lease entry for the app still names a database). The lease's key file is the way only
     * when the variable is not set.
     */
    keyFileVariable?: string;
    /** Where the variable is read (default process.env). */
    env?: Record<string, string | undefined>;
}
/**
 * A service's way to its app's Firestore on this machine: the app's project in the shared lease's settings, with
 * tokens of the service account in the key file the user's environment variable names (`keyFileVariable`), else of
 * the lease's service account (its key file stays in the profile). Both are read only by serviceAccountToken, with no
 * key store. Null with no key at all: no variable, and a solo or no lease or an app not in it (or, with the variable
 * and no lease entry, a key file that cannot be read or has no project_id). Reads the host's settings, never writes
 * them (a service's dataDir is <home>/data/<name>).
 */
declare function leaseFirestoreOf(ctx: Pick<ServiceContext, 'app' | 'dataDir'>, o?: LeaseFirestoreOptions): Pick<FirestoreReaderOptions, 'projectId' | 'databaseId' | 'token'> | null;
/** An RFC 3339 time as Firestore writes it ("2026-11-16T10:00:00.123456789Z") as [seconds, nanoseconds]. */
declare function timestampParts(text: string): Ts;
/** [seconds, nanoseconds] as Firestore's RFC 3339 form, to compare with in a query. */
declare function timestampText([seconds, nanos]: Ts): string;
/** A document's path from its REST name ("projects/p/databases/d/documents/sets/abc" -> "sets/abc"). */
declare function docPathOf(name: string): string;
/**
 * A Firestore REST value as the copy's plain JSON, with desktop-kit/sync's tags (fromPlain turns them back): a
 * Timestamp {"$ts":[s,ns]}, a reference {"$ref":path}, a GeoPoint {"$geo":[lat,lng]}, Bytes {"$bytes":base64}. Throws
 * on a kind it does not know, so nothing is left out of a copy without a word.
 */
declare function restToPlain(value: unknown): unknown;
/** A document's REST fields as plain data. */
declare function fieldsToPlain(fields: unknown): PlainData;
/** Firestore's REST API, read only, as the service account. */
declare function firestoreReader(o: FirestoreReaderOptions): FirestoreReader;
/** A subcollection each found document's copy includes. */
interface SubcollectionSpec {
    /** Its id under the document ("priceHistory"). */
    id: string;
    /**
     * Its documents are created and deleted, never changed, and each has this field set to the server's time
     * ("createdAt"): after its first full read only newer documents are read, the earlier ones taken from the last copy.
     */
    appendOnly?: string;
}
interface CopyQuery {
    /** A collection path ("sets"). */
    collection: string;
    /** Equality filters a document must all match ({ userId: uid }). */
    where: Record<string, FilterValue>;
    /** Subcollections each found document's copy includes, by id or spec. */
    subcollections?: Array<string | SubcollectionSpec>;
}
interface RestCopySpec {
    source: StoreId & {
        uid: string;
    };
    /** Single documents ("userSettings/<uid>"); one that does not exist is left out. */
    docs?: string[];
    /** Collections read whole ("users/<uid>/entries"). */
    collections?: string[];
    /** Collections read where the documents match ("sets" where userId is the uid), with their subcollections. */
    queries?: CopyQuery[];
}
interface ReadCopyOptions {
    /** The last copy: its append-only subcollections are carried over, and its other subcollections stand in for any the budget does not reach. Ignored when it is from another store or account. */
    previous?: SyncCopy | null;
    /** The subcollections' reads stop starting once this many reads were spent on them (unlimited by default). */
    budget?: number;
    now?: Date;
}
interface CopyRead {
    copy: SyncCopy;
    /** Firestore reads spent. */
    reads: number;
    /** Subcollections not in the copy yet: the budget ran out before their first read. */
    pending: string[];
}
/** The latest time in `field` among the documents, or null. */
declare function latestTime(docs: Record<string, PlainData>, field: string): Ts | null;
/**
 * The account's data as a copy, read from the server. A subcollection is in the copy only once it has been read whole
 * (a copy's key for it means "complete"): when the budget runs out, the last copy's stands in, and one never read yet
 * is named in `pending` for a later run.
 */
declare function readCopyRest(reader: FirestoreReader, spec: RestCopySpec, o?: ReadCopyOptions): Promise<CopyRead>;

declare const BACKUP_KEPT = 7;
declare const BACKUP_AT = "05:00";
declare const BACKUP_RETRY_MS: number;
declare const BACKUP_CHECK_MS: number;
/** The reads a run may spend on subcollections it has not copied yet, as the desktop's history copy (Spark: 50,000 a day for everything). */
declare const BACKUP_READ_BUDGET = 10000;
declare const BACKUP_NOT_SET_UP = "Firestore is not set up for this app in this PC's service (desktop-kit-service lease app add ...)";
declare const BACKUP_NO_ACCOUNT = "No account is named for the backup yet";
/** How the service reaches the app's Firestore: its project and an access token (leaseFirestoreOf). */
type BackupFirestore = Pick<FirestoreReaderOptions, 'projectId' | 'databaseId' | 'token'>;
interface BackupRun {
    startedAt: string;
    finishedAt: string;
    /** done: written. skipped: not set up or no account. failed: tried again after retryMs. */
    outcome: 'done' | 'failed' | 'skipped';
    /** Documents in the copy now. */
    documents: number;
    /** Firestore reads the run spent. */
    reads: number;
    /** Subcollections that wait for a later run's budget. */
    pending: number;
    note?: string;
    /** The copy kept for good before a mass drop (its name in the account's folder). */
    keptBeforeDrop?: string;
}
interface ServiceBackupStatus {
    /** False: the app's Firestore is not set up in this PC's service. */
    configured: boolean;
    /** "<project>~<database>". */
    store: string | null;
    account: string | null;
    at: string;
    kept: number;
    running: boolean;
    /** The newest daily file's day. */
    lastBackupDay: string | null;
    /** The last run that wrote a copy, and the last run. */
    lastDone: BackupRun | null;
    lastRun: BackupRun | null;
}
interface ServiceBackupOptions {
    /** The app's Firestore (leaseFirestoreOf), or null: not set up on this PC. */
    firestore: BackupFirestore | null;
    /** The account's Firebase Auth uid, or null when none is named; the reader can look one up. */
    account: (reader: FirestoreReader) => string | null | Promise<string | null>;
    /** What belongs to the account. */
    spec: (uid: string) => Omit<RestCopySpec, 'source'>;
    /** The folder for the backups (absolute, outside every repository); default <dataDir>/backup. */
    root?: string;
    /** Local "HH:MM" (05:00). */
    at?: string;
    keep?: number;
    budget?: number;
    retryMs?: number;
    checkMs?: number;
    /** Words for "no account yet", saying where this app names it. */
    noAccount?: string;
    fetch?: typeof fetch;
    now?: () => Date;
}
interface ServiceBackup {
    status(): ServiceBackupStatus;
    /** Starts a run now: false while one runs. */
    runNow(): boolean;
    /** Resolves when the run in progress (if any) ends. */
    idle(): Promise<void>;
    /** The copies on this PC, newest first. */
    files(): Promise<BackupEntry[]>;
    /** GET /status, POST /run (202, or 409 while one runs), GET /files. */
    http: ApiHandler;
    stop(): void;
}
/** Throws unless the backup folder is absolute and outside every repository (the account's data is never committed). */
declare function assertBackupRoot(root: string): void;
/** Keeps the account's daily backup (see the top of this file); started from a service's start(). */
declare function startServiceBackup(ctx: Pick<ServiceContext, 'dataDir' | 'every' | 'log' | 'signal'>, o: ServiceBackupOptions): ServiceBackup;

/** The methods and request headers a page may use on the service's routes (the health route is GET only). */
declare const CORS_METHODS: string[];
declare const CORS_HEADERS: string[];
/**
 * An origin for the list, in its canonical form (scheme://host[:port]). An https origin, or http on 127.0.0.1 or
 * localhost (a dev server). Throws for "*", "null", plain http on any other host, and anything with a path, a query or
 * a user name.
 */
declare function normalizeOrigin(origin: string): string;
/** A page served from this PC's loopback address: always allowed (only a program on this PC can serve one). */
declare function isLoopbackOrigin(origin: string): boolean;
/** Whether a page's Origin may call the service. */
declare function originAllowed(origin: string, allowed: readonly string[]): boolean;
/** Whether the Host header names this service (127.0.0.1 or localhost, on its port). */
declare function hostAllowed(host: string | undefined, port: number): boolean;
type RequestCheck = {
    ok: true;
    origin?: string;
} | {
    ok: false;
    status: 403;
    reason: string;
};
/** The check every request passes before any route sees it. */
declare function checkRequest(req: Pick<http.IncomingMessage, 'headers'>, port: number, allowed: readonly string[]): RequestCheck;
/** The CORS headers for an allowed origin's request. */
declare function corsHeaders(origin: string | undefined): Record<string, string>;
/**
 * The answer to a preflight (OPTIONS) from an allowed origin: its method and headers if they are among the allowed
 * ones, and Chrome's Private Network Access consent when the page asks for it (an https page calling 127.0.0.1).
 * Null when the preflight asks for more than the service allows.
 */
declare function preflightHeaders(req: Pick<http.IncomingMessage, 'headers'>, origin: string): Record<string, string> | null;

declare const SHORTCUT_FILE = "desktop-kit service.lnk";
interface Shortcut {
    file: string;
    target: string;
    args: string;
    dir: string;
    windowStyle: number;
    description: string;
}
/** The Startup folder under %APPDATA%. */
declare const startupFolder: (appData: string) => string;
/** The shortcut: node.exe, the CLI and `start`, minimised (window style 7), working in the repository. */
declare function autostartShortcut(node: string, bin: string, appData: string): Shortcut;
/** The PowerShell command line that writes the shortcut; its values come in through the environment, never quoted in. */
declare const SHORTCUT_PS: string;
/** What the host's `autostart` option is for a running service: the Startup shortcut, written and removed as `autostart on` and `off` do. */
declare function hostAutostart(bin: string, env?: NodeJS.ProcessEnv): AutostartControl;

export { AutostartControl, BACKUP_AT, BACKUP_CHECK_MS, BACKUP_KEPT, BACKUP_NOT_SET_UP, BACKUP_NO_ACCOUNT, BACKUP_READ_BUDGET, BACKUP_RETRY_MS, CORS_HEADERS, CORS_METHODS, DATASTORE_SCOPE, FIRESTORE_URL, FirestoreLeaseSetting, HAND_BACK_TIMEOUT_MS, LEASE_MARGIN_MS, LEASE_RENEW_MS, LEASE_RETRY_MS, LEASE_TTL_MS, LOOPBACK, Lease, LeaseContext, LeaseHolder, Logger, MANIFEST_FILE, MAX_RUN_ATTEMPTS, SHORTCUT_FILE, SHORTCUT_PS, ServiceContext, TOKEN_URL, assertBackupRoot, assertKeyFileOutsideRepository, assertLoopbackHost, assertNoInspector, autostartShortcut, checkRequest, corsHeaders, createFirestoreLease, decodeFields, decodeValue, docPathOf, encodeFields, encodeValue, fieldsToPlain, firestoreLease, firestoreReader, firestoreStore, hostAllowed, hostAutostart, isLoopbackOrigin, latestTime, leaseFirestoreOf, leasePath, listenLoopback, normalizeOrigin, originAllowed, parseServiceAccountKey, preflightHeaders, readCopyRest, readServiceAccountKey, restToPlain, runPath, serviceAccountToken, signedAssertion, startServiceBackup, startupFolder, timestampParts, timestampText };
export type { BackupFirestore, BackupRun, CopyQuery, CopyQueryOptions, CopyRead, DocData, FieldValue, FilterValue, FirestoreLease, FirestoreLeaseContext, FirestoreLeaseOptions, FirestoreReader, FirestoreReaderOptions, FirestoreStoreOptions, LeaseFirestoreOptions, LeaseStore, ReadCopyOptions, ReadDoc, RequestCheck, RestCopySpec, ServiceAccountKey, ServiceBackup, ServiceBackupOptions, ServiceBackupStatus, Shortcut, StoredDoc, SubcollectionSpec, TokenOptions };
