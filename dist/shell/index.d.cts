export { A as ApiHandler, L as LocalServerOptions, l as localHandler, s as startLocalServer, a as staticFile } from '../server-UD7HRJ2y.cjs';
import { SpawnOptions, ChildProcess } from 'node:child_process';
import * as electron from 'electron';
import { IpcMain, IpcMainInvokeEvent, IpcMainEvent, BrowserWindow, Shell, App, MenuItemConstructorOptions, Tray } from 'electron';
import 'node:http';

/** The origin the web app is served from: http://localhost:<port> (the origin keys its Firebase session and storage). */
declare const appOrigin: (port: number) => string;
/** Whether a URL is on that origin. */
declare function sameOrigin(url: string | undefined | null, origin: string): boolean;
/** Whether a URL is an http(s) address the user's browser may open. */
declare const isWebUrl: (url: string) => boolean;
/** An IPC event, as far as the check needs it (Electron's IpcMainInvokeEvent and IpcMainEvent). */
interface SenderEvent {
    senderFrame?: {
        url: string;
    } | null;
}
/** Throws unless the event comes from the app's own page. */
declare function assertFromApp(event: SenderEvent, origin: string): void;

interface SecretPlace {
    /** app.isPackaged */
    packaged: boolean;
    /** app.getPath('userData'), after any dev profile is set. */
    userData: string;
    /** The dev folder holding the gitignored secret files. */
    devDir: string;
    /** A dev run with its own profile (devProfile): it reads that profile's files, as the packaged app would. */
    devProfile?: boolean;
}
/** The path of a secret file by its name. */
declare function secretPath(name: string, p: SecretPlace): string;
/**
 * A dev run's own profile, so it can run beside the installed app without touching its data: <PREFIX>_USER_DATA, the
 * folder used instead of the app's data folder, and <PREFIX>_PORT, the port instead of the default (1025 to 65535).
 * Both ignored when packaged.
 */
declare function devProfile(o: {
    packaged: boolean;
    env: NodeJS.ProcessEnv;
    prefix: string;
    port: number;
}): {
    userData?: string;
    port: number;
};

/** The environment for Electron: the caller's, without ELECTRON_RUN_AS_NODE. A copy; the input is unchanged. */
declare function electronEnv(env?: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
interface RunOptions {
    /** The app's folder: its package.json names the main script, and its node_modules holds Electron. */
    appDir: string;
    /** Extra arguments for the app (process.argv.slice(2) from run.mjs). */
    args?: string[];
    env?: NodeJS.ProcessEnv;
    /** Test only. */
    spawn?: (command: string, args: string[], options: SpawnOptions) => ChildProcess;
    /** The Electron binary; by default the one the app's own electron package names. */
    electron?: string;
}
/** Starts Electron on the app, its output inherited; resolves with its exit code. */
declare function runElectron(o: RunOptions): Promise<number>;

type ElectronMain$2 = typeof electron;
/** The argument a start with Windows passes, so the app starts hidden (in its tray). */
declare const HIDDEN_ARG = "--hidden";
declare const startedHidden: (argv?: readonly string[]) => boolean;
/** The part of webContents the guard uses. */
interface GuardedContents {
    setWindowOpenHandler(handler: (details: {
        url: string;
    }) => {
        action: 'deny';
    }): void;
    on(event: 'will-navigate', listener: (event: {
        preventDefault(): void;
    }, url: string) => void): unknown;
}
/** Links and navigation off the app's origin open in the user's browser (http and https only); nothing opens a window. */
declare function guardNavigation(contents: GuardedContents, origin: string, shell: Pick<Shell, 'openExternal'>): void;
interface MainWindowOptions {
    /** The app's origin (appOrigin(port)): the page loaded, and the only one allowed to navigate in the window. */
    origin: string;
    /** The app's preload script (its bridge to the main process). */
    preload: string;
    /** The page's path on the origin; '/' by default. */
    page?: string;
    title?: string;
    icon?: string;
    width?: number;
    height?: number;
    minWidth?: number;
    minHeight?: number;
    backgroundColor?: string;
    /** false: created hidden (a start with Windows into the tray). */
    show?: boolean;
    /** Keep the page's timers running while it is hidden (a tray app's scheduled work); throttled by default. */
    backgroundThrottling?: boolean;
    /** A tray app: asked on close; true hides the window instead of closing it (it says false once the user quits). */
    hideOnClose?: () => boolean;
}
/** The main window: sandboxed, context-isolated, no Node in the page, its navigation guarded. */
declare function createMainWindow(electron: Pick<ElectronMain$2, 'BrowserWindow' | 'shell'>, o: MainWindowOptions): BrowserWindow;
/** Brings a window to the front, from the tray, a second start or a notification. */
declare function showWindow(win: BrowserWindow | null | undefined): void;
/** One instance at a time (the fixed port can be held once): a second start focuses the first. False: quit now. */
declare function singleInstance(app: Pick<App, 'requestSingleInstanceLock' | 'on' | 'quit'>, onSecondStart: () => void): boolean;
/** The part of ipcMain the app's channels use. */
type AppIpcMain = Pick<IpcMain, 'handle' | 'on' | 'removeHandler' | 'removeAllListeners'>;
/** The app's channels, each answering only the app's own page: a call from any other frame is refused. */
declare function appIpc(ipcMain: AppIpcMain, origin: string): {
    /** ipcRenderer.invoke: a foreign sender gets an error. */
    handle(channel: string, fn: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown): void;
    /** ipcRenderer.send: a foreign sender is ignored. */
    on(channel: string, fn: (event: IpcMainEvent, ...args: unknown[]) => void): void;
    /** ipcRenderer.sendSync: the value for the app's page, null for any other. */
    sync(channel: string, value: () => unknown): void;
    /** Removes a channel (both kinds). */
    remove(channel: string): void;
};

type ElectronMain$1 = typeof electron;
/** Whether the app starts with Windows (its login item, started hidden). Packaged apps only; false in a dev run. */
declare function startsWithWindows(app: Pick<App, 'isPackaged' | 'getLoginItemSettings'>): boolean;
/** Sets the login item (packaged apps only): a start with Windows passes HIDDEN_ARG. */
declare function setStartWithWindows(app: Pick<App, 'isPackaged' | 'setLoginItemSettings'>, on: boolean): void;
interface TrayOptions {
    icon: string;
    /** The tooltip; setTrayStatus adds a line to it. */
    tooltip: string;
    /** "Open <app>" and a click on the icon. */
    onOpen: () => void;
    /** "Quit": the app really quits (the window stops hiding on close). */
    onQuit: () => void;
    openLabel?: string;
    quitLabel?: string;
    /** Items between Open and Quit, such as "Settings...". */
    items?: MenuItemConstructorOptions[];
    /** The "Start with Windows" checkbox (packaged apps only). */
    startWithWindows?: boolean;
    startWithWindowsLabel?: string;
}
/** The tray icon and its menu. */
declare function createTray(electron: Pick<ElectronMain$1, 'Tray' | 'Menu' | 'nativeImage' | 'app'>, o: TrayOptions): Tray;
/** The tooltip with a status line ("<tooltip>: 3 changes waiting"), one line, at most 100 characters. */
declare function trayTooltip(tooltip: string, status: unknown): string;

type ElectronMain = typeof electron;
interface SetupContext<T> {
    window: BrowserWindow;
    /** Saved: closes the window and resolves the scaffold with this value. */
    done(value: T): void;
}
interface SetupWindowOptions<T> {
    title: string;
    /** The page (loaded with loadFile). */
    html: string;
    /** The page's preload: it exposes these channels to the page with contextBridge and ipcRenderer.invoke. */
    preload: string;
    icon?: string;
    width?: number;
    height?: number;
    /**
     * The channels the page may call (ipcRenderer.invoke), by their full names ("setup:load", "setup:save"); each
     * handler gets the page's arguments unchecked, so it checks them itself.
     */
    channels: Record<string, (args: unknown[], ctx: SetupContext<T>) => unknown>;
    /** The window while it is open, null once it closes (for a tray's "Settings..." to bring it to the front). */
    onWindow?: (w: BrowserWindow | null) => void;
}
declare function openSetupWindow<T>(electron: Pick<ElectronMain, 'BrowserWindow' | 'ipcMain'>, o: SetupWindowOptions<T>): Promise<T | null>;
/** Writes a settings file in the app's data folder, whole or not at all (a temporary file, then a rename). */
declare function saveSettingsFile(file: string, value: unknown): void;

export { HIDDEN_ARG, appIpc, appOrigin, assertFromApp, createMainWindow, createTray, devProfile, electronEnv, guardNavigation, isWebUrl, openSetupWindow, runElectron, sameOrigin, saveSettingsFile, secretPath, setStartWithWindows, showWindow, singleInstance, startedHidden, startsWithWindows, trayTooltip };
export type { AppIpcMain, GuardedContents, MainWindowOptions, RunOptions, SecretPlace, SenderEvent, SetupContext, SetupWindowOptions, TrayOptions };
