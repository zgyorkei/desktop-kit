/**
 * What the kit uses of electron-updater's AppUpdater (the app's own `autoUpdater`, passed in as Electron is). The app
 * depends on electron-updater; the kit does not load it.
 */
interface UpdaterLike {
    autoDownload: boolean;
    autoInstallOnAppQuit: boolean;
    allowDowngrade: boolean;
    allowPrerelease: boolean;
    disableWebInstaller: boolean;
    requestHeaders: Record<string, string | number | readonly string[] | undefined> | null;
    /** Where electron-updater writes its own messages (the console by default); the kit points it at the app's log. */
    logger: UpdaterLogger | null;
    setFeedURL(options: GenericFeed): void;
    checkForUpdates(): Promise<{
        updateInfo: {
            version: string;
            releaseDate?: string;
            releaseNotes?: unknown;
        };
    } | null>;
    downloadUpdate(): Promise<string[]>;
    on(event: 'download-progress', listener: (progress: {
        percent: number;
    }) => void): unknown;
}
/** electron-updater's logger: each call a string or an Error. */
interface UpdaterLogger {
    info(message?: unknown): void;
    warn(message?: unknown): void;
    error(message?: unknown): void;
}
/** electron-updater's generic feed, as the kit configures it (also written into app-update.yml by packaging). */
interface GenericFeed {
    provider: 'generic';
    url: string;
    channel?: string;
    /** One range per request: private storage behind a short-lived link need not answer multi-range requests. */
    useMultipleRangeRequest?: boolean;
}
type UpdateState = {
    kind: 'idle';
} | {
    kind: 'checking';
}
/** Nobody signed in: the feed answers only the signed-in owner, so there is nothing to ask. */
 | {
    kind: 'signed-out';
} | {
    kind: 'up-to-date';
    version: string;
}
/** The user is being asked. */
 | {
    kind: 'available';
    version: string;
}
/** The user said not now: not asked again for this version until the app starts again. */
 | {
    kind: 'declined';
    version: string;
} | {
    kind: 'downloading';
    version: string;
    percent: number;
}
/** Downloaded: it installs when the app quits, never sooner. */
 | {
    kind: 'ready';
    version: string;
}
/** macOS: an unsigned app cannot update itself there; the user is sent to the download page. */
 | {
    kind: 'newer-available';
    version: string;
    downloadPage: string | null;
} | {
    kind: 'error';
    message: string;
};
interface UpdateOffer {
    version: string;
    releaseDate: string | null;
    releaseNotes: string | null;
    /** macOS: yes opens the download page instead of downloading. */
    manual: boolean;
}
interface UpdateLog {
    info(line: string): void;
    warn(line: string): void;
    error(line: string): void;
}
interface UpdaterOptions {
    /** The app's `autoUpdater` from electron-updater (Windows); unused on macOS. */
    updater: UpdaterLike;
    /** The feed's folder, e.g. https://<site>/api/updates (latest.yml, the installer and its blockmap under it). */
    feedUrl: string;
    /** The app's channel: <channel>.yml on Windows, <channel>-mac.yml on macOS. Default 'latest'. */
    channel?: string;
    /** app.getVersion() */
    currentVersion: string;
    /** The signed-in owner's Firebase ID token, fresh (getIdToken()); null when nobody is signed in. */
    token: () => Promise<string | null>;
    /** The app's own question: download (or, on macOS, open the download page) now? */
    ask: (offer: UpdateOffer) => Promise<boolean>;
    /** macOS: where the newer version is downloaded, and how to open it (shell.openExternal). */
    downloadPage?: string;
    openExternal?: (url: string) => void | Promise<void>;
    platform?: NodeJS.Platform;
    /** The first check this long after start (default 15 s), then one every `everyMs` (default a day). */
    firstCheckMs?: number;
    everyMs?: number;
    /** The app's log: the kit's own lines and electron-updater's messages (without one, electron-updater keeps its console). */
    log?: UpdateLog;
    onState?: (state: UpdateState) => void;
    /** Tests: the macOS feed read (default fetch). */
    fetchText?: (url: string, headers: Record<string, string>) => Promise<{
        status: number;
        text: string;
    }>;
}
interface AppUpdates {
    /** Schedules the first check and the daily ones. */
    start(): void;
    /** Checks now (a menu's "Check for updates"); one at a time. */
    check(): Promise<UpdateState>;
    readonly state: UpdateState;
    stop(): void;
}
/**
 * The app's updates: electron-updater on the generic feed, never downloading without the user's yes and installing
 * only when the app quits (autoInstallOnAppQuit), never restarting it. Every request carries the signed-in owner's
 * token; the feed (desktop-kit/update/server) answers only them. Unsigned (the user's decision): nothing verifies the
 * update but the feed's HTTPS and that owner check.
 */
declare function createUpdater(o: UpdaterOptions): AppUpdates;

/** -1, 0 or 1 as `a` is older than, the same as or newer than `b`; a pre-release is older than its release. */
declare function compareVersions(a: string, b: string): -1 | 0 | 1;
/** The `version:` of an electron-builder feed file (latest.yml, latest-mac.yml); null when it has none. */
declare function feedVersion(yml: string): string | null;

export { compareVersions, createUpdater, feedVersion };
export type { AppUpdates, GenericFeed, UpdateLog, UpdateOffer, UpdateState, UpdaterLike, UpdaterLogger, UpdaterOptions };
