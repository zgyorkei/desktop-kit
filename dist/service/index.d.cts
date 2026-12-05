import http from 'node:http';
import { AddressInfo } from 'node:net';
import { ApiHandler } from '../shell/index.cjs';

declare const LOOPBACK = "127.0.0.1";
/** Throws for any host but 127.0.0.1. */
declare function assertLoopbackHost(host: unknown): asserts host is typeof LOOPBACK;
/** Listens on 127.0.0.1 and resolves with the address, or closes the server and throws if it is anything else. */
declare function listenLoopback(server: http.Server, port: number, host?: unknown): Promise<AddressInfo>;
/** Throws when this Node process was started with an inspector flag (on its command line or in NODE_OPTIONS). */
declare function assertNoInspector(execArgv?: readonly string[], nodeOptions?: string): void;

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
    services: Record<string, ServiceEntry>;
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
/** Turns a registered service on or off on this machine. */
declare function setServiceOn(home: string, name: string, on: boolean): ServiceSettings;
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
     * when it cannot tell (the store unreachable): the run is not made, and is tried again later.
     */
    claimRun(app: string, job: string, slot: string): Promise<boolean>;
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
    /** A balloon from the app's icon (Windows' own notification area). */
    notify(title: string, text: string): void;
    /** A short state in the icon's tooltip ("checking wishlist prices"); undefined clears it. */
    setStatus(text: string | undefined): void;
    /** Whether a window of the app has its stream open (pwa-kit's connectService). */
    windowOpen(): boolean;
    /** Called when the first window of the app opens (true) and when the last one closes (false). */
    onWindow(cb: (open: boolean) => void): void;
    /**
     * Quit the app's part of the service on this PC: its timed jobs are held (paused is a separate check box), its service
     * entries hide and the tooltip says so, until the tray's Open, or a window of the app opening, ends it. Kept across restarts.
     */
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
    /** The app's tray menu, its notifications, its window and quit (see ServiceTray). */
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
     * leased service each day's run is claimed through the lease first, so a hand-over between machines runs it once; a
     * run that fails may be made once more by the next machine. The job's name defaults to "daily-HHMM".
     */
    daily(at: string, job: (signal: AbortSignal) => unknown, options?: {
        name?: string;
    }): void;
    /**
     * Sets this service's share of its app's count on the tray icon (a whole number, 0 clears it), e.g. the new films a
     * timed job found while no window is open. The app's count is the page's own count plus every service's share; a
     * page that reports its count takes the shares as seen (they go back to 0). Nothing happens when the tray is off.
     */
    setCount(n: number): void;
    /** Adds to this service's share of its app's tray count (see setCount). */
    addCount(n: number): void;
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
/** The local day ("YYYY-MM-DD") of a moment. */
declare function localDay(at: Date): string;
/** The day whose run of a daily job at `at` is due at `now`, or null (before the time, or the day's run done). */
declare function dueDay(now: Date, at: string, lastDay: string | undefined): string | null;

declare const TRAY_STATE_FILE = "tray.json";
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
    /** The app is quit on this PC (ServiceTray.quit): its timed jobs are held until the tray's Open or a window of the app ends it. */
    quit: boolean;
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
    color?: string;
    /** The letter on the tile drawn when there is no icon file. */
    letter: string;
    menu: TrayMenuItem[];
}
/** The app's count: the page's own plus every service's share. */
declare const trayCount: (s: TrayAppState) => number;
declare const trayLabel: (count: number) => string;
/**
 * "BrickBudget: 3 new, 2 changes waiting (timed jobs paused) - checking wishlist prices", "SmakMal: 0 new (none)",
 * "BrickBudget: 0 new (none) (quit)"; 63 characters at most. `status` is a service's short state (ServiceTray.setStatus).
 */
declare function trayTip(name: string, s: TrayAppState, status?: string): string;
declare const SERVICE_ENTRY_MAX = 12;
/**
 * The menu: Open, the page's quick actions, the services' entries (ids svc:<service>:<id>; none while the app is quit),
 * Changes waiting, Pause timed jobs, Hide. `entries` are the services' own, by service name.
 */
declare function trayMenu(name: string, s: TrayAppState, entries?: Record<string, readonly TrayEntry[]>): TrayMenuItem[];
declare function trayView(app: string, conf: TrayApp, s: TrayAppState, hidden: boolean, entries?: Record<string, readonly TrayEntry[]>, status?: string): TrayView;
/** JSON with every character past ASCII escaped: the host's reader and Windows PowerShell's console agree on ASCII only. */
declare function asciiJson(v: unknown): string;
/** The counts the tray keeps (tray.json in the service's folder); an unreadable file reads as none. */
declare function readTrayState(home: string): Record<string, TrayAppState>;
/**
 * The host's fixed script, one line (stdin's -Command - runs it as it reads it), single quotes only. It answers `ready`
 * once its own reader holds stdin, so the next line (the start: the service's pid) is not taken as a command; a Forms
 * timer polls the next line, so the message loop never blocks. The face (the app's icon or a letter tile, with the red
 * number) is a 32 px bitmap made into an icon by GetHicon, kept per app and label (a few at most), so no handle is made
 * twice. A taskbar window that changes (Explorer started again) has every shown icon added again.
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
}
interface TrayAppStatus {
    count: number;
    pending: number;
    paused: boolean;
    quit: boolean;
    hidden: boolean;
    open: boolean;
}
/** A page's report as it came in (POST /tray/<app>), checked by report(). */
interface TrayReport {
    count?: number;
    pending?: number;
    actions?: TrayAction[];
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
    private readonly streams;
    private child?;
    private up;
    private readonly sent;
    private restarts;
    private startedAt;
    private restartTimer?;
    private gaveUp;
    private stopped;
    private warnedPlatform;
    private warnedLauncher;
    private launcher?;
    private readonly platform;
    constructor(o: TrayOptions);
    /** Takes the tray setting (at the start and on each reload): the host starts, follows or ends with it. */
    configure(setting: TraySetting | undefined): void;
    /** Whether the tray has an icon for this app (the switch on, the app named in the setting). */
    enabled(app: string): boolean;
    /** The menu's Pause timed jobs: the host skips the app's every() and daily() runs while it is checked. */
    paused(app: string): boolean;
    /** The app is quit on this PC (ServiceTray.quit). */
    quit(app: string): boolean;
    /** The app's timed jobs are held back: paused from the menu, or the app is quit. */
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
    /** GET /tray/<app>/events: the page's stream, open while its window is. Its end clears "Hide this icon until next close". */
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
    /** The view of an app's icon as it is now (undefined when the tray has none for it). */
    view(app: string): TrayView | undefined;
    stop(): Promise<void>;
    private shouldRun;
    /** A click on a service's entry (`<service>:<entry id>`); ignored while the app is quit (the entries are hidden then). */
    private serviceClick;
    private quitApp;
    private unquit;
    private tellWindows;
    private appState;
    private change;
    private save;
    private render;
    private renderAll;
    private closeStreams;
    private startHost;
    private line;
    private exited;
    private endHost;
    private launch;
}

type ServiceState = 'off' | 'waiting' | 'starting' | 'running' | 'stopping' | 'failed';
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
}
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
}
/** The health route's answer. Holds no settings, no module paths, no origins and no token. */
interface Health {
    ok: true;
    service: 'desktop-kit-service';
    version: string;
    machine: LeaseHolder;
    startedAt: string;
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

declare const LEASE_TTL_MS = 180000;
declare const LEASE_RENEW_MS = 60000;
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
    /** How long a hold lasts unless renewed (default 3 min). */
    ttlMs?: number;
    /** How often the holder renews and the others look (default 1 min). */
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

export { APP_ID, CONTROL_HEADER, CORS_HEADERS, CORS_METHODS, DATABASE_ID, DATASTORE_SCOPE, DEFAULT_PORT, FIRESTORE_URL, HAND_BACK_TIMEOUT_MS, LEASE_MARGIN_MS, LEASE_RENEW_MS, LEASE_RETRY_MS, LEASE_TTL_MS, LOOPBACK, MAX_RUN_ATTEMPTS, PROJECT_ID, SERVICE_ENTRY_MAX, SETTINGS_FILE, SHORTCUT_FILE, SHORTCUT_PS, TOKEN_URL, TRAY_SCRIPT, TRAY_STATE_FILE, Tray, addOrigin, asciiJson, assertDefinition, assertKeyFileOutsideRepository, assertLoopbackHost, assertNoInspector, assertOutsideRepository, autostartShortcut, checkEntries, checkRequest, corsHeaders, createFirestoreLease, decodeFields, decodeValue, defaultSettings, defineService, definitionOf, dueDay, encodeFields, encodeValue, failClosed, fileLogger, firestoreLease, firestoreStore, hostAllowed, hostAutostart, isFirestoreLease, isLoopbackOrigin, isOn, leaseFromSetting, leasePath, listenLoopback, loadOpenApp, loadSettings, localDay, memoryLogger, noLease, normalizeOrigin, originAllowed, parseServiceAccountKey, parseSettings, powershellPath, preflightHeaders, publicMessage, readControl, readServiceAccountKey, readTrayState, redact, registerService, removeLeaseApp, removeOrigin, removeTrayApp, runPath, saveSettings, serviceAccountToken, serviceHome, setFirestoreLease, setLeaseApp, setLeasePreferred, setServiceOn, setTrayApp, setTrayOn, setTrayPwaKit, settingsFile, signedAssertion, soloLease, spawnTrayHost, startServiceHost, startupFolder, trayAppProblem, trayArgs, trayCount, trayEnv, trayLabel, trayMenu, trayTip, trayView, unregisterService, updateSettings };
export type { AutostartControl, ControlInfo, CreateLease, DocData, FieldValue, FileLoggerOptions, FirestoreLease, FirestoreLeaseApp, FirestoreLeaseContext, FirestoreLeaseOptions, FirestoreLeaseSetting, FirestoreStoreOptions, Health, HealthLease, HealthService, Lease, LeaseContext, LeaseHolder, LeaseRole, LeaseSetting, LeaseState, LeaseStore, Logger, RequestCheck, RunningService, ServiceAccountKey, ServiceContext, ServiceDefinition, ServiceEntry, ServiceHost, ServiceHostOptions, ServiceHttpHandler, ServiceKind, ServiceSettings, ServiceState, ServiceTray, Shortcut, StoredDoc, TokenOptions, TrayAction, TrayApp, TrayAppState, TrayAppStatus, TrayChild, TrayEntry, TrayLauncher, TrayMenuItem, TrayOptions, TrayReport, TraySetting, TraySpawn, TrayView };
