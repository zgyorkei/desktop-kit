import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';
import { writeFileAtomicSync } from '../google-signin/atomic';

// The settings window scaffold: a small window whose page only collects text; the main process checks everything
// it sends and saves the files in the app's data folder. The page and its preload are the app's (its fields are its
// own); the scaffold opens the window, lets only that window call its channels, keeps it from navigating, and
// resolves with what was saved, or null when it was closed without saving.

type ElectronMain = typeof import('electron');

export interface SetupContext<T> {
  window: BrowserWindow;
  /** Saved: closes the window and resolves the scaffold with this value. */
  done(value: T): void;
}

export interface SetupWindowOptions<T> {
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

export function openSetupWindow<T>(electron: Pick<ElectronMain, 'BrowserWindow' | 'ipcMain'>, o: SetupWindowOptions<T>): Promise<T | null> {
  const win = new electron.BrowserWindow({
    width: o.width ?? 680,
    height: o.height ?? 900,
    title: o.title,
    ...(o.icon ? { icon: o.icon } : {}),
    autoHideMenuBar: true,
    webPreferences: { preload: o.preload, contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  o.onWindow?.(win);
  // nothing in the page is meant to navigate or open a window
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  return new Promise((resolve) => {
    let saved: T | null = null;
    const ctx: SetupContext<T> = { window: win, done: (value) => { saved = value; win.close(); } };
    const channels = Object.keys(o.channels);
    for (const channel of channels) {
      const handler = o.channels[channel]!;
      electron.ipcMain.handle(channel, (e: IpcMainInvokeEvent, ...args: unknown[]) => {
        if (e.sender !== win.webContents) throw new Error('Unexpected sender');
        return handler(args, ctx);
      });
    }
    win.on('closed', () => {
      for (const channel of channels) electron.ipcMain.removeHandler(channel);
      o.onWindow?.(null);
      resolve(saved);
    });
    void win.loadFile(o.html);
  });
}

/** Writes a settings file in the app's data folder, whole or not at all (a temporary file, then a rename). */
export function saveSettingsFile(file: string, value: unknown): void {
  writeFileAtomicSync(file, `${JSON.stringify(value, null, 2)}\n`);
}
