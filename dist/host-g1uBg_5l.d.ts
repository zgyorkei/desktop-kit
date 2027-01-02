import http from 'node:http';

interface Logger {
    info(message: string): void;
    warn(message: string): void;
    error(message: string, err?: unknown): void;
    /** The same log, its lines marked with a scope (a service's name). */
    child(scope: string): Logger;
}
/** The text with anything that looks like a credential replaced by [redacted]. */
declare function redact(text: string): string;
/** An error's message for a response or the health route: redacted, one line, no folders of this PC, short. */
declare function publicMessage(err: unknown): string;
interface FileLoggerOptions {
    /** Rotate when the file is past this size (default about a megabyte). */
    maxBytes?: number;
    /** Old files kept: service.log.1 to service.log.<keep> (default 3). */
    keep?: number;
    /** Also writes each line here (the CLI's `run` passes the console). */
    echo?: (line: string) => void;
    now?: () => Date;
}
/** A logger writing to `file`, synchronously (a line is on disk before the next one, even if the process dies). */
declare function fileLogger(file: string, o?: FileLoggerOptions): Logger;
/** A logger that keeps its lines in memory (tests), redacted like the file's. */
declare function memoryLogger(lines?: string[]): Logger & {
    lines: string[];
};

type ServiceKind = 'leased' | 'local';
/** A service an app registered on this machine. */
interface ServiceEntry {
    /** The module that defines it (an absolute path), imported only while the service is on. */
    module?: string;
    /** The app it belongs to and its kind, as the module declared them when it was added (shown by `services list`). */
    app?: string;
    kind?: ServiceKind;
    /** The per-machine switch. Missing or anything but true: off. */
    on: boolean;
    /**
     * DK.SERVICE.MANIFEST-SYNC: the app whose desktop-kit.app.json lists this module (a sync registered it, or took over
     * what was registered by hand). Absent: registered by hand and listed in no manifest.
     */
    manifest?: string;
    /** Switched off by hand (`services off`, or found off when the sync took it over): a sync never switches it on. */
    offByHand?: boolean;
    /** The module is no longer listed in its manifest: the sync switched it off, and `services list` shows it as gone. */
    gone?: boolean;
}
/** A module a manifest lists that this machine could not register yet: its file is not built, or it did not load. */
interface PendingModule {
    /** The app's id in its manifest, and the app's folder. */
    app: string;
    folder: string;
    /** The module as the manifest names it (a path inside the app, with /). */
    module: string;
    why: 'missing' | 'error';
    /** Why it did not load (redacted, one line); only for `error`. */
    error?: string;
    /** The manifest's build steps for it, when it names some (each one a program and its arguments). */
    build?: string[][];
}
/** An app's Firebase project, where the shared lease keeps the app's lease document and its job runs. */
interface FirestoreLeaseApp {
    /** The app's Firebase project (its Google Cloud project id). */
    projectId: string;
    /** The service account key file the service signs in with: an absolute path in the profile, never a repository. */
    keyFile: string;
    /** Default "(default)". */
    databaseId?: string;
}
/** The shared lease: a Firestore document per app (leases/<app>) in the app's own project. */
interface FirestoreLeaseSetting {
    /** This machine is the preferred holder (the mini PC): it asks for the lease back from a machine that is not. */
    preferred: boolean;
    apps: Record<string, FirestoreLeaseApp>;
}
/**
 * Which lease the leased services wait for. 'none' (the default): no lease, so no leased service runs (fail closed).
 * 'solo': this machine always holds it (one machine only, never on two). { firestore }: the shared lease, one machine
 * at a time across the mini PC and the user's PC (README, "The shared lease"). { module }: a module of your own whose
 * createLease(context) returns the Lease.
 */
type LeaseSetting = 'none' | 'solo' | {
    module: string;
} | {
    firestore: FirestoreLeaseSetting;
};
/** A Chrome app the tray shows an icon for (CHROME.TRAY): its installed app id, the name on its tooltip, its face. */
interface TrayApp {
    /** Chrome's id of the installed app (32 letters a to p), as chrome://apps or pwa-kit's install shows it. */
    appId: string;
    /** The name on the tooltip and the menu (default the app's name in the settings). */
    name?: string;
    /** An .ico or .png file (an absolute path) drawn as the icon; without one, a tile with the name's first letter. */
    icon?: string;
    /** The letter tile's colour, #rrggbb. */
    color?: string;
}
/** The tray on this machine: one icon per app while the service runs, the switch off on a machine without a desktop. */
interface TraySetting {
    /** The per-machine switch (default on; no app named means no tray either). */
    on: boolean;
    apps: Record<string, TrayApp>;
    /** The folder of a built pwa-kit (its dist/browser holds openApp), when desktop-kit cannot import pwa-kit itself. */
    pwaKit?: string;
}
declare const APP_ID: RegExp;
interface ServiceSettings {
    /** This machine as the lease and the health route name it: a random id kept for good, and the computer's name. */
    machine: {
        id: string;
        name: string;
    };
    port: number;
    /** The web apps' own origins that may call the service (https, e.g. https://lego-tracker.vercel.app). */
    origins: string[];
    /** Where an origin came from: origin -> the app whose manifest listed it. An origin not named here was added by hand. */
    originsFrom?: Record<string, string>;
    /** Origins removed by hand (`origins remove`): a manifest sync never adds them again. */
    originsOff?: string[];
    services: Record<string, ServiceEntry>;
    /** Modules a manifest lists that could not be registered yet (not built, or not loading); `services list` shows them. */
    pending?: PendingModule[];
    lease: LeaseSetting;
    /** The tray (read settings always have it; a file without it reads as on with no app, so no tray). */
    tray?: TraySetting;
}
declare const DEFAULT_PORT = 47380;
declare const SETTINGS_FILE = "service.json";
/**
 * The service's folder in the user's profile: DESKTOP_KIT_SERVICE_HOME if set, else %LOCALAPPDATA%\desktop-kit\service
 * on Windows and ~/.local/state/desktop-kit/service elsewhere.
 */
declare function serviceHome(env?: NodeJS.ProcessEnv): string;
/** Throws when the folder is inside a git repository: the switch and the origins are this machine's, never committed. */
declare function assertOutsideRepository(home: string): void;
/** A Google Cloud project id, and a Firestore database id. */
declare const PROJECT_ID: RegExp;
declare const DATABASE_ID: RegExp;
/** Checks one tray app entry; a reason when it is not one. */
declare function trayAppProblem(e: TrayApp): string | undefined;
/** Whether the setting is the shared (Firestore) lease. */
declare const isFirestoreLease: (s: LeaseSetting) => s is {
    firestore: FirestoreLeaseSetting;
};
/**
 * The settings as read from the file, checked. Anything doubtful about a service makes it off, never on. A "host" in
 * the file other than 127.0.0.1 is refused outright: the service listens on loopback only.
 */
declare function parseSettings(raw: unknown, warn?: (message: string) => void): ServiceSettings;
/** Fresh settings for this machine: a new id, the computer's name, nothing registered, nothing on. */
declare const defaultSettings: () => ServiceSettings;
declare const settingsFile: (home: string) => string;
/** Reads the settings, writing fresh ones the first time. Throws on a file it cannot read as settings (fail closed). */
declare function loadSettings(home: string, warn?: (message: string) => void): ServiceSettings;
declare function saveSettings(home: string, settings: ServiceSettings): void;
/** Reads, changes and writes the settings in one step. */
declare function updateSettings(home: string, change: (s: ServiceSettings) => void): ServiceSettings;
/** Whether the switch has the service on. Off unless the file says "on": true. */
declare const isOn: (settings: ServiceSettings, name: string) => boolean;
/** Registers a service by name (off unless `on`), or updates its module, app and kind; its switch is kept. */
declare function registerService(home: string, name: string, entry: Omit<ServiceEntry, 'on'> & {
    on?: boolean;
}): ServiceSettings;
declare function unregisterService(home: string, name: string): boolean;
/**
 * Turns a registered service on or off on this machine. The switch is the user's: one switched off is recorded as off by
 * hand, and a manifest sync keeps it off (DK.SERVICE.MANIFEST-SYNC); switched on again, the record goes.
 */
declare function setServiceOn(home: string, name: string, on: boolean): ServiceSettings;
/** Allows an origin by hand (the same checks a manifest's origins pass). It is then the user's: a manifest dropping it later does not remove it. */
declare function addOrigin(home: string, origin: string): string;
/** Makes the lease the shared one (keeping its apps and the preferred flag when it already is). */
declare function setFirestoreLease(home: string): ServiceSettings;
/** Sets an app's Firebase project for the shared lease, and makes the lease the shared one. */
declare function setLeaseApp(home: string, app: string, entry: FirestoreLeaseApp): ServiceSettings;
/** Takes an app out of the shared lease; returns its entry as it was, or undefined. */
declare function removeLeaseApp(home: string, app: string): FirestoreLeaseApp | undefined;
/** Makes this machine the shared lease's preferred holder, or not. Throws unless the lease is the shared one. */
declare function setLeasePreferred(home: string, preferred: boolean): ServiceSettings;
declare function removeOrigin(home: string, origin: string): boolean;
/** The tray's per-machine switch (off on the mini PC, which has no desktop to show it on). */
declare function setTrayOn(home: string, on: boolean): ServiceSettings;
/** Names an app the tray shows an icon for, or changes its entry. */
declare function setTrayApp(home: string, app: string, entry: TrayApp): ServiceSettings;
declare function removeTrayApp(home: string, app: string): boolean;
/** Names the folder of a built pwa-kit for the tray's clicks (absolute), or clears it (undefined). */
declare function setTrayPwaKit(home: string, folder: string | undefined): ServiceSettings;

interface LeaseHolder {
    id: string;
    name: string;
}
/**
 * This machine's part in an app's lease, for the health route. 'holder': it holds the lease. 'standby': another
 * machine holds it, or it is free and about to be taken. 'asking': the preferred machine has asked the holder to hand it
 * over. 'handing-back': stopping its leased services to hand the lease to the preferred machine. 'unreachable': the
 * lease's store cannot be reached (nothing leased starts; a running one stops when the lease would run out).
 * 'unconfigured': no store is set for the app on this machine. 'off': no leased service of the app is on here.
 */
type LeaseRole = 'holder' | 'standby' | 'asking' | 'handing-back' | 'unreachable' | 'unconfigured' | 'off';
/** An app's lease as this machine last knew it. */
interface LeaseState {
    /** This machine holds it: its leased services of the app may run. */
    holds: boolean;
    /** Who holds it, when known (this machine or another). */
    holder?: LeaseHolder;
    /** When the holder's hold runs out unless renewed (ms since 1970). */
    expiresAt?: number;
    /** This machine's part in it, when the lease tells. */
    role?: LeaseRole;
}
/** What a claim of a retried run adds (DK.SERVICE.DAILY-RETRY): a daily job that fails is made again through the day. */
interface ClaimOptions {
    /** The most attempts the run may have had, this one included (default: the lease's own, 2). */
    maxAttempts?: number;
    /**
     * This machine's own earlier attempt at the run ended in failure, though its record may still read `running` (the
     * write of its end failed, as it does when the store's quota is what the run failed on): claim it again. A `running`
     * record of another machine, or one this machine has no failure of, is still never made again.
     */
    again?: boolean;
}
interface Lease {
    /** 'none', 'solo', 'firestore', or the plug-in's own name. */
    readonly mode: string;
    /** Whether this machine is the preferred holder (the shared lease tells; the others do not). */
    readonly preferred?: boolean;
    /** The app's lease as last known. Never throws, never waits. */
    state(app: string): LeaseState;
    /** This machine has a leased service of the app on: take the lease when it is free and keep it. */
    want(app: string): void;
    /** No leased service of the app is on here any more: let the lease go. */
    release(app: string): Promise<void>;
    /**
     * Claims one run of a timed job (a day's run of a daily job, an interval's run of an every() job), so that across a
     * hand-over it runs once, not on both machines. True: this machine runs it. False: it is or was run elsewhere. Throws
     * when it cannot tell (the store unreachable): the run is not made, and is tried again later. A lease older than the
     * options ignores them (a daily job's retries then stop at the attempts it allows).
     */
    claimRun(app: string, job: string, slot: string, options?: ClaimOptions): Promise<boolean>;
    /** Tells how a claimed run ended. A failed run may be claimed once more (the next holder tries it again). */
    finishRun?(app: string, job: string, slot: string, ok: boolean): Promise<void>;
    /**
     * Calls back whenever an app's state changes (the host then starts or stops the app's leased services). A listener
     * may return a promise: the lease waits for it (within a time limit) before it hands the lease to another machine,
     * so the services here have stopped before the other machine starts its own.
     */
    onChange(listener: (app: string) => void | Promise<unknown>): () => void;
    close(): Promise<void>;
}
/** What a lease module's createLease gets. */
interface LeaseContext {
    machine: LeaseHolder;
    log: Logger;
    /** A folder of the lease's own in the profile. */
    dataDir: string;
}
/** A lease module (CHROME.LEASE): `export function createLease(context) { ... }`. */
type CreateLease = (context: LeaseContext) => Lease | Promise<Lease>;
/** No lease: no machine holds one, so no leased service runs here. The default until a lease is set. */
declare function noLease(): Lease;
/** This machine always holds every app's lease. For a single machine only: two machines on solo both run the jobs. */
declare function soloLease(machine: LeaseHolder): Lease;
/**
 * A lease that never throws out of state(): anything doubtful there reads as not held. claimRun's "cannot tell" still
 * throws (the caller then neither runs the job nor marks it as run elsewhere); a claim that answers anything but true is
 * not a claim.
 */
declare function failClosed(lease: Lease, log: Logger): Lease;
/** The lease the settings name. A lease that fails to load or start leaves no lease (nothing leased runs). */
declare function leaseFromSetting(setting: LeaseSetting, context: LeaseContext): Promise<Lease>;

/** A route handler in the Express shape: the request, the response and `next` for a request it does not answer. */
type ApiHandler = (req: http.IncomingMessage, res: http.ServerResponse, next: (err?: unknown) => void) => void;
/** One entry a service puts on its app's tray menu: a plain item, a check box (`checked` set), or a separator. */
type TrayEntry = {
    id: string;
    text: string;
    checked?: boolean;
    disabled?: boolean;
} | {
    sep: true;
};
/**
 * A service's part of its app's tray menu (CHROME.BT.TRAY-MENU). Every call does nothing when the tray is off or does not
 * name the app. The entries sit on the menu between the page's quick actions and "Changes waiting", and go when the
 * service stops; they are not kept across a restart, so start() sets them again.
 */
interface ServiceTray {
    /** Replaces this service's entries (at most 12, ids of letters, digits, "_", "." and "-" up to 40 long, each id once). */
    setEntries(entries: TrayEntry[]): void;
    /** The one handler of a click on one of this service's entries (given the entry's id); a check box is not toggled by the menu, so set the entries again. */
    onClick(cb: (id: string) => unknown): void;
    /** A balloon from the app's icon (Windows' own notification area); an empty or blank text shows no balloon. */
    notify(title: string, text: string): void;
    /** A short state in the icon's tooltip ("checking wishlist prices"); undefined clears it. */
    setStatus(text: string | undefined): void;
    /** Whether a window of the app has its stream open (pwa-kit's connectService). */
    windowOpen(): boolean;
    /** Called when the first window of the app opens (true) and when the last one closes (false). */
    onWindow(cb: (open: boolean) => void): void;
    /**
     * Exit the app on this PC, as the tray menu's Exit does (DK.TRAY.EXIT): every open page of the app is told to exit
     * (the `exit` event, see the README's protocol; its own `window.close()` is refused by Chrome for a window that has
     * moved) and the tray host closes what is left of its windows (the way that works), its tray icon is
     * removed, and its timed jobs and services stop (this service included, so code after the call may find its signal
     * aborted), until a window of the app opens again (its pin, the Start menu). Kept across restarts of the service.
     * Does nothing, and logs a warning, for an app none of whose pages has ever opened its event stream (pwa-kit's
     * connectService): nothing could bring it back (DK.TRAY.EXIT.UNLINKED).
     */
    exit(): void;
    /** The same as exit(): the name this method had when it only held the app's jobs and kept its icon. */
    quit(): void;
    /** Start at sign-in (the service's Startup shortcut); set throws where the host has no autostart. */
    autostart: AutostartControl;
}
/** Whether the service starts at sign-in on this PC, and the switch for it (the host's: the Startup shortcut `autostart on` writes). */
interface AutostartControl {
    get(): boolean;
    set(on: boolean): void | Promise<void>;
}
interface ServiceContext {
    name: string;
    app: string;
    kind: ServiceKind;
    machine: LeaseHolder;
    /** The service's lines in the service's log. */
    log: Logger;
    /** Aborted when the service is stopped (switched off, the lease lost, the service stopping). */
    signal: AbortSignal;
    /** A folder of the service's own in the profile (its state, a scraper's browser profiles). */
    dataDir: string;
    /** A folder shared by every service of the app (a setting several of them read), in the profile. */
    appDataDir: string;
    /** The host's own address (http://127.0.0.1:<port>), for a service that calls another service's routes. */
    hostUrl: string;
    /** The app's tray menu, its notifications, its window and exit (see ServiceTray). */
    tray: ServiceTray;
    /**
     * Runs `job` every `ms` (at least a second), never two at once, until the service stops. For a leased service `ms` is
     * at least a minute: the job runs once per interval of the clock (the same intervals on every machine), and each run
     * is claimed through the lease first, so a hand-over between machines neither repeats nor doubles a run. The job's
     * name (lower case letters, digits, hyphens; default "every-<ms>") names its runs in the lease.
     */
    every(ms: number, job: (signal: AbortSignal) => unknown, options?: {
        name?: string;
    }): void;
    /**
     * Runs `job` once a day at or after `at` (local "HH:MM"), also on the first check after the PC wakes past it. For a
     * leased service each day's run is claimed through the lease first, so a hand-over between machines runs it once. The
     * job's name defaults to "daily-HHMM".
     *
     * The day is marked done only when the run succeeds (the job returns, or its promise resolves, without `retryAt` in
     * the result). A run that throws, or returns `{ retryAt }` (see RetryAt), is tried again on the same day: after 15
     * minutes, 30 minutes, an hour, then every hour, or at the `retryAt` the job names, until it succeeds or the day ends
     * (the next day's run starts afresh). A run missed while the PC was off, or the app paused, or the service stopped, is
     * made once when it can (the first check after), not once for each day or each try missed. A run a stop cut off (the
     * signal aborted) is tried again at once when the service starts.
     */
    daily(at: string, job: (signal: AbortSignal) => unknown, options?: {
        name?: string;
    }): void;
    /**
     * Sets the service's one-line note, shown next to its state by `status` and by the health route (a job that cannot
     * run says why here, for example a missing setting). The note is redacted like an error (no credential, no folder of
     * this PC) and cut to 200 characters; no argument (or an empty one) clears it. It is cleared when the service stops
     * or fails, and ignored once the service has been told to stop. Name what is missing, never a value.
     */
    status(note?: string): void;
    /**
     * Sets this service's share of its app's count on the tray icon (a whole number, 0 clears it), e.g. the new films a
     * timed job found while no window is open. The app's count is the page's own count plus every service's share; a
     * page that reports its count takes the shares as seen (they go back to 0). Nothing happens when the tray is off.
     */
    setCount(n: number): void;
    /** Adds to this service's share of its app's tray count (see setCount). */
    addCount(n: number): void;
    /**
     * Runs `fn` as work the host lets finish: while it runs, the host does not restart itself to load updated code
     * (DK.SERVICE.RELOAD-ON-UPDATE). Timed jobs (`every`, `daily`) and the service's route requests count already; wrap what
     * a service starts by itself, such as a scrape a timer or an event starts, so a restart waits for it. Returns what `fn` returns.
     */
    work<T>(fn: () => T | Promise<T>): Promise<T>;
}
/**
 * A service's route handler: an ApiHandler that may also be async. A throw, or a rejected promise, is logged and answers
 * 500 (the answer is ended when it had begun); it never ends the host.
 */
type ServiceHttpHandler = (...args: Parameters<ApiHandler>) => void | Promise<void>;
/** A started service: what to call to stop it, and its routes (mounted at /services/<name>/). */
interface RunningService {
    stop?(): void | Promise<void>;
    http?: ServiceHttpHandler;
}
interface ServiceDefinition {
    /** The name it is registered and switched by (lower case, digits, hyphens). */
    name: string;
    /** The app it belongs to: its lease is the app's. */
    app: string;
    /** 'leased': a timed job or a scraper, runs only where the app's lease is held. 'local': answers on this PC, never leased. */
    kind: ServiceKind;
    description?: string;
    start(context: ServiceContext): RunningService | void | Promise<RunningService | void>;
}
/** Checks a definition and returns it (a service module's default export). */
declare function defineService<T extends ServiceDefinition>(definition: T): T;
declare function assertDefinition(d: unknown): asserts d is ServiceDefinition;
/** The definition a service module exports (its default export, or `service`). */
declare function definitionOf(mod: unknown): ServiceDefinition;
/**
 * What a daily job says when its run did not finish and it knows when to try again (DK.SERVICE.DAILY-RETRY): a returned
 * object with `retryAt`, or an error it throws that carries one (`Object.assign(new Error('quota'), { retryAt })`). The
 * time is a Date, epoch milliseconds or an ISO string ("2026-12-24T08:00:00Z"); the host takes it in place of its own
 * backoff, and at least a minute from now. A result without `retryAt` is a success.
 */
interface RetryAt {
    retryAt: Date | number | string;
}
/**
 * The time a job's result (or the error it threw) names for its next try, in epoch milliseconds. undefined: it names none
 * (a returned value without one is a success); NaN: it names one that cannot be read (a failure with the host's own backoff).
 */
declare function retryAtOf(x: unknown): number | undefined;
/** The wait before a daily job's next try after its n-th failure of the day (n from 1): 15 minutes, 30 minutes, an hour, then hourly. */
declare const DAILY_RETRY_BACKOFF_MS: readonly number[];
declare function retryDelayMs(failures: number): number;
/** A retry time a job names is at least this far from now (a job that names a moment already gone is not asked again at once). */
declare const MIN_RETRY_MS = 60000;
/** The attempts a daily run may have through the lease in one day (hourly after the first three, so the day's end comes first). */
declare const DAILY_MAX_ATTEMPTS = 24;
/** The start of the local day after `at`'s, in epoch milliseconds: a daily job's retries end there. */
declare function endOfDay(at: Date): number;
/** The local day ("YYYY-MM-DD") of a moment. */
declare function localDay(at: Date): string;
/** The day whose run of a daily job at `at` is due at `now`, or null (before the time, or the day's run done). */
declare function dueDay(now: Date, at: string, lastDay: string | undefined): string | null;

type Role = 'mini' | 'pc' | 'solo';

type SyncRole = Role;
interface ManifestSyncOptions {
    /** The settings folder (service.json, and setup.json beside it). */
    home: string;
    /** The kit's folder, for the catalog (default: setup.json's kit folder). */
    kitFolder?: string;
    /** How a module is loaded to read its definition (the host's own loader). */
    importModule: (file: string) => Promise<unknown>;
    log: Logger;
    /** This machine's role, when it is not in setup.json (default: setup.json's, else told by the lease setting). */
    role?: SyncRole;
}
interface ManifestSyncResult {
    /** The settings file was written. */
    changed: boolean;
    /** The ids of the apps whose manifests were read. */
    apps: string[];
    /** The folders holding a manifest (a file watch looks at each of them). */
    watch: string[];
}
interface ManifestSync {
    /** One sync: reads the manifests, changes service.json when they say so, logs one line per change. Never throws for a manifest. */
    run(): Promise<ManifestSyncResult>;
}
/**
 * The role when setup.json names none: the lease setting is what the setup program sets for each role (solo: "lease
 * solo"; the mini PC: the shared lease with this machine preferred; the own PC: the shared lease).
 */
declare function roleOfLease(lease: LeaseSetting): SyncRole;
declare function createManifestSync(o: ManifestSyncOptions): ManifestSync;

declare const TRAY_STATE_FILE = "tray.json";
/** How often the running tray looks at each icon file again (a stat), to draw one that was rewritten under the same path (DK.TRAY.ICON-FOLLOWS). */
declare const ICON_CHECK_MS = 30000;
/** The longest status an app may report (the tooltip shows what fits in TIP_MAX). */
declare const STATUS_MAX = 120;
declare const MENU_MAX = 16;
/**
 * An entry of an app's own menu: '-' is a separator, `actions` all its quick actions, `action:<id>` one of them,
 * `services` the entries its services set (ServiceTray.setEntries), `autostart` Start with Windows. `quit` and `exit` are
 * accepted and name no place: Exit is on every menu, last (DK.TRAY.EXIT).
 */
declare const MENU_TOKEN: RegExp;
/** The menu of an app that names none (Exit is added last to this and to every app's own menu). */
declare const DEFAULT_MENU: readonly string[];
/** The menu entry that exits the app (a stale click id `quit` is the same). */
declare const EXIT_ID = "exit";
/** Open pages are asked to close; what is left of the app's windows is closed by the host this long after (and again, see CLOSE_PASSES). */
declare const CLOSE_DELAY_MS = 1500;
declare const CLOSE_RETRY_MS = 2000;
/** At least two passes of the host's window close (Chrome shows a window's page to UI Automation only after the first query), up to this many while a page stream is still open. */
declare const CLOSE_PASSES = 4;
/** The page origins the tray remembers per app (the windows are found by them). */
declare const MAX_ORIGINS = 4;
/** The window titles a page reported (`title` in its report) the tray remembers per app, and the longest one: the windows are found by them too. */
declare const MAX_TITLES = 4;
declare const WINDOW_TITLE_MAX = 80;
/** A quick action a page offers on its tray menu: opened in the app at `url` (the page's own origin). */
interface TrayAction {
    id: string;
    title: string;
    url: string;
}
/** What the tray keeps per app (tray.json in the service's folder), so a count survives a restart of the service. */
interface TrayAppState {
    /** The page's own count, as it last reported it. */
    page: number;
    /** Each service's share (ServiceContext.setCount); a page report takes them as seen. */
    services: Record<string, number>;
    /** Changes waiting for the desktop. */
    pending: number;
    actions: TrayAction[];
    /** The app's timed jobs are paused (the menu's check box). */
    paused: boolean;
    /**
     * The app has exited on this PC (the tray's Exit, ServiceTray.exit; DK.TRAY.EXIT): no icon, its timed jobs and services
     * stopped, until a window of the app opens (its page's stream connects). tray.json before DK.TRAY.EXIT held `quit` for it.
     */
    exited: boolean;
    /**
     * A page of the app has opened its event stream at least once (pwa-kit's connectService; DK.TRAY.EXIT.UNLINKED). Only
     * then is Exit offered (the menu, ctx.tray.exit): an exited app comes back only by a window's stream connecting, so an
     * app whose page never connects would be stranded by it. Kept once true, never cleared. Absent: no page has linked.
     */
    linked?: boolean;
    /** The app's own tooltip line (CHROME.LT.TRAY-MENU), in place of "N new". */
    status?: string;
    /** The app's own menu (MENU_TOKEN entries); none: DEFAULT_MENU. */
    menu?: string[];
    /** The origins the app's pages were seen at (their requests' Origin), the newest last: its windows are found by them. */
    origins?: string[];
    /** The titles the app's pages reported for their windows (a window's name is its page's title), the newest last: its windows are found by them too. */
    titles?: string[];
}
interface TrayMenuItem {
    id?: string;
    text?: string;
    bold?: boolean;
    disabled?: boolean;
    checked?: boolean;
    sep?: boolean;
}
/** One icon as the host draws it. */
interface TrayView {
    app: string;
    tip: string;
    /** The red number: '' (none), '1' to '99', '99+'. */
    label: string;
    visible: boolean;
    icon?: string;
    /**
     * The icon file's modified time and size (iconStamp), when the file is there. The host draws a face once per key and keeps
     * it, so a file rewritten under the same path (Chrome writes its app's .ico again when the app is installed again) is
     * drawn again only because this changed (DK.TRAY.ICON-FOLLOWS).
     */
    stamp?: string;
    color?: string;
    /** The letter on the tile drawn when there is no icon file. */
    letter: string;
    menu: TrayMenuItem[];
}
/** The file's modified time (ms) and size as one word, to tell a file that was written again; undefined when it is not there. */
declare function iconStamp(file: string | undefined): string | undefined;
/** The app's count: the page's own plus every service's share. */
declare const trayCount: (s: TrayAppState) => number;
declare const trayLabel: (count: number) => string;
/** A reported status as one line: control characters and runs of spaces made one space, STATUS_MAX at most. */
declare const trayStatusText: (text: string) => string;
/**
 * "BrickBudget: 3 new, 2 changes waiting (timed jobs paused) - checking wishlist prices", "SmakMal: 0 new (none)", or with
 * the app's own status line (CHROME.LT.TRAY-MENU) "Brick Tracker: 57 sets in Firebase, prices 1 Dec, 04:02"; 63 characters
 * at most. `status` is a service's short state (ServiceTray.setStatus). An exited app has no icon, so no tooltip.
 */
declare function trayTip(name: string, s: TrayAppState, status?: string, update?: TrayUpdate): string;
declare const SERVICE_ENTRY_MAX = 12;
/**
 * The service's own code on disk is newer than what it runs (DK.SERVICE.RELOAD-ON-UPDATE), shown on every icon.
 * `ready`: the menu offers "Restart to update". `waiting`: a restart is asked and a job is still running, so no new job
 * starts and the restart follows the last one. `restarting`: everything has stopped or is stopping.
 */
interface TrayUpdate {
    state: 'ready' | 'waiting' | 'restarting';
}
/** The menu entry's id and text for an update; the entry sits above Exit (the last) on every app's menu, custom or not. */
declare const UPDATE_ID = "update";
declare const updateEntry: (u: TrayUpdate) => TrayMenuItem;
/** The words the tooltip ends with while an update is there. */
declare const updateTip: (u: TrayUpdate) => string;
/** The menu entry Exit: the last entry of the menu of every app whose page has linked (DK.TRAY.EXIT, DK.TRAY.EXIT.UNLINKED). */
declare const exitEntry: () => TrayMenuItem;
/** The id of the greyed note that stands where Exit will be for an app whose page has not linked yet (DK.TRAY.EXIT.GONE). */
declare const EXIT_WAIT_ID = "exit-wait";
/**
 * DK.TRAY.EXIT.GONE: what an app without Exit shows in its place, so the missing entry is not a mystery. It is greyed (a
 * click does nothing) and says what brings Exit: a window of the app opening once, with a page that connects.
 */
declare const exitWaitEntry: () => TrayMenuItem;
/**
 * The app's menu, in its own order (`s.menu`) or DEFAULT_MENU's; each entry once, a separator only between two entries.
 * Open, the page's quick actions, the services' entries (`services`: ids svc:<service>:<id>, by service name), Changes
 * waiting, Pause timed jobs, Start with Windows, Hide. `entries` are the services' own, by service name; a custom menu
 * without `services` shows none. While an update waits, "Restart to update" comes after them, and Exit is the last entry
 * whatever the menu is, once a page of the app has linked (`s.linked`; before it a greyed "Exit (open its window once
 * first)" stands there: an app that cannot come back from Exit is not offered it). The tokens `quit` and `exit` in an
 * app's menu place nothing.
 */
declare function trayMenu(name: string, s: TrayAppState, entries?: Record<string, readonly TrayEntry[]>, autostart?: boolean, update?: TrayUpdate): TrayMenuItem[];
/**
 * A name as a person writes it, to compare names: accents dropped, lower case, letters and digits only ("Brick Tracker",
 * "brick-tracker" and "bricktracker" are one word; "SmakMål" is "smakmal").
 */
declare const appWord: (text: string) => string;
declare function trayView(app: string, conf: TrayApp, s: TrayAppState, hidden: boolean, entries?: Record<string, readonly TrayEntry[]>, status?: string, autostart?: boolean, update?: TrayUpdate): TrayView;
/** JSON with every character past ASCII escaped: the host's reader and Windows PowerShell's console agree on ASCII only. */
declare function asciiJson(v: unknown): string;
/** The counts the tray keeps (tray.json in the service's folder); an unreadable file reads as none. */
declare function readTrayState(home: string): Record<string, TrayAppState>;
/**
 * Ends an app's exit in tray.json without a running service (`tray unexit` while the service is stopped; DK.TRAY.EXIT.UNLINKED):
 * the app's other fields stay as they are. False only when the file is missing (ENOENT), the app is not in it, or the app
 * had not exited. A file that cannot be read or parsed, or a write that fails (EPERM, EBUSY), throws: the app is still
 * exited then, which the caller must not report as "had not exited".
 */
declare function clearExitedInFile(home: string, app: string): boolean;
/**
 * The host's fixed script, one line (stdin's -Command - runs it as it reads it), single quotes only. It answers `ready`
 * once its own reader holds stdin, so the next line (the start: the service's pid) is not taken as a command; a Forms
 * timer polls the next line, so the message loop never blocks. The face (the app's icon or a letter tile, with the red
 * number) is a 32 px bitmap made into an icon by GetHicon, kept per app, label and icon file stamp (a few at most), so no
 * handle is made twice; an icon file written again has a new stamp, so it is drawn again (DK.TRAY.ICON-FOLLOWS; a picture
 * of another size than 32 px is scaled down with bicubic smoothing). A taskbar window that changes (Explorer started again) has every shown icon added again.
 */
declare const TRAY_SCRIPT: string;
/** Windows' own signed PowerShell 5.1, never one found on the PATH. */
declare const powershellPath: (env?: NodeJS.ProcessEnv) => string;
/** Hidden, no profile, single-threaded apartment (Windows Forms needs it), the script on stdin. */
declare const trayArgs: () => string[];
/** The host's environment: only what Windows and PowerShell need; none of the service's own keys or settings. */
declare function trayEnv(env?: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
/** The running host as the tray sees it (a fake in the cases). */
interface TrayChild {
    write(line: string): void;
    /** Closes its stdin: the host ends. */
    end(): void;
    kill(): void;
    onLine(cb: (line: string) => void): void;
    onExit(cb: (code: number | null, detail?: string) => void): void;
}
type TraySpawn = () => TrayChild;
/** The real host: the signed powershell.exe, hidden, its script written on stdin. */
declare function spawnTrayHost(): TrayChild;
/** Opens an installed Chrome app: pwa-kit/browser's openApp, or a fake in the cases. */
type TrayLauncher = (o: {
    appId: string;
    extraArgs?: string[];
}) => unknown;
/**
 * pwa-kit/browser's openApp: the package when this folder can import it, else the built kit in the `pwaKit` folder the
 * tray setting names. Undefined when neither loads (the tray stays; a click is logged).
 */
declare function loadOpenApp(pwaKit: string | undefined, importModule: (spec: string) => Promise<unknown>): Promise<TrayLauncher | undefined>;
interface TrayOptions {
    /** The service's folder: tray.json is kept there. */
    home: string;
    log: Logger;
    /** Default: Windows' PowerShell (spawnTrayHost). */
    spawn?: TraySpawn;
    /** Default: pwa-kit/browser's openApp (loadOpenApp). */
    openApp?: TrayLauncher;
    /** How loadOpenApp imports (the cases make it fail). */
    importModule?: (spec: string) => Promise<unknown>;
    /** Default process.platform; the tray draws on Windows only. */
    platform?: NodeJS.Platform;
    /** The process the host watches (it ends when that one is gone); default process.pid. */
    pid?: number;
    restartDelayMs?: number;
    /** How often the tray looks at each icon file for a change (default ICON_CHECK_MS). */
    iconCheckMs?: number;
    /**
     * The menu's Start with Windows: the service's start at sign-in (the host's own, `ServiceContext.tray.autostart`); the
     * host passes it. Default (a Tray built alone): the service's Startup shortcut, read only for a menu that has the entry.
     */
    autostart?: AutostartControl;
    /**
     * What "Restart to update" does (the host's request for a restart when no job is running). None: the host cannot restart
     * itself (a foreground `run`, a case), so the tray never offers the entry.
     */
    restart?: () => void;
    /**
     * An app exited (true) or its exit ended (false; a window of it opened): the host stops or starts that app's services
     * (DK.TRAY.EXIT). Called after the state is kept and the icon removed or drawn.
     */
    onExitChange?: (app: string, exited: boolean) => void;
    /** How long after Exit the host closes what is left of the app's windows (default CLOSE_DELAY_MS), and between its passes (CLOSE_RETRY_MS). */
    closeDelayMs?: number;
    closeRetryMs?: number;
    /** The longest the first close pass waits for a page that said it is saving (default EXIT_WAIT_MS), and how soon it follows once the page is done (EXIT_DONE_DELAY_MS). */
    exitWaitMs?: number;
    exitDoneMs?: number;
}
interface TrayAppStatus {
    count: number;
    pending: number;
    paused: boolean;
    exited: boolean;
    linked: boolean;
    hidden: boolean;
    open: boolean;
}
/**
 * A page's report as it came in (POST /tray/<app>), checked by report(). An empty status clears it. `exiting` is a note, not
 * state (DK.TRAY.EXIT.BT-SHEET-ON-EXIT): true while the page saves before its window closes after the tray's Exit, false
 * when it is done; it is not kept.
 */
interface TrayReport {
    count?: number;
    pending?: number;
    actions?: TrayAction[];
    status?: string;
    menu?: string[];
    title?: string;
    exiting?: boolean;
}
/** The entries a service sets, checked: a list of 12 at most, each id once, each text there. */
declare function checkEntries(entries: unknown): TrayEntry[];
declare class Tray {
    private readonly o;
    private setting;
    private readonly state;
    /** app -> service -> what the service has on the menu */
    private readonly svc;
    private readonly hidden;
    private autostart?;
    private readonly streams;
    private child?;
    private up;
    private readonly sent;
    private restarts;
    private startedAt;
    private restartTimer?;
    /** While the host is up: the look at each icon file again (a rewritten file is drawn again; DK.TRAY.ICON-FOLLOWS). */
    private iconTimer?;
    private gaveUp;
    private stopped;
    private warnedPlatform;
    private warnedLauncher;
    private launcher?;
    private readonly platform;
    private update?;
    /** Clicks on a service's entry that have not finished: work the host lets end before it restarts. */
    private clicking;
    /** The names a page used for an app that are not the tray's key for it (said once each in the log; DK.TRAY.EXIT.GONE). */
    private readonly aliased;
    /** app -> the timer of the host's next close pass of its windows (after an Exit) */
    private readonly closing;
    /** app -> when its Exit was clicked (ms): kept while the app has exited, to count the longest wait for a page that is saving */
    private readonly exitedAt;
    /** The exited apps whose page said it is saving before its window closes (`exiting: true` in its report) and has not said it is done. */
    private readonly saving;
    /** app -> the close pass that is waiting for a page that is saving (its timer, in `closing`, is the longest wait) */
    private readonly holdingPass;
    constructor(o: TrayOptions);
    /** Takes the tray setting (at the start and on each reload): the host starts, follows or ends with it. */
    configure(setting: TraySetting | undefined): void;
    /** Shows (or, with undefined, clears) the update note on every icon: the tooltip's ending and the menu's last entry. */
    setUpdate(update: TrayUpdate | undefined): void;
    /** Whether the menu offers "Restart to update" (the host can restart itself). */
    get canRestart(): boolean;
    /** Clicks on a service's entry still being handled (a click may start work the host must not cut off). */
    busy(): number;
    /** Whether the tray has an icon for this app (the switch on, the app named in the setting). */
    enabled(app: string): boolean;
    /**
     * DK.TRAY.EXIT.GONE: the tray's key for the app a page names in its routes (`/tray/<name>`, `/tray/<name>/events`). The
     * key itself, or else the one app whose key or tray name (`name` in the setting) is the same word as the page's name
     * (appWord): Brick Tracker's page says `bricktracker`, the tray's key for it is `lego-tracker` and its name "Brick
     * Tracker", and a page built so has linked (and so offers Exit) without being built again. A name that fits two apps, or
     * none, is no app (undefined). The first page to use a name that is not the key is told in the log.
     */
    resolve(name: string): string | undefined;
    /** The menu's Pause timed jobs: the host skips the app's every() and daily() runs while it is checked. */
    paused(app: string): boolean;
    /** The app has exited on this PC (the tray's Exit, ServiceTray.exit): no icon, no jobs, until a window of it opens. */
    exited(app: string): boolean;
    /** The app's timed jobs are held back: paused from the menu, or the app has exited. */
    held(app: string): boolean;
    /** A service's part of its app's tray (ServiceContext.tray); `release` ends it when the service stops. */
    forService(app: string, service: string, autostart: AutostartControl): ServiceTray;
    /** The service stopped: its entries, status, click and window handlers go. */
    release(app: string, service: string): void;
    /** A balloon from the app's icon: only while the host draws it (Windows, the icon shown). */
    notify(app: string, title: string, text: string): void;
    /** A service's share of its app's count (ServiceContext.setCount). */
    setCount(app: string, service: string, n: number): void;
    addCount(app: string, service: string, n: number): void;
    /** A page's report. Returns an error for a body that is not a report; actions not of the page's origin are dropped. */
    report(app: string, body: unknown, origin?: string): {
        ok: true;
    } | {
        error: string;
    };
    /**
     * GET /tray/<app>/events: the page's stream, open while its window is. Its end clears "Hide this icon until next
     * close"; a stream that starts while the app has exited ends the exit (the app was opened again: a window of it, the pin
     * or the Start menu). The page's origin is kept, to find the app's windows by it when it exits.
     */
    connect(app: string, req: http.IncomingMessage, res: http.ServerResponse, headers: Record<string, string>): void;
    /** Whether a page of the app has its stream open. */
    open(app: string): boolean;
    /** A click on the icon (`open`) or on a menu entry. */
    click(app: string, id: string): Promise<void>;
    /** What `tray status` and the cases read. */
    status(): {
        on: boolean;
        drawing: boolean;
        apps: Record<string, TrayAppStatus>;
    };
    /** The view of an app's icon as it is now (undefined when the tray has none for it: not named, or the app has exited). */
    view(app: string): TrayView | undefined;
    stop(): Promise<void>;
    private shouldRun;
    /** A click on a service's entry (`<service>:<entry id>`); ignored while the app has exited (it has no icon then). */
    private serviceClick;
    /**
     * Exit (DK.TRAY.EXIT): the state is kept, the icon is removed, every open page gets an `exit` event (and, for a page
     * built before it, the old `action` event with the id `quit`) and may close its window (a fast path: Chrome refuses it
     * for a window that has moved), the host stops the app's services and timed jobs, and the tray host closes what is left
     * of the app's windows (the way that works). The pages' streams are not ended: a page
     * that reconnects would look like the app opening again.
     */
    private exitApp;
    /**
     * An exited app runs again: its icon, jobs and services come back as at a normal start. A window of it opening does it
     * (its stream connecting), and so does `tray unexit` (the control route) for an app that cannot or will not open one.
     * Returns whether the app had exited.
     */
    unexit(app: string, why?: string): boolean;
    /** The host's pass `pass` over the app's windows, after the pages had time to close their own (`after` ms when the caller says). */
    private scheduleClose;
    private stopClosing;
    /**
     * DK.TRAY.EXIT.BT-SHEET-ON-EXIT: a page's note (`exiting` in its report, POST /tray/<app>) that it is saving before its
     * window closes (true) or is done (false). Only an app that has exited is held: a note at any other time is not heard.
     * While a page is saving no close pass goes to the host (the window is not closed under the save): the pass that was due
     * waits, at most exitWaitMs after the Exit's click, and follows exitDoneMs after the page says it is done. A page that
     * sends no note keeps the timing as it was. One page's "done" ends the wait for all of the app's pages (the report has
     * no page id), and so does the last stream of the app ending.
     */
    private noteExiting;
    /** A close pass that was held for a page that is saving goes ahead exitDoneMs from now. */
    private releaseHeldClose;
    /** How long a close pass of the app still waits for a page that is saving (ms); 0 for none, or once the longest wait is over. */
    private exitWaitLeft;
    /** Ends everything the Exit's wait for a saving page kept (the app came back, or is no longer in the tray). */
    private forgetExitWait;
    /**
     * Asks the tray host to close the app's windows through UI Automation (WindowPattern.Close on its own top-level Chrome
     * windows, found by the page origins the tray has seen or by the app's name; never a tabbed browser window). At least
     * two passes, as Chrome shows a window's page to UI Automation only after the first query; up to CLOSE_PASSES while a
     * page of the app still has its stream open. A window that stays open is a warning: the exit stands.
     */
    private closePass;
    private tellWindows;
    private appState;
    private startup;
    /** Whether the service starts at sign-in now (the check mark of Start with Windows). */
    private autostartIsOn;
    /** An `action` event to every open page of the app. */
    private send;
    /** A server-sent event to every open page of the app. */
    private sendEvent;
    private change;
    private save;
    private render;
    private renderAll;
    private closeStreams;
    private startHost;
    private line;
    private hostEnded;
    private endHost;
    /**
     * DK.TRAY.ICON-FOLLOWS: while the host is up, each icon file is looked at again every ICON_CHECK_MS. A change (the stamp in
     * the view) sends the app's icon again, and the host draws it afresh; nothing is sent while nothing changed (render's line
     * is the same). The timer never keeps the service's process alive.
     */
    private watchIcons;
    private unwatchIcons;
    private launch;
}

/** What the host knows of a body of code: the key tells whether it changed, the rest is shown to the user. */
interface CodeStamp {
    /** Changes when a watched file's size or time, the version or the commit changes. */
    key: string;
    version?: string;
    /** The checked-out commit (40 hex digits) of the repository the code is in. */
    commit?: string;
    /** The newest modified time of a watched file, ISO. */
    fileTime: string;
}
/** The part of a stamp the health route and the log show. */
interface CodeInfo {
    version?: string;
    commit?: string;
    fileTime?: string;
}
/** The nearest folder up from `from` that holds a `.git` (a folder, or a file in a worktree), or undefined. */
declare function gitRootOf(from: string): string | undefined;
/**
 * The commit a repository has checked out: HEAD read from the files, no git program. A branch's ref may be a file or
 * a line of packed-refs; a worktree's `.git` file points at its own folder, whose `commondir` holds the shared refs.
 */
declare function commitOf(from: string): string | undefined;
/**
 * The kit's code as it is on disk: the built files under dist (the host is dist/service/cli.js, an app's `desktop-kit`
 * imports the rest), the CLI bin, the version in package.json and the checked-out commit. Throws when the built CLI is
 * missing (a build is writing dist just now): the caller takes that as no answer yet.
 */
declare function stampKit(root: string): CodeStamp;
/**
 * An app's service module as it is on disk: the module file and the code files in its folder (the TypeScript a thin
 * `.mjs` loads lives beside it), without tests, type files and node_modules; the version of the package it is in and the
 * checked-out commit of its repository, which also tells of a change in a folder next to the module's. Throws when
 * the module file is not there.
 */
declare function stampModule(file: string): CodeStamp;
declare const codeInfo: (s: CodeStamp) => CodeInfo;
/** "0.2.1 (ebc957e), files of 2026-12-23T11:42:00Z": the one line the log and `status` show for a body of code. */
declare function describeCode(c: CodeInfo): string;

/** `exited`: the app of the service has exited from its tray (DK.TRAY.EXIT); the service starts again when a window of the app opens. */
type ServiceState = 'off' | 'waiting' | 'exited' | 'starting' | 'running' | 'stopping' | 'failed';
interface ServiceHostOptions {
    /** The settings folder in the profile (default serviceHome()). */
    home?: string;
    /** Overrides the settings' port (0: any free port, for tests). */
    port?: number;
    /** Only "127.0.0.1" is accepted; anything else is refused before a socket is opened. */
    host?: string;
    /** Overrides the lease the settings name. */
    lease?: Lease;
    /** Default: the log file in the settings folder (logs/service.log). */
    log?: Logger;
    /** Services defined in this process; the switch still decides whether each runs. */
    definitions?: ServiceDefinition[];
    /** The kit's version, shown by the health route. */
    version?: string;
    /** How a registered module is loaded (tests count the imports). */
    importModule?: (file: string) => Promise<unknown>;
    /** Write control.json (the CLI's stop and reload use it). Default true. */
    control?: boolean;
    /** Called after a stop the CLI asked for, once everything is stopped (`run` exits the process there). */
    onStopped?: () => void;
    stopTimeoutMs?: number;
    /** How often daily jobs check the clock (default 30 s). */
    dailyCheckMs?: number;
    /** The shortest every() interval of a leased service, whose every run is claimed through the lease (default 1 min; tests set less). */
    leasedEveryMinMs?: number;
    now?: () => Date;
    execArgv?: readonly string[];
    nodeOptions?: string;
    /**
     * The tray (CHROME.TRAY): its host, launcher and platform for the cases. Default: the settings' tray, drawn by
     * Windows' PowerShell, a click opening the app through pwa-kit's openApp. false: no tray whatever the settings say.
     */
    tray?: Partial<Omit<TrayOptions, 'home' | 'log'>> | false;
    /**
     * Start at sign-in, as a service's ctx.tray.autostart reads and switches it (CHROME.BT.TRAY-MENU). The CLI's `run`
     * passes the Startup shortcut (autostartOn and autostartOff); the default has none (get is false, set throws), so a
     * case never touches the Startup folder.
     */
    autostart?: AutostartControl;
    /** The kit's folder (package.json, dist): its built code is watched for an update. Absent: the kit's own code is not watched. */
    kitRoot?: string;
    /** The stamp of the kit's code as this process loaded it (taken once when the process started; default: stamped now). */
    loadedKit?: CodeStamp;
    /** How often the code on disk is looked at (default 1 minute; 0: never). */
    updateCheckMs?: number;
    /** A change must be the same this long before it counts (default 30 s: a build writes dist for a while). */
    updateSettleMs?: number;
    /** Restart by itself once an update is there and no job runs (default true; false: only the tray's or the CLI's request restarts). */
    autoRestart?: boolean;
    /** After this long an update waits, an automatic restart also holds the next jobs, so it can come (default 10 minutes). */
    updateDrainMs?: number;
    /** No automatic restart, and no holding of jobs for one, until this moment (ms since the epoch): a successor that did not come up. */
    holdUpdatesUntil?: number;
    /**
     * Called once a restart has stopped everything, to start the successor (`run --quiet` spawns a new process there and
     * exits). Absent: this host cannot restart itself, so the tray offers no restart and the CLI's restart is refused.
     */
    onRestart?: () => void;
    /** How an app module's code is stamped (tests; default stampModule). */
    stampModule?: (file: string) => CodeStamp;
    /**
     * DK.SERVICE.MANIFEST-SYNC: the host registers the modules of every installed app from its desktop-kit.app.json, at
     * start, on a reload and when a manifest changes. false: no sync (the modules registered by hand are all there is).
     */
    manifestSync?: false | ManifestSyncHostOptions;
}
interface ManifestSyncHostOptions {
    /** The kit's folder, for the catalog (default: the `kitRoot` option, else setup.json's kit folder). */
    kitFolder?: string;
    /** Watch each installed app's folder for a change of its manifest (default true). */
    watch?: boolean;
    /** A change must be quiet this long before the manifests are read again (default 500 ms). */
    debounceMs?: number;
    /** The slow look at every manifest, in case a watch misses a change, and for a module built since (default 1 minute; 0: never). */
    pollMs?: number;
    /** This machine's role, when neither setup.json nor the lease setting tells it. */
    role?: SyncRole;
}
/** Where a restart for an update stands: `manual`: it is not offered (the host has no onRestart). */
type RestartState = 'ready' | 'waiting' | 'restarting' | 'manual';
interface HealthLease {
    holds: boolean;
    holder?: LeaseHolder;
    expiresAt?: string;
    /** This machine's part in the lease, when the lease tells (the shared lease does). */
    role?: LeaseRole;
}
interface HealthService {
    name: string;
    app?: string;
    kind?: ServiceKind;
    state: ServiceState;
    since: string;
    /** Why it failed: redacted, without this PC's folders. */
    error?: string;
    /** The note the running service set with ctx.status(): redacted, without this PC's folders. */
    note?: string;
    /** The code of its module as it was when the host loaded it (version, commit, newest file time), none for a service defined in process. */
    loaded?: CodeInfo;
}
/** What the host runs and whether the disk holds newer code. */
interface HealthCode {
    /** The kit's own code as this process loaded it. */
    host: CodeInfo;
    /** There when a changed host or module file is on disk: what changed (`desktop-kit` or a service's name), and where the restart stands. */
    update?: {
        since: string;
        what: string[];
        restart: RestartState;
        jobs: number;
    };
}
/** The health route's answer. Holds no settings, no module paths, no origins and no token. */
interface Health {
    ok: true;
    service: 'desktop-kit-service';
    version: string;
    machine: LeaseHolder;
    startedAt: string;
    code: HealthCode;
    /**
     * The lease of each app with a leased service on here (and of the app the request asked about). `preferred`: this
     * machine is the shared lease's preferred holder.
     */
    lease: {
        mode: string;
        preferred?: boolean;
        apps: Record<string, HealthLease>;
    };
    services: HealthService[];
    /** With ?app=<name>: that app's lease, as the page asks it ("does this machine run my jobs?"). */
    app?: {
        name: string;
        holdsLease: boolean;
        holder?: LeaseHolder;
        expiresAt?: string;
        role?: LeaseRole;
    };
}
interface ServiceHost {
    readonly home: string;
    readonly port: number;
    readonly url: string;
    readonly server: http.Server;
    health(app?: string): Health;
    stateOf(name: string): ServiceState | undefined;
    /** Reads the settings again: services switched on start, those switched off stop, a failed one is tried again. */
    reload(): Promise<void>;
    stop(): Promise<void>;
    /** Looks at the code on disk now (the host does it every `updateCheckMs`); a change counts once it has stayed the same for `updateSettleMs`. */
    checkUpdate(): void;
    /** Settles once the host has stopped. */
    readonly stopped: Promise<void>;
    /** The tray (its status and views; the cases click it). */
    readonly tray: Tray;
}
declare const CONTROL_HEADER = "x-desktop-kit-control";
/** What control.json holds: for the CLI on this PC, never served. */
interface ControlInfo {
    pid: number;
    port: number;
    token: string;
    startedAt: string;
    version: string;
}
/** Starts the service host on 127.0.0.1 and resolves once it listens and the services that are on have started. */
declare function startServiceHost(o?: ServiceHostOptions): Promise<ServiceHost>;
/** The control file a running host wrote (for the CLI), or null. */
declare function readControl(home: string): ControlInfo | null;

export { CLOSE_DELAY_MS as C, DAILY_MAX_ATTEMPTS as D, EXIT_ID as E, MAX_TITLES as G, ICON_CHECK_MS as I, MENU_MAX as J, MENU_TOKEN as K, MAX_ORIGINS as M, MIN_RETRY_MS as N, PROJECT_ID as T, SERVICE_ENTRY_MAX as Y, SETTINGS_FILE as Z, STATUS_MAX as _, registerService as a$, TRAY_SCRIPT as a8, TRAY_STATE_FILE as a9, createManifestSync as aA, defaultSettings as aB, defineService as aC, definitionOf as aD, describeCode as aE, dueDay as aF, endOfDay as aG, exitEntry as aH, exitWaitEntry as aI, failClosed as aJ, fileLogger as aK, gitRootOf as aL, iconStamp as aM, isFirestoreLease as aN, isOn as aO, leaseFromSetting as aP, loadOpenApp as aQ, loadSettings as aR, localDay as aS, memoryLogger as aT, noLease as aU, parseSettings as aV, powershellPath as aW, publicMessage as aX, readControl as aY, readTrayState as aZ, redact as a_, Tray as aa, UPDATE_ID as ap, WINDOW_TITLE_MAX as aq, addOrigin as ar, appWord as as, asciiJson as at, assertDefinition as au, assertOutsideRepository as av, checkEntries as aw, clearExitedInFile as ax, codeInfo as ay, commitOf as az, removeLeaseApp as b0, removeOrigin as b1, removeTrayApp as b2, retryAtOf as b3, retryDelayMs as b4, roleOfLease as b5, saveSettings as b6, serviceHome as b7, setFirestoreLease as b8, setLeaseApp as b9, setLeasePreferred as ba, setServiceOn as bb, setTrayApp as bc, setTrayOn as bd, setTrayPwaKit as be, settingsFile as bf, soloLease as bg, spawnTrayHost as bh, stampKit as bi, stampModule as bj, startServiceHost as bk, trayAppProblem as bl, trayArgs as bm, trayCount as bn, trayEnv as bo, trayLabel as bp, trayMenu as bq, trayStatusText as br, trayTip as bs, trayView as bt, unregisterService as bu, updateEntry as bv, updateSettings as bw, updateTip as bx, APP_ID as f, CLOSE_PASSES as g, CLOSE_RETRY_MS as h, CONTROL_HEADER as i, DAILY_RETRY_BACKOFF_MS as o, DATABASE_ID as p, DEFAULT_MENU as q, DEFAULT_PORT as r, EXIT_WAIT_ID as s };
export type { ServiceDefinition as $, ApiHandler as A, LeaseState as B, FirestoreLeaseSetting as F, Health as H, Lease as L, ManifestSync as O, ManifestSyncHostOptions as P, ManifestSyncOptions as Q, ManifestSyncResult as R, ServiceHostOptions as S, PendingModule as U, RestartState as V, RetryAt as W, RunningService as X, LeaseContext as a, ServiceEntry as a0, ServiceHost as a1, ServiceHttpHandler as a2, ServiceKind as a3, ServiceSettings as a4, ServiceState as a5, ServiceTray as a6, SyncRole as a7, TrayAction as ab, TrayApp as ac, TrayAppState as ad, TrayAppStatus as ae, TrayChild as af, TrayEntry as ag, TrayLauncher as ah, TrayMenuItem as ai, TrayOptions as aj, TrayReport as ak, TraySetting as al, TraySpawn as am, TrayUpdate as an, TrayView as ao, LeaseHolder as b, Logger as c, ServiceContext as d, AutostartControl as e, ClaimOptions as j, CodeInfo as k, CodeStamp as l, ControlInfo as m, CreateLease as n, FileLoggerOptions as t, FirestoreLeaseApp as u, HealthCode as v, HealthLease as w, HealthService as x, LeaseRole as y, LeaseSetting as z };
