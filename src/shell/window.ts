import type { App, BrowserWindow, IpcMain, IpcMainEvent, IpcMainInvokeEvent, Shell } from 'electron';
import { assertFromApp, isWebUrl, sameOrigin } from './origin';

// The main window around the web app, and the rules every channel and navigation keep. Electron is the app's: it is
// passed in (import * as electron from 'electron'), never imported here, so this module also loads in plain Node.

type ElectronMain = typeof import('electron');

/** The argument a start with Windows passes, so the app starts hidden (in its tray). */
export const HIDDEN_ARG = '--hidden';
export const startedHidden = (argv: readonly string[] = process.argv): boolean => argv.includes(HIDDEN_ARG);

/** The part of webContents the guard uses. */
export interface GuardedContents {
  setWindowOpenHandler(handler: (details: { url: string }) => { action: 'deny' }): void;
  on(event: 'will-navigate', listener: (event: { preventDefault(): void }, url: string) => void): unknown;
}

/** Links and navigation off the app's origin open in the user's browser (http and https only); nothing opens a window. */
export function guardNavigation(contents: GuardedContents, origin: string, shell: Pick<Shell, 'openExternal'>): void {
  contents.setWindowOpenHandler(({ url }) => {
    if (isWebUrl(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (e, url) => {
    if (sameOrigin(url, origin)) return;
    e.preventDefault();
    if (isWebUrl(url)) void shell.openExternal(url);
  });
}

export interface MainWindowOptions {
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
export function createMainWindow(electron: Pick<ElectronMain, 'BrowserWindow' | 'shell'>, o: MainWindowOptions): BrowserWindow {
  const win = new electron.BrowserWindow({
    width: o.width ?? 1400,
    height: o.height ?? 900,
    ...(o.minWidth ? { minWidth: o.minWidth } : {}),
    ...(o.minHeight ? { minHeight: o.minHeight } : {}),
    ...(o.title ? { title: o.title } : {}),
    ...(o.icon ? { icon: o.icon } : {}),
    ...(o.backgroundColor ? { backgroundColor: o.backgroundColor } : {}),
    show: o.show ?? true,
    autoHideMenuBar: true,
    webPreferences: {
      preload: o.preload,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: o.backgroundThrottling ?? true,
    },
  });
  guardNavigation(win.webContents, o.origin, electron.shell);
  if (o.hideOnClose) {
    const hide = o.hideOnClose;
    win.on('close', (e) => {
      if (!hide()) return;
      e.preventDefault();
      win.hide();
    });
  }
  void win.loadURL(new URL(o.page ?? '/', o.origin).toString());
  return win;
}

/** Brings a window to the front, from the tray, a second start or a notification. */
export function showWindow(win: BrowserWindow | null | undefined): void {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/** One instance at a time (the fixed port can be held once): a second start focuses the first. False: quit now. */
export function singleInstance(app: Pick<App, 'requestSingleInstanceLock' | 'on' | 'quit'>, onSecondStart: () => void): boolean {
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return false;
  }
  app.on('second-instance', onSecondStart);
  return true;
}

/** The part of ipcMain the app's channels use. */
export type AppIpcMain = Pick<IpcMain, 'handle' | 'on' | 'removeHandler' | 'removeAllListeners'>;

/** The app's channels, each answering only the app's own page: a call from any other frame is refused. */
export function appIpc(ipcMain: AppIpcMain, origin: string) {
  return {
    /** ipcRenderer.invoke: a foreign sender gets an error. */
    handle(channel: string, fn: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown): void {
      ipcMain.handle(channel, (event, ...args: unknown[]) => {
        assertFromApp(event, origin);
        return fn(event, ...args);
      });
    },
    /** ipcRenderer.send: a foreign sender is ignored. */
    on(channel: string, fn: (event: IpcMainEvent, ...args: unknown[]) => void): void {
      ipcMain.on(channel, (event, ...args: unknown[]) => {
        if (sameOrigin(event.senderFrame?.url, origin)) fn(event, ...args);
      });
    },
    /** ipcRenderer.sendSync: the value for the app's page, null for any other. */
    sync(channel: string, value: () => unknown): void {
      ipcMain.on(channel, (event) => {
        event.returnValue = sameOrigin(event.senderFrame?.url, origin) ? value() : null;
      });
    },
    /** Removes a channel (both kinds). */
    remove(channel: string): void {
      ipcMain.removeHandler(channel);
      ipcMain.removeAllListeners(channel);
    },
  };
}
