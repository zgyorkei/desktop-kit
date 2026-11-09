import type { App, MenuItemConstructorOptions, Tray } from 'electron';
import { HIDDEN_ARG } from './window';

// Opt-in: a tray icon, and starting with Windows into it (hidden). An app that wants a plain window (closing it
// quits) uses neither.

type ElectronMain = typeof import('electron');

/** Whether the app starts with Windows (its login item, started hidden). Packaged apps only; false in a dev run. */
export function startsWithWindows(app: Pick<App, 'isPackaged' | 'getLoginItemSettings'>): boolean {
  return app.isPackaged && app.getLoginItemSettings({ path: process.execPath, args: [HIDDEN_ARG] }).openAtLogin;
}

/** Sets the login item (packaged apps only): a start with Windows passes HIDDEN_ARG. */
export function setStartWithWindows(app: Pick<App, 'isPackaged' | 'setLoginItemSettings'>, on: boolean): void {
  if (!app.isPackaged) return;
  app.setLoginItemSettings({ openAtLogin: on, path: process.execPath, args: [HIDDEN_ARG] });
}

export interface TrayOptions {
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
export function createTray(electron: Pick<ElectronMain, 'Tray' | 'Menu' | 'nativeImage' | 'app'>, o: TrayOptions): Tray {
  const tray = new electron.Tray(electron.nativeImage.createFromPath(o.icon));
  tray.setToolTip(o.tooltip);
  const { app } = electron;
  tray.setContextMenu(electron.Menu.buildFromTemplate([
    { label: o.openLabel ?? 'Open', click: o.onOpen },
    ...(o.items ?? []),
    ...(o.startWithWindows && app.isPackaged
      ? [{
        label: o.startWithWindowsLabel ?? 'Start with Windows',
        type: 'checkbox' as const,
        checked: startsWithWindows(app),
        click: (item: Electron.MenuItem) => setStartWithWindows(app, item.checked),
      }]
      : []),
    { type: 'separator' },
    { label: o.quitLabel ?? 'Quit', click: o.onQuit },
  ]));
  tray.on('click', o.onOpen);
  return tray;
}

/** The tooltip with a status line ("<tooltip>: 3 changes waiting"), one line, at most 100 characters. */
export function trayTooltip(tooltip: string, status: unknown): string {
  const line = typeof status === 'string' ? status.replace(/[\r\n]+/g, ' ').trim().slice(0, 100) : '';
  return line ? `${tooltip}: ${line}` : tooltip;
}
