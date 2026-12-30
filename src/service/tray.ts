import { spawn } from 'node:child_process';
import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import { writeFileAtomicSync } from '../store/files';
import { hostAutostart, serviceBin } from './autostart';
import type { AutostartControl, ServiceTray, TrayEntry } from './define';
import type { Logger } from './log';
import type { TrayApp, TraySetting } from './profile';

// CHROME.TRAY, the user's pick A (one icon per app) with "always while the service runs": one tray icon per Chrome app
// the tray setting names, its count as a red number (1 to 99, then 99+), a left click opens the installed app through
// pwa-kit's openApp (--app-id, which focuses the window when it is open), and a right-click menu: Open, the page's quick
// actions, the app's services' own entries (CHROME.BT.TRAY-MENU: ServiceTray), the changes waiting for the desktop, Pause
// timed jobs, Hide this icon until next close, and Exit.
//
// CHROME.LT.TRAY-MENU: an app may report its own tooltip line (`status`, in place of "N new") and its own menu (`menu`,
// the entries above in its order, plus Start with Windows, the service's start at sign-in shared by every app). An app
// that reports neither keeps the menu and tooltip above.
//
// DK.TRAY.EXIT: every app's menu ends with a separator and Exit (the default menu and an app's own, whatever it names;
// its old `quit` token is accepted and is this Exit, wherever it stands). Exit really closes the app: every open page
// gets an `exit` event (and, for a page built before it, the old `action` event with the id `quit`) and may close its
// window, but Chrome lets a script close its window only while it has one history entry or when the page opened it, so
// a window that has moved refuses; the tray host's close is the way: it closes the app's windows through UI Automation
// (WindowPattern.Close on the app's own top-level windows of chrome.exe, never an Electron app's), which also closes a
// page that does not answer. A window is the app's when its name
// (a Chrome app window's name is its page's title) is the tray's name for the app or a title a page reported (`title` in
// its report), as it stands or before a separator (" - ", " | "); a window whose page origin is one the tray has seen is
// too, where Chrome shows the page to UI Automation (it does not to a client that is not a screen reader: measured on
// this PC with a throwaway profile, the page's document was empty). A tabbed Chrome or Edge window ("<title> - Google
// Chrome") is never closed. The app's icon is removed, not kept; its timed jobs and services stop (the host's reconcile
// does not start them) until the app opens again: a page's event stream connecting (the pin, the Start menu, a window of
// it) brings the icon, the jobs and the services back as at a normal start. The state is kept in tray.json, so a restart
// of the service keeps the app exited. The service and the tray host run on when no app has an icon left. Chrome itself
// ends with its last window unless "Continue running background apps" or an app's background permission keeps it (the
// host does not ask Chrome to quit and changes none of its settings).
//
// DK.TRAY.EXIT.UNLINKED: an app comes back from Exit only by a page's stream connecting, so Exit is offered (the menu entry,
// ctx.tray.exit) only for an app whose page has opened its stream at least once (`linked` in tray.json, kept for good). An
// app named in the tray setting whose page never connects (no pwa-kit connectService) has no Exit and so can never be
// stranded; one that is exited and has never linked (a state from before this rule) comes back at the next start of the
// service, and `tray unexit <app>` brings any exited app back at once.
//
// The icons are drawn by Windows' own signed PowerShell 5.1 (System32), hidden, with a fixed script fed on its stdin
// (-Command -): no script file, no -EncodedCommand, no compiled code (Add-Type loads only the installed Windows Forms,
// Drawing and UI Automation assemblies), the way SKB draws its tray on this machine. After the script, Node and the
// host speak JSON lines: Node sends `set` (one app's icon, tooltip, label and menu), `notify` (a balloon from an app's
// icon), `close` (an app's windows to close), `remove` and `exit`; the host sends `ready`, `up`,
// `click` (an app and a menu id; a left click is `open`), `closed` (an app and how many windows it closed),
// `readded` (Explorer started again) and `error`. The host ends
// when its stdin closes or the service's process is gone; a host that ends on its own is started again (3 times, the
// count reset after 10 minutes up).

export const TRAY_STATE_FILE = 'tray.json';
/** Windows Forms refuses a NotifyIcon text longer than 63 characters. */
export const TIP_MAX = 63;
export const MAX_ACTIONS = 8;
export const PING_MS = 25_000;
export const TRAY_RESTARTS = 3;
export const TRAY_STABLE_MS = 10 * 60_000;
export const TRAY_RESTART_DELAY_MS = 2000;
/** How often the running tray looks at each icon file again (a stat), to draw one that was rewritten under the same path (DK.TRAY.ICON-FOLLOWS). */
export const ICON_CHECK_MS = 30_000;
export const ACTION_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$/;
const TITLE_MAX = 60;
/** The longest status an app may report (the tooltip shows what fits in TIP_MAX). */
export const STATUS_MAX = 120;
export const MENU_MAX = 16;
/**
 * An entry of an app's own menu: '-' is a separator, `actions` all its quick actions, `action:<id>` one of them,
 * `services` the entries its services set (ServiceTray.setEntries), `autostart` Start with Windows. `quit` and `exit` are
 * accepted and name no place: Exit is on every menu, last (DK.TRAY.EXIT).
 */
export const MENU_TOKEN = /^(?:open|actions|services|pending|pause|autostart|hide|quit|exit|-|action:[A-Za-z0-9][A-Za-z0-9_.-]{0,39})$/;
/** The menu of an app that names none (Exit is added last to this and to every app's own menu). */
export const DEFAULT_MENU: readonly string[] = ['open', '-', 'actions', '-', 'services', '-', 'pending', 'pause', '-', 'hide'];
/** The menu entry that exits the app (a stale click id `quit` is the same). */
export const EXIT_ID = 'exit';
/** Open pages are asked to close; what is left of the app's windows is closed by the host this long after (and again, see CLOSE_PASSES). */
export const CLOSE_DELAY_MS = 1500;
export const CLOSE_RETRY_MS = 2000;
/** At least two passes of the host's window close (Chrome shows a window's page to UI Automation only after the first query), up to this many while a page stream is still open. */
export const CLOSE_PASSES = 4;
/**
 * DK.TRAY.EXIT.BT-SHEET-ON-EXIT: a page that is saving before its window closes says so in its report (`exiting: true`) and
 * the Exit's first close pass waits for it, at most this long after the click (the 15 s the desktop BrickBudget gave its
 * exit sync). Past it the host closes the window whatever the page says.
 */
export const EXIT_WAIT_MS = 15_000;
/** Once the pages that were saving have said they are done, the first close pass follows after this (the page's own close gets the moment first). */
export const EXIT_DONE_DELAY_MS = 500;
/** The page origins the tray remembers per app (the windows are found by them). */
export const MAX_ORIGINS = 4;
/** The window titles a page reported (`title` in its report) the tray remembers per app, and the longest one: the windows are found by them too. */
export const MAX_TITLES = 4;
export const WINDOW_TITLE_MAX = 80;

/** A quick action a page offers on its tray menu: opened in the app at `url` (the page's own origin). */
export interface TrayAction { id: string; title: string; url: string }

/** What the tray keeps per app (tray.json in the service's folder), so a count survives a restart of the service. */
export interface TrayAppState {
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

export interface TrayMenuItem { id?: string; text?: string; bold?: boolean; disabled?: boolean; checked?: boolean; sep?: boolean }

/** One icon as the host draws it. */
export interface TrayView {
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
export function iconStamp(file: string | undefined): string | undefined {
  if (!file) return undefined;
  try {
    const st = fs.statSync(file);
    return st.isFile() ? `${Math.floor(st.mtimeMs)}-${st.size}` : undefined;
  } catch {
    return undefined;
  }
}

export const emptyTrayState = (): TrayAppState => ({ page: 0, services: {}, pending: 0, actions: [], paused: false, exited: false });

const whole = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);

/** The app's count: the page's own plus every service's share. */
export const trayCount = (s: TrayAppState): number => whole(s.page) + Object.values(s.services).reduce((a, n) => a + whole(n), 0);

export const trayLabel = (count: number): string => (count < 1 ? '' : count > 99 ? '99+' : String(Math.floor(count)));

const cut = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 3)}...`);

/** A reported status as one line: control characters and runs of spaces made one space, STATUS_MAX at most. */
export const trayStatusText = (text: string): string => text.replace(/\p{Cc}+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, STATUS_MAX);

/**
 * "BrickBudget: 3 new, 2 changes waiting (timed jobs paused) - checking wishlist prices", "SmakMal: 0 new (none)", or with
 * the app's own status line (CHROME.LT.TRAY-MENU) "Brick Tracker: 57 sets in Firebase, prices 1 Dec, 04:02"; 63 characters
 * at most. `status` is a service's short state (ServiceTray.setStatus). An exited app has no icon, so no tooltip.
 */
export function trayTip(name: string, s: TrayAppState, status?: string, update?: TrayUpdate): string {
  const n = trayCount(s);
  const pending = whole(s.pending);
  const line = s.status ? s.status : `${n} new${n ? '' : ' (none)'}`;
  // the update note is the one thing the tooltip never cuts: the rest gives way to it
  const note = update ? updateTip(update) : '';
  return cut(
    `${name}: ${line}${pending ? `, ${pending} changes waiting` : ''}${s.paused ? ' (timed jobs paused)' : ''}${status ? ` - ${status}` : ''}`,
    TIP_MAX - note.length,
  ) + note;
}

/** A menu text: an ampersand shown as itself (Windows Forms takes a single one as a mnemonic). */
const menuText = (text: string): string => cut(text, TITLE_MAX).replace(/&/g, '&&');

export const SERVICE_ENTRY_MAX = 12;

/**
 * The service's own code on disk is newer than what it runs (DK.SERVICE.RELOAD-ON-UPDATE), shown on every icon.
 * `ready`: the menu offers "Restart to update". `waiting`: a restart is asked and a job is still running, so no new job
 * starts and the restart follows the last one. `restarting`: everything has stopped or is stopping.
 */
export interface TrayUpdate { state: 'ready' | 'waiting' | 'restarting' }

/** The menu entry's id and text for an update; the entry sits above Exit (the last) on every app's menu, custom or not. */
export const UPDATE_ID = 'update';
export const updateEntry = (u: TrayUpdate): TrayMenuItem =>
  u.state === 'ready' ? { id: UPDATE_ID, text: 'Restart to update', bold: true }
    : { id: UPDATE_ID, text: u.state === 'waiting' ? 'Restarting when the running jobs finish...' : 'Restarting...', disabled: true };

/** The words the tooltip ends with while an update is there. */
export const updateTip = (u: TrayUpdate): string => (u.state === 'ready' ? ' - update ready' : u.state === 'waiting' ? ' - update waits for jobs' : ' - restarting');

/** The menu entry Exit: the last entry of the menu of every app whose page has linked (DK.TRAY.EXIT, DK.TRAY.EXIT.UNLINKED). */
export const exitEntry = (): TrayMenuItem => ({ id: EXIT_ID, text: 'Exit' });

/** The id of the greyed note that stands where Exit will be for an app whose page has not linked yet (DK.TRAY.EXIT.GONE). */
export const EXIT_WAIT_ID = 'exit-wait';

/**
 * DK.TRAY.EXIT.GONE: what an app without Exit shows in its place, so the missing entry is not a mystery. It is greyed (a
 * click does nothing) and says what brings Exit: a window of the app opening once, with a page that connects.
 */
export const exitWaitEntry = (): TrayMenuItem => ({ id: EXIT_WAIT_ID, text: 'Exit (open its window once first)', disabled: true });

/**
 * The app's menu, in its own order (`s.menu`) or DEFAULT_MENU's; each entry once, a separator only between two entries.
 * Open, the page's quick actions, the services' entries (`services`: ids svc:<service>:<id>, by service name), Changes
 * waiting, Pause timed jobs, Start with Windows, Hide. `entries` are the services' own, by service name; a custom menu
 * without `services` shows none. While an update waits, "Restart to update" comes after them, and Exit is the last entry
 * whatever the menu is, once a page of the app has linked (`s.linked`; before it a greyed "Exit (open its window once
 * first)" stands there: an app that cannot come back from Exit is not offered it). The tokens `quit` and `exit` in an
 * app's menu place nothing.
 */
export function trayMenu(
  name: string, s: TrayAppState, entries: Record<string, readonly TrayEntry[]> = {}, autostart = false, update?: TrayUpdate,
): TrayMenuItem[] {
  const pending = whole(s.pending);
  const items: TrayMenuItem[] = [];
  const placed = new Set<string>();
  const add = (item: TrayMenuItem & { id: string }) => {
    if (placed.has(item.id)) return;
    placed.add(item.id);
    items.push(item);
  };
  const action = (a: TrayAction) => { add({ id: `action:${a.id}`, text: menuText(a.title) }); };
  for (const entry of s.menu?.length ? s.menu : DEFAULT_MENU) {
    if (entry === '-') items.push({ sep: true });
    else if (entry === 'open') add({ id: 'open', text: menuText(`Open ${name}`), bold: true });
    else if (entry === 'actions') s.actions.forEach(action);
    else if (entry.startsWith('action:')) { const a = s.actions.find((x) => `action:${x.id}` === entry); if (a) action(a); }
    else if (entry === 'services') {
      if (placed.has('services')) continue;
      placed.add('services');
      for (const service of Object.keys(entries).sort()) {
        for (const e of entries[service] ?? []) {
          if ('sep' in e) { items.push({ sep: true }); continue; }
          items.push({ id: `svc:${service}:${e.id}`, text: menuText(e.text), ...(e.checked !== undefined ? { checked: e.checked } : {}), ...(e.disabled ? { disabled: true } : {}) });
        }
      }
    }
    else if (entry === 'pending') add({ id: 'pending', text: `Changes waiting for the desktop: ${pending}`, disabled: !pending });
    else if (entry === 'pause') add({ id: 'pause', text: 'Pause timed jobs', checked: s.paused });
    else if (entry === 'autostart') add({ id: 'autostart', text: 'Start with Windows', checked: autostart });
    else if (entry === 'hide') add({ id: 'hide', text: 'Hide this icon until next close' });
  }
  if (update) { items.push({ sep: true }); items.push(updateEntry(update)); }
  // DK.TRAY.EXIT.UNLINKED: no Exit for an app whose page has never opened its stream (nothing could bring it back); a
  // greyed note stands in its place (DK.TRAY.EXIT.GONE), after a separator like Exit itself
  items.push({ sep: true });
  items.push(s.linked ? exitEntry() : exitWaitEntry());
  return items.filter((item, i) => !item.sep || (i > 0 && !items[i - 1].sep && items.slice(i + 1).some((x) => !x.sep)));
}

export const trayName = (app: string, conf: TrayApp): string => conf.name?.trim() || app;

/**
 * A name as a person writes it, to compare names: accents dropped, lower case, letters and digits only ("Brick Tracker",
 * "brick-tracker" and "bricktracker" are one word; "SmakMål" is "smakmal").
 */
export const appWord = (text: string): string => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');

export function trayView(
  app: string, conf: TrayApp, s: TrayAppState, hidden: boolean, entries: Record<string, readonly TrayEntry[]> = {}, status?: string,
  autostart = false, update?: TrayUpdate,
): TrayView {
  const name = trayName(app, conf);
  return {
    app,
    tip: trayTip(name, s, status, update),
    label: trayLabel(trayCount(s)),
    visible: !hidden,
    ...(conf.icon ? { icon: conf.icon } : {}),
    ...(conf.color ? { color: conf.color } : {}),
    letter: (name.match(/[\p{L}\p{N}]/u)?.[0] ?? '?').toUpperCase(),
    menu: trayMenu(name, s, entries, autostart, update),
  };
}

/** JSON with every character past ASCII escaped: the host's reader and Windows PowerShell's console agree on ASCII only. */
export function asciiJson(v: unknown): string {
  return JSON.stringify(v).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

// ---- the saved state ----------------------------------------------------------------------------------------------

function readAction(a: unknown): TrayAction | undefined {
  if (typeof a !== 'object' || a === null) return undefined;
  const { id, title, url } = a as Record<string, unknown>;
  if (typeof id !== 'string' || !ACTION_ID.test(id) || typeof title !== 'string' || !title.trim() || typeof url !== 'string') return undefined;
  try { new URL(url); } catch { return undefined; }
  return { id, title: title.trim().slice(0, TITLE_MAX), url };
}

function readAppState(raw: unknown): TrayAppState {
  const s = emptyTrayState();
  if (typeof raw !== 'object' || raw === null) return s;
  const r = raw as Record<string, unknown>;
  s.page = whole(r.page);
  s.pending = whole(r.pending);
  s.paused = r.paused === true;
  // tray.json before DK.TRAY.EXIT held `quit` for an app the user had quit: it has exited now
  s.exited = r.exited === true || r.quit === true;
  if (r.linked === true) s.linked = true;
  if (Array.isArray(r.origins)) {
    const origins = r.origins.map(pageOrigin).filter((o): o is string => o !== undefined);
    const unique = origins.filter((o, i) => origins.indexOf(o) === i).slice(-MAX_ORIGINS);
    if (unique.length) s.origins = unique;
  }
  if (Array.isArray(r.titles)) {
    const titles = r.titles.map(windowTitle).filter((x): x is string => x !== undefined);
    const unique = titles.filter((x, i) => titles.indexOf(x) === i).slice(-MAX_TITLES);
    if (unique.length) s.titles = unique;
  }
  if (typeof r.services === 'object' && r.services !== null) {
    for (const [k, v] of Object.entries(r.services)) if (whole(v)) s.services[k] = whole(v);
  }
  if (Array.isArray(r.actions)) s.actions = r.actions.map(readAction).filter((a): a is TrayAction => !!a).slice(0, MAX_ACTIONS);
  if (typeof r.status === 'string' && trayStatusText(r.status)) s.status = trayStatusText(r.status);
  if (Array.isArray(r.menu)) {
    const menu = r.menu.filter((t): t is string => typeof t === 'string' && MENU_TOKEN.test(t)).slice(0, MENU_MAX);
    if (menu.length) s.menu = menu;
  }
  return s;
}

const isMenu = (m: unknown): m is string[] =>
  Array.isArray(m) && m.length <= MENU_MAX && m.every((t) => typeof t === 'string' && MENU_TOKEN.test(t));

/** The counts the tray keeps (tray.json in the service's folder); an unreadable file reads as none. */
export function readTrayState(home: string): Record<string, TrayAppState> {
  const out: Record<string, TrayAppState> = {};
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(home, TRAY_STATE_FILE), 'utf8')) as { apps?: unknown };
    for (const [app, s] of Object.entries(typeof raw.apps === 'object' && raw.apps !== null ? raw.apps : {})) out[app] = readAppState(s);
  } catch { /* none yet */ }
  return out;
}

/**
 * Ends an app's exit in tray.json without a running service (`tray unexit` while the service is stopped; DK.TRAY.EXIT.UNLINKED):
 * the app's other fields stay as they are. False only when the file is missing (ENOENT), the app is not in it, or the app
 * had not exited. A file that cannot be read or parsed, or a write that fails (EPERM, EBUSY), throws: the app is still
 * exited then, which the caller must not report as "had not exited".
 */
export function clearExitedInFile(home: string, app: string): boolean {
  const file = path.join(home, TRAY_STATE_FILE);
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw e;
  }
  const raw = JSON.parse(text) as { apps?: Record<string, Record<string, unknown>> } | null;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error(`${TRAY_STATE_FILE} does not hold an object`);
  const entry = raw.apps && Object.prototype.hasOwnProperty.call(raw.apps, app) ? raw.apps[app] : undefined;
  if (typeof entry !== 'object' || entry === null || (entry.exited !== true && entry.quit !== true)) return false;
  entry.exited = false;
  delete entry.quit;
  writeFileAtomicSync(file, `${JSON.stringify(raw, null, 2)}\n`);
  return true;
}

// ---- the host: Windows' PowerShell with a NotifyIcon per app ------------------------------------------------------

/**
 * The host's fixed script, one line (stdin's -Command - runs it as it reads it), single quotes only. It answers `ready`
 * once its own reader holds stdin, so the next line (the start: the service's pid) is not taken as a command; a Forms
 * timer polls the next line, so the message loop never blocks. The face (the app's icon or a letter tile, with the red
 * number) is a 32 px bitmap made into an icon by GetHicon, kept per app, label and icon file stamp (a few at most), so no
 * handle is made twice; an icon file written again has a new stamp, so it is drawn again (DK.TRAY.ICON-FOLLOWS; a picture
 * of another size than 32 px is scaled down with bicubic smoothing). A taskbar window that changes (Explorer started again) has every shown icon added again.
 */
export const TRAY_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  'Add-Type -AssemblyName System.Windows.Forms',
  'Add-Type -AssemblyName System.Drawing',
  'Add-Type -AssemblyName UIAutomationClient',
  'Add-Type -AssemblyName UIAutomationTypes',
  '$r = New-Object System.IO.StreamReader([Console]::OpenStandardInput())',
  'function Send($o) { try { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress)); [Console]::Out.Flush() } catch { } }',
  'function Hex($v, $d) { if (-not $v) { return $d }; try { return [System.Drawing.ColorTranslator]::FromHtml([string]$v) } catch { return $d } }',
  'function Pill($g, $b, $x, $y, $w, $h) { $g.FillEllipse($b, [float]$x, [float]$y, [float]$h, [float]$h); $g.FillEllipse($b, [float]($x + $w - $h), [float]$y, [float]$h, [float]$h); if ($w -gt $h) { $g.FillRectangle($b, [float]($x + $h / 2), [float]$y, [float]($w - $h), [float]$h) } }',
  'function Center($g, $t, $f, $b, $x, $y, $w, $h) { $sf = New-Object System.Drawing.StringFormat; $sf.Alignment = [System.Drawing.StringAlignment]::Center; $sf.LineAlignment = [System.Drawing.StringAlignment]::Center; $g.DrawString([string]$t, $f, $b, (New-Object System.Drawing.RectangleF([float]$x, [float]$y, [float]$w, [float]$h)), $sf); $sf.Dispose() }',
  "function Face($j) { $k = [string]$j.app + '|' + [string]$j.label + '|' + [string]$j.icon + '|' + [string]$j.stamp + '|' + [string]$j.color + '|' + [string]$j.letter; if ($s.faces.ContainsKey($k)) { return $s.faces[$k] }; $b = New-Object System.Drawing.Bitmap(32, 32); $g = [System.Drawing.Graphics]::FromImage($b); $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias; $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAlias; $done = $false; if ($j.icon) { try { $p = [string]$j.icon; if ($p.ToLower().EndsWith('.ico')) { $ico = New-Object System.Drawing.Icon($p, 32, 32); $img = $ico.ToBitmap(); $ico.Dispose() } else { $img = [System.Drawing.Image]::FromFile($p) }; if ($img.Width -ne 32 -or $img.Height -ne 32) { $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic; $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality }; $g.DrawImage($img, 0, 0, 32, 32); $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::Default; $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Default; $img.Dispose(); $done = $true } catch { } }; if (-not $done) { $tb = New-Object System.Drawing.SolidBrush((Hex $j.color ([System.Drawing.Color]::FromArgb(58, 90, 64)))); Pill $g $tb 1 1 30 30; $tb.Dispose(); $f = New-Object System.Drawing.Font('Segoe UI', 17, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel); Center $g $j.letter $f ([System.Drawing.Brushes]::White) 0 1 32 32; $f.Dispose() }; if ($j.label) { $f = New-Object System.Drawing.Font('Segoe UI', 13, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel); $tw = [int][Math]::Ceiling($g.MeasureString([string]$j.label, $f, 64, [System.Drawing.StringFormat]::GenericTypographic).Width); $w = [Math]::Min(32, [Math]::Max(19, $tw + 8)); $x = 32 - $w; Pill $g ([System.Drawing.Brushes]::White) $x 0 $w 19; $red = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(232, 17, 35)); Pill $g $red ($x + 1) 1 ($w - 2) 17; $red.Dispose(); Center $g $j.label $f ([System.Drawing.Brushes]::White) $x 0 $w 19; $f.Dispose() }; $g.Dispose(); $ic = [System.Drawing.Icon]::FromHandle($b.GetHicon()); $b.Dispose(); $s.faces[$k] = $ic; return $ic }",
  "function SetMenu($e, $a, $items) { $old = $e.ni.ContextMenuStrip; $m = New-Object System.Windows.Forms.ContextMenuStrip; foreach ($it in @($items)) { if ($it.sep) { [void]$m.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator)); continue }; $i = New-Object System.Windows.Forms.ToolStripMenuItem([string]$it.text); $i.Tag = $a + '|' + [string]$it.id; if ($it.bold) { $i.Font = New-Object System.Drawing.Font($i.Font, [System.Drawing.FontStyle]::Bold) }; if ($it.disabled) { $i.Enabled = $false }; if ($it.checked) { $i.Checked = $true }; $i.Add_Click({ param($o, $ev) $t = [string]$o.Tag; $n = $t.IndexOf('|'); Send @{ app = $t.Substring(0, $n); click = $t.Substring($n + 1) } }); [void]$m.Items.Add($i) }; $e.ni.ContextMenuStrip = $m; if ($old) { $old.Dispose() } }",
  "function SetIcon($j) { $a = [string]$j.app; $e = $s.icons[$a]; if (-not $e) { $ni = New-Object System.Windows.Forms.NotifyIcon; $ni.Tag = $a; $ni.Add_MouseClick({ param($o, $ev) if ($ev.Button -eq [System.Windows.Forms.MouseButtons]::Left) { Send @{ app = [string]$o.Tag; click = 'open' } } }); $e = @{ ni = $ni; menu = '' }; $s.icons[$a] = $e }; $e.ni.Icon = (Face $j); $e.ni.Text = [string]$j.tip; $mk = ConvertTo-Json -InputObject @($j.menu) -Compress -Depth 4; if ($mk -ne $e.menu) { SetMenu $e $a $j.menu; $e.menu = $mk }; $e.ni.Visible = [bool]$j.visible }",
  'function DropIcon($a) { $e = $s.icons[$a]; if ($e) { $e.ni.Visible = $false; $e.ni.Dispose(); $s.icons.Remove($a) } }',
  'function Balloon($j) { $e = $s.icons[[string]$j.app]; if ([string]::IsNullOrWhiteSpace([string]$j.text)) { return }; if ($e -and $e.ni.Visible) { $e.ni.ShowBalloonTip(6000, [string]$j.title, [string]$j.text, [System.Windows.Forms.ToolTipIcon]::Info) } }',
  "function CloseApp($j) { $n = 0; $sep = '\\s+[-|:' + [char]0x2013 + [char]0x2014 + [char]0x00b7 + ']\\s+'; try { $A = [System.Windows.Automation.AutomationElement]; $ws = $A::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, (New-Object System.Windows.Automation.PropertyCondition($A::ClassNameProperty, 'Chrome_WidgetWin_1'))); foreach ($w in $ws) { try { $nm = [string]$w.Current.Name; if ($nm -match 'Google Chrome' -or $nm -match 'Microsoft.{0,2}Edge') { continue }; $pn = ''; try { $pn = [System.Diagnostics.Process]::GetProcessById([int]$w.Current.ProcessId).ProcessName } catch { }; if ($pn -ne 'chrome') { continue }; $hit = $false; foreach ($x in @($j.names)) { if ($x -and ($nm -eq [string]$x -or $nm -match ('^' + [regex]::Escape([string]$x) + $sep))) { $hit = $true } }; if (-not $hit) { $d = $w.FindFirst([System.Windows.Automation.TreeScope]::Descendants, (New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, [System.Windows.Automation.ControlType]::Document))); if ($d) { $u = [string]$d.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value; try { $o = ([System.Uri]$u).GetLeftPart([System.UriPartial]::Authority) } catch { $o = '' }; if ($o -and (@($j.origins) -contains $o)) { $hit = $true } } }; if ($hit) { $w.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern).Close(); $n++ } } catch { } } } catch { }; Send @{ closed = [string]$j.app; n = $n } }",
  "function ShellCheck() { try { $A = [System.Windows.Automation.AutomationElement]; $e = $A::RootElement.FindFirst([System.Windows.Automation.TreeScope]::Children, (New-Object System.Windows.Automation.PropertyCondition($A::ClassNameProperty, 'Shell_TrayWnd'))); if ($e -eq $null) { return }; $h = [int]$e.Current.NativeWindowHandle; if ($s.tw -and $h -ne $s.tw) { foreach ($x in @($s.icons.Values)) { if ($x.ni.Visible) { $x.ni.Visible = $false; $x.ni.Visible = $true } }; Send @{ readded = $true } }; $s.tw = $h } catch { } }",
  "[Console]::Out.WriteLine('ready')",
  '[Console]::Out.Flush()',
  '$init = $r.ReadLine() | ConvertFrom-Json',
  '$s = @{ bp = [System.Diagnostics.Process]::GetProcessById([int]$init.pid); icons = @{}; faces = @{} }',
  '$ctx = New-Object System.Windows.Forms.ApplicationContext',
  '$tm = New-Object System.Windows.Forms.Timer',
  '$tm.Interval = 250',
  '$s.t = $r.ReadLineAsync()',
  '$tm.Add_Tick({ try { if ($s.bp.HasExited) { $ctx.ExitThread(); return }; while ($s.t.IsCompleted) { $l = $s.t.Result; if ($l -eq $null) { $ctx.ExitThread(); return }; $s.t = $r.ReadLineAsync(); $j = $l | ConvertFrom-Json; if ($j.set) { SetIcon $j.set }; if ($j.remove) { DropIcon ([string]$j.remove) }; if ($j.notify) { Balloon $j.notify }; if ($j.close) { CloseApp $j.close }; if ($j.exit) { $ctx.ExitThread(); return } } } catch { Send @{ error = [string]$_.Exception.Message }; $ctx.ExitThread() } })',
  '$shw = New-Object System.Windows.Forms.Timer',
  '$shw.Interval = 5000',
  '$shw.Add_Tick({ ShellCheck })',
  '$tm.Start()',
  'ShellCheck',
  '$shw.Start()',
  'Send @{ up = $true }',
  '[System.Windows.Forms.Application]::Run($ctx)',
  '$tm.Stop()',
  '$shw.Stop()',
  'foreach ($x in @($s.icons.Values)) { $x.ni.Visible = $false; $x.ni.Dispose() }',
  '[Environment]::Exit(0)',
].join('; ');

/** Windows' own signed PowerShell 5.1, never one found on the PATH. */
export const powershellPath = (env: NodeJS.ProcessEnv = process.env): string =>
  path.join(env.SystemRoot ?? env.windir ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

/** Hidden, no profile, single-threaded apartment (Windows Forms needs it), the script on stdin. */
export const trayArgs = (): string[] => ['-NoProfile', '-NonInteractive', '-STA', '-WindowStyle', 'Hidden', '-Command', '-'];

const ENV_KEEP = new Set([
  'SYSTEMROOT', 'WINDIR', 'SYSTEMDRIVE', 'TEMP', 'TMP', 'USERPROFILE', 'USERNAME', 'USERDOMAIN', 'COMPUTERNAME', 'APPDATA',
  'LOCALAPPDATA', 'HOMEDRIVE', 'HOMEPATH', 'PATH', 'PATHEXT', 'COMSPEC', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMW6432',
  'PROGRAMDATA', 'COMMONPROGRAMFILES', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS', 'OS',
]);

/** The host's environment: only what Windows and PowerShell need; none of the service's own keys or settings. */
export function trayEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && ENV_KEEP.has(k.toUpperCase())) out[k] = v;
  return out;
}

/** The running host as the tray sees it (a fake in the cases). */
export interface TrayChild {
  write(line: string): void;
  /** Closes its stdin: the host ends. */
  end(): void;
  kill(): void;
  onLine(cb: (line: string) => void): void;
  onExit(cb: (code: number | null, detail?: string) => void): void;
}
export type TraySpawn = () => TrayChild;

/** The real host: the signed powershell.exe, hidden, its script written on stdin. */
export function spawnTrayHost(): TrayChild {
  const p = spawn(powershellPath(), trayArgs(), { env: trayEnv(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const lines: ((l: string) => void)[] = [];
  const exits: ((code: number | null, detail?: string) => void)[] = [];
  let err = '';
  let ended = false;
  let exitCode: number | null = null;
  const detail = () => err.trim().slice(-400) || undefined;
  const exit = (code: number | null) => {
    if (ended) return;
    ended = true;
    exitCode = code;
    for (const cb of exits) cb(code, detail());
  };
  readline.createInterface({ input: p.stdout }).on('line', (l) => { for (const cb of lines) cb(l.trim()); });
  p.stderr.on('data', (d: Buffer) => { err = (err + d.toString()).slice(-2000); });
  p.on('exit', (code) => exit(code));
  p.on('error', (e) => { err += e.message; exit(null); });
  p.stdin.on('error', () => undefined);
  p.stdin.write(`${TRAY_SCRIPT}\n`);
  return {
    write: (l) => { if (!p.stdin.destroyed && p.stdin.writable) p.stdin.write(`${l}\n`); },
    end: () => { if (!p.stdin.destroyed) p.stdin.end(); },
    kill: () => { p.kill(); },
    onLine: (cb) => { lines.push(cb); },
    onExit: (cb) => { if (ended) cb(exitCode, detail()); else exits.push(cb); },
  };
}

// ---- opening the app ----------------------------------------------------------------------------------------------

/** Opens an installed Chrome app: pwa-kit/browser's openApp, or a fake in the cases. */
export type TrayLauncher = (o: { appId: string; extraArgs?: string[] }) => unknown;

/**
 * pwa-kit/browser's openApp: the package when this folder can import it, else the built kit in the `pwaKit` folder the
 * tray setting names. Undefined when neither loads (the tray stays; a click is logged).
 */
export async function loadOpenApp(pwaKit: string | undefined, importModule: (spec: string) => Promise<unknown>): Promise<TrayLauncher | undefined> {
  const specs = ['pwa-kit/browser'];
  if (pwaKit) {
    const file = path.join(pwaKit, 'dist', 'browser', 'index.js');
    specs.push(pathToFileURL(file).href, file);
  }
  for (const spec of specs) {
    try {
      const m = (await importModule(spec)) as { openApp?: unknown } | undefined;
      const openApp = m?.openApp;
      if (typeof openApp === 'function') return (o) => (openApp as (x: typeof o) => unknown)(o);
    } catch { /* the next */ }
  }
  return undefined;
}

// ---- the tray -----------------------------------------------------------------------------------------------------

export interface TrayOptions {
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

export interface TrayAppStatus { count: number; pending: number; paused: boolean; exited: boolean; linked: boolean; hidden: boolean; open: boolean }

/**
 * A page's report as it came in (POST /tray/<app>), checked by report(). An empty status clears it. `exiting` is a note, not
 * state (DK.TRAY.EXIT.BT-SHEET-ON-EXIT): true while the page saves before its window closes after the tray's Exit, false
 * when it is done; it is not kept.
 */
export interface TrayReport { count?: number; pending?: number; actions?: TrayAction[]; status?: string; menu?: string[]; title?: string; exiting?: boolean }

/** What a service has on its app's tray (ServiceTray): not kept across a restart. */
interface ServiceBits {
  entries: TrayEntry[];
  click?: (id: string) => unknown;
  windows: ((open: boolean) => void)[];
  status?: string;
  /** The service stopped (released): its calls do nothing. */
  dead: boolean;
}

/** The entries a service sets, checked: a list of 12 at most, each id once, each text there. */
export function checkEntries(entries: unknown): TrayEntry[] {
  if (!Array.isArray(entries) || entries.length > SERVICE_ENTRY_MAX) {
    throw new Error(`desktop-kit/service: a service's tray entries are a list of ${SERVICE_ENTRY_MAX} at most`);
  }
  const seen = new Set<string>();
  return (entries as TrayEntry[]).map((e): TrayEntry => {
    if (typeof e !== 'object' || e === null) throw new Error('desktop-kit/service: a tray entry is an object');
    if ('sep' in e) return { sep: true };
    if (typeof e.id !== 'string' || !ACTION_ID.test(e.id)) {
      throw new Error(`desktop-kit/service: the tray entry id ${JSON.stringify(e.id)} is not letters, digits, "_", "." and "-" (40 at most)`);
    }
    if (seen.has(e.id)) throw new Error(`desktop-kit/service: two tray entries have the id ${e.id}`);
    seen.add(e.id);
    if (typeof e.text !== 'string' || !e.text.trim()) throw new Error(`desktop-kit/service: the tray entry ${e.id} has no text`);
    return { id: e.id, text: e.text.trim(), ...(e.checked !== undefined ? { checked: e.checked === true } : {}), ...(e.disabled ? { disabled: true } : {}) };
  });
}

export class Tray {
  private setting: TraySetting = { on: false, apps: {} };
  private readonly state: Record<string, TrayAppState>;
  /** app -> service -> what the service has on the menu */
  private readonly svc = new Map<string, Map<string, ServiceBits>>();
  private readonly hidden = new Set<string>();
  private autostart?: AutostartControl;
  private readonly streams = new Map<string, Set<http.ServerResponse>>();
  private child?: TrayChild;
  private up = false;
  private readonly sent = new Map<string, string>();
  private restarts = 0;
  private startedAt = 0;
  private restartTimer?: NodeJS.Timeout;
  /** While the host is up: the look at each icon file again (a rewritten file is drawn again; DK.TRAY.ICON-FOLLOWS). */
  private iconTimer?: NodeJS.Timeout;
  private gaveUp = false;
  private stopped = false;
  private warnedPlatform = false;
  private warnedLauncher = false;
  private launcher?: Promise<TrayLauncher | undefined>;
  private readonly platform: NodeJS.Platform;
  private update?: TrayUpdate;
  /** Clicks on a service's entry that have not finished: work the host lets end before it restarts. */
  private clicking = 0;
  /** The names a page used for an app that are not the tray's key for it (said once each in the log; DK.TRAY.EXIT.GONE). */
  private readonly aliased = new Set<string>();
  /** app -> the timer of the host's next close pass of its windows (after an Exit) */
  private readonly closing = new Map<string, NodeJS.Timeout>();
  /** app -> when its Exit was clicked (ms): kept while the app has exited, to count the longest wait for a page that is saving */
  private readonly exitedAt = new Map<string, number>();
  /** The exited apps whose page said it is saving before its window closes (`exiting: true` in its report) and has not said it is done. */
  private readonly saving = new Set<string>();
  /** app -> the close pass that is waiting for a page that is saving (its timer, in `closing`, is the longest wait) */
  private readonly holdingPass = new Map<string, number>();

  constructor(private readonly o: TrayOptions) {
    this.state = readTrayState(o.home);
    this.platform = o.platform ?? process.platform;
    // DK.TRAY.EXIT.UNLINKED: an app that exited and whose page has never opened its stream cannot come back by a window
    // (only a stream's opening ends an exit), so it comes back at the start of the service (a state written before Exit
    // was held back for such an app, or from before the link was kept)
    let changed = false;
    for (const [app, s] of Object.entries(this.state)) {
      if (!s.exited || s.linked) continue;
      s.exited = false;
      changed = true;
      o.log.info(`${app}: running again (it had exited, but no page of it has ever opened its event stream, so no window of it could have brought it back)`);
    }
    if (changed) this.save();
  }

  /** Takes the tray setting (at the start and on each reload): the host starts, follows or ends with it. */
  configure(setting: TraySetting | undefined): void {
    const next: TraySetting = setting ?? { on: false, apps: {} };
    if (next.pwaKit !== this.setting.pwaKit) this.launcher = undefined;
    const before = this.setting;
    this.setting = next;
    for (const app of Object.keys(before.apps)) {
      if (!this.enabled(app)) { this.sent.delete(app); if (this.up) this.child?.write(asciiJson({ remove: app })); this.closeStreams(app); this.stopClosing(app); this.forgetExitWait(app); }
    }
    if (!this.shouldRun()) { this.endHost(); return; }
    if (!this.child && !this.restartTimer) { this.gaveUp = false; this.restarts = 0; this.startHost(); return; }
    this.renderAll();
  }

  /** Shows (or, with undefined, clears) the update note on every icon: the tooltip's ending and the menu's last entry. */
  setUpdate(update: TrayUpdate | undefined): void {
    if (update === undefined ? this.update === undefined : this.update?.state === update.state) return;
    this.update = update;
    this.renderAll();
  }

  /** Whether the menu offers "Restart to update" (the host can restart itself). */
  get canRestart(): boolean {
    return this.o.restart !== undefined;
  }

  /** Clicks on a service's entry still being handled (a click may start work the host must not cut off). */
  busy(): number {
    return this.clicking;
  }

  /** Whether the tray has an icon for this app (the switch on, the app named in the setting). */
  enabled(app: string): boolean {
    return this.setting.on && Object.prototype.hasOwnProperty.call(this.setting.apps, app);
  }

  /**
   * DK.TRAY.EXIT.GONE: the tray's key for the app a page names in its routes (`/tray/<name>`, `/tray/<name>/events`). The
   * key itself, or else the one app whose key or tray name (`name` in the setting) is the same word as the page's name
   * (appWord): Brick Tracker's page says `bricktracker`, the tray's key for it is `lego-tracker` and its name "Brick
   * Tracker", and a page built so has linked (and so offers Exit) without being built again. A name that fits two apps, or
   * none, is no app (undefined). The first page to use a name that is not the key is told in the log.
   */
  resolve(name: string): string | undefined {
    if (!this.setting.on) return undefined;
    if (this.enabled(name)) return name;
    const word = appWord(name);
    if (!word) return undefined;
    const hits = Object.entries(this.setting.apps).filter(([key, conf]) => appWord(key) === word || appWord(trayName(key, conf)) === word).map(([key]) => key);
    if (hits.length !== 1) return undefined;
    if (!this.aliased.has(name)) {
      this.aliased.add(name);
      this.o.log.info(`${hits[0]}: a page names it "${name}" (the tray's key for it is "${hits[0]}"); taken as the same app, but the page should use the key`);
    }
    return hits[0];
  }

  /** The menu's Pause timed jobs: the host skips the app's every() and daily() runs while it is checked. */
  paused(app: string): boolean {
    return this.enabled(app) && this.state[app]?.paused === true;
  }

  /** The app has exited on this PC (the tray's Exit, ServiceTray.exit): no icon, no jobs, until a window of it opens. */
  exited(app: string): boolean {
    return this.enabled(app) && this.state[app]?.exited === true;
  }

  /** The app's timed jobs are held back: paused from the menu, or the app has exited. */
  held(app: string): boolean {
    return this.paused(app) || this.exited(app);
  }

  /** A service's part of its app's tray (ServiceContext.tray); `release` ends it when the service stops. */
  forService(app: string, service: string, autostart: AutostartControl): ServiceTray {
    let apps = this.svc.get(app);
    if (!apps) { apps = new Map(); this.svc.set(app, apps); }
    const b: ServiceBits = { entries: [], windows: [], dead: false };
    apps.set(service, b);
    return {
      setEntries: (entries) => {
        const list = checkEntries(entries);
        if (b.dead) return;
        b.entries = list;
        this.render(app);
      },
      onClick: (cb) => { if (!b.dead) b.click = cb; },
      notify: (title, text) => { if (!b.dead) this.notify(app, title, text); },
      setStatus: (text) => {
        if (b.dead) return;
        b.status = text?.trim() || undefined;
        this.render(app);
      },
      windowOpen: () => this.open(app),
      onWindow: (cb) => { if (!b.dead) b.windows.push(cb); },
      exit: () => { if (!b.dead) this.exitApp(app, `${service} (ctx.tray.exit)`); },
      quit: () => { if (!b.dead) this.exitApp(app, `${service} (ctx.tray.quit)`); },
      autostart,
    };
  }

  /** The service stopped: its entries, status, click and window handlers go. */
  release(app: string, service: string): void {
    const b = this.svc.get(app)?.get(service);
    if (!b) return;
    b.dead = true;
    this.svc.get(app)?.delete(service);
    this.render(app);
  }

  /** A balloon from the app's icon: only while the host draws it (Windows, the icon shown). */
  notify(app: string, title: string, text: string): void {
    const conf = this.enabled(app) ? this.setting.apps[app] : undefined;
    if (!conf || !this.up || !this.child || this.exited(app)) return;
    // NotifyIcon.ShowBalloonTip throws on an empty text, and the host's tick ends its thread on a throw: no blank balloon is sent.
    const body = cut(String(text).trim(), 255);
    if (!body) { this.o.log.warn(`${app}: no balloon sent: its text is empty`); return; }
    const line = asciiJson({ notify: { app, title: cut(String(title).trim() || trayName(app, conf), TIP_MAX), text: body } });
    this.child.write(line);
  }

  /** A service's share of its app's count (ServiceContext.setCount). */
  setCount(app: string, service: string, n: number): void {
    if (!this.enabled(app)) return;
    this.change(app, (s) => {
      if (whole(n)) s.services[service] = whole(n);
      else delete s.services[service];
    });
  }

  addCount(app: string, service: string, n: number): void {
    if (!this.enabled(app)) return;
    this.setCount(app, service, whole(this.appState(app).services[service]) + Math.floor(Number.isFinite(n) ? n : 0));
  }

  /** A page's report. Returns an error for a body that is not a report; actions not of the page's origin are dropped. */
  report(app: string, body: unknown, origin?: string): { ok: true } | { error: string } {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) return { error: 'The body is not a JSON object' };
    const b = body as Record<string, unknown>;
    for (const k of ['count', 'pending'] as const) {
      if (b[k] !== undefined && (typeof b[k] !== 'number' || !Number.isFinite(b[k]) || (b[k] as number) < 0)) return { error: `${k} is not a number of 0 or more` };
    }
    if (b.actions !== undefined && !Array.isArray(b.actions)) return { error: 'actions is not a list' };
    if (b.status !== undefined && typeof b.status !== 'string') return { error: 'status is not a text' };
    if (b.title !== undefined && typeof b.title !== 'string') return { error: 'title is not a text' };
    if (b.exiting !== undefined && typeof b.exiting !== 'boolean') return { error: 'exiting is not true or false' };
    if (b.menu !== undefined && !isMenu(b.menu)) return { error: `menu is not a list of up to ${MENU_MAX} menu entries` };
    // DK.TRAY.EXIT.BT-SHEET-ON-EXIT: the page's note that it is saving before its window closes (or is done) is no state: a
    // body that is only that note keeps and draws nothing
    if (typeof b.exiting === 'boolean') this.noteExiting(app, b.exiting);
    if (Object.keys(b).every((k) => k === 'exiting')) return { ok: true };
    const actions = Array.isArray(b.actions)
      ? b.actions.map(readAction).filter((a): a is TrayAction => !!a && sameOrigin(a.url, origin)).slice(0, MAX_ACTIONS)
      : undefined;
    this.change(app, (s) => {
      noteOrigin(s, origin);
      if (typeof b.title === 'string') noteTitle(s, b.title);
      if (b.count !== undefined) { s.page = whole(b.count); s.services = {}; }
      if (b.pending !== undefined) s.pending = whole(b.pending);
      if (actions) s.actions = actions;
      if (typeof b.status === 'string') {
        const status = trayStatusText(b.status);
        if (status) s.status = status;
        else delete s.status;
      }
      if (isMenu(b.menu)) {
        if (b.menu.length) s.menu = [...b.menu];
        else delete s.menu;
      }
    });
    return { ok: true };
  }

  /**
   * GET /tray/<app>/events: the page's stream, open while its window is. Its end clears "Hide this icon until next
   * close"; a stream that starts while the app has exited ends the exit (the app was opened again: a window of it, the pin
   * or the Start menu). The page's origin is kept, to find the app's windows by it when it exits.
   */
  connect(app: string, req: http.IncomingMessage, res: http.ServerResponse, headers: Record<string, string>): void {
    res.writeHead(200, {
      ...headers,
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      Connection: 'keep-alive',
    });
    res.write(': open\n\n');
    let set = this.streams.get(app);
    if (!set) { set = new Set(); this.streams.set(app, set); }
    set.add(res);
    // a window of the app opening ends its exit (the streams that were open when it exited stay open and are not new);
    // the services hear of the first window
    const seen = pageOrigin(req.headers.origin);
    // the first stream of the app's page is what makes Exit safe to offer: a window opening is what brings it back
    if (!this.appState(app).linked) {
      this.change(app, (s) => { s.linked = true; });
      this.o.log.info(`${app}: a page of it opened its event stream for the first time; its menu offers Exit from now on`);
    }
    if (seen && !(this.state[app]?.origins ?? []).includes(seen)) this.change(app, (s) => { noteOrigin(s, seen); });
    this.unexit(app, 'a window opened');
    if (set.size === 1) this.tellWindows(app, true);
    const ping = setInterval(() => { res.write(': ping\n\n'); }, PING_MS);
    let closed = false;
    const done = () => {
      if (closed) return;
      closed = true;
      clearInterval(ping);
      const s = this.streams.get(app);
      s?.delete(res);
      if (s && s.size === 0) {
        this.streams.delete(app);
        if (this.hidden.delete(app)) this.render(app);
        // the last page of an exited app is gone (it closed its own window, or the user did): nothing is saving any more
        this.noteExiting(app, false);
        this.tellWindows(app, false);
      }
    };
    req.on('close', done);
    res.on('close', done);
  }

  /** Whether a page of the app has its stream open. */
  open(app: string): boolean {
    return (this.streams.get(app)?.size ?? 0) > 0;
  }

  /** A click on the icon (`open`) or on a menu entry. */
  async click(app: string, id: string): Promise<void> {
    const conf = this.enabled(app) ? this.setting.apps[app] : undefined;
    if (!conf) return;
    // an exited app has no icon: a click that was already on its way does nothing
    if (this.exited(app)) return;
    if (id === EXIT_ID || id === 'quit') { this.exitApp(app, 'its tray menu'); return; }
    if (id.startsWith('svc:')) { await this.serviceClick(app, id.slice('svc:'.length)); return; }
    if (id === UPDATE_ID) {
      // only while the menu offers it: a stale click on the entry after the update went away does nothing
      if (this.update?.state === 'ready') this.o.restart?.();
      return;
    }
    if (id === 'open' || id === 'pending') { await this.launch(app, conf); return; }
    if (id === 'pause') {
      this.change(app, (s) => { s.paused = !s.paused; });
      this.o.log.info(`${app}: timed jobs ${this.paused(app) ? 'paused' : 'running again'}`);
      return;
    }
    if (id === 'hide') { this.hidden.add(app); this.render(app); return; }
    if (id === 'autostart') {
      if (!this.appState(app).menu?.includes('autostart')) return;
      try {
        const on = !this.autostartIsOn();
        await this.startup().set(on);
        this.o.log.info(`start with Windows ${on ? 'on' : 'off'} (the service's start at sign-in)`);
      } catch (err) {
        this.o.log.error('could not change Start with Windows', err);
      }
      this.renderAll();
      return;
    }
    if (id.startsWith('action:')) {
      const action = this.appState(app).actions.find((a) => a.id === id.slice('action:'.length));
      if (!action) return;
      if (this.open(app)) {
        this.send(app, { id: action.id, url: action.url });
        await this.launch(app, conf);
      } else {
        await this.launch(app, conf, [`--app-launch-url-for-shortcuts-menu-item=${action.url}`]);
      }
    }
  }

  /** What `tray status` and the cases read. */
  status(): { on: boolean; drawing: boolean; apps: Record<string, TrayAppStatus> } {
    const apps: Record<string, TrayAppStatus> = {};
    for (const app of Object.keys(this.setting.apps)) {
      const s = this.appState(app);
      apps[app] = { count: trayCount(s), pending: whole(s.pending), paused: s.paused, exited: s.exited, linked: s.linked === true, hidden: this.hidden.has(app), open: this.open(app) };
    }
    return { on: this.setting.on, drawing: this.up, apps };
  }

  /** The view of an app's icon as it is now (undefined when the tray has none for it: not named, or the app has exited). */
  view(app: string): TrayView | undefined {
    const conf = this.enabled(app) ? this.setting.apps[app] : undefined;
    if (!conf || this.exited(app)) return undefined;
    const s = this.appState(app);
    const entries: Record<string, TrayEntry[]> = {};
    const statuses: string[] = [];
    for (const [service, b] of [...(this.svc.get(app) ?? [])].sort(([a], [z]) => (a < z ? -1 : a > z ? 1 : 0))) {
      if (b.entries.length) entries[service] = b.entries;
      if (b.status) statuses.push(b.status);
    }
    const v = trayView(app, conf, s, this.hidden.has(app), entries, statuses.join('; ') || undefined, s.menu?.includes('autostart') ? this.autostartIsOn() : false, this.update);
    const stamp = iconStamp(conf.icon);
    return stamp ? { ...v, stamp } : v;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    for (const app of [...this.closing.keys()]) this.stopClosing(app);
    for (const app of [...this.streams.keys()]) this.closeStreams(app);
    const child = this.child;
    this.endHost();
    if (child) {
      await new Promise<void>((resolve) => {
        const t = setTimeout(() => { try { child.kill(); } catch { /* gone */ } resolve(); }, 3000);
        child.onExit(() => { clearTimeout(t); resolve(); });
      });
    }
  }

  // ---- inside ----

  private shouldRun(): boolean {
    if (this.stopped || !this.setting.on || Object.keys(this.setting.apps).length === 0) return false;
    if (this.platform !== 'win32') {
      if (!this.warnedPlatform) this.o.log.info(`the tray draws on Windows only; none on ${this.platform}`);
      this.warnedPlatform = true;
      return false;
    }
    return true;
  }

  /** A click on a service's entry (`<service>:<entry id>`); ignored while the app has exited (it has no icon then). */
  private async serviceClick(app: string, rest: string): Promise<void> {
    if (this.exited(app)) return;
    const i = rest.indexOf(':');
    const service = rest.slice(0, i);
    const entry = rest.slice(i + 1);
    const b = i > 0 ? this.svc.get(app)?.get(service) : undefined;
    if (!b?.click || !b.entries.some((e) => 'id' in e && e.id === entry)) return;
    this.clicking++;
    try {
      await b.click(entry);
    } catch (err) {
      this.o.log.error(`${service}: the tray entry ${entry} failed`, err);
    } finally {
      this.clicking--;
    }
  }

  /**
   * Exit (DK.TRAY.EXIT): the state is kept, the icon is removed, every open page gets an `exit` event (and, for a page
   * built before it, the old `action` event with the id `quit`) and may close its window (a fast path: Chrome refuses it
   * for a window that has moved), the host stops the app's services and timed jobs, and the tray host closes what is left
   * of the app's windows (the way that works). The pages' streams are not ended: a page
   * that reconnects would look like the app opening again.
   */
  private exitApp(app: string, by: string): void {
    if (!this.enabled(app) || this.appState(app).exited) return;
    // DK.TRAY.EXIT.UNLINKED: only an app whose page has linked can come back (a window's stream connecting ends the exit)
    if (!this.appState(app).linked) {
      this.o.log.warn(`${app}: not exited (${by}): no page of it has ever opened its event stream, so no window of it could bring it back`);
      return;
    }
    this.hidden.delete(app);
    this.saving.delete(app);
    this.exitedAt.set(app, Date.now());
    this.change(app, (s) => { s.exited = true; });
    this.o.log.info(`${app}: exited by ${by}; no icon, no timed jobs or services until a window of it opens`);
    this.sendEvent(app, 'exit', { app });
    this.sendEvent(app, 'action', { id: 'quit' });
    this.o.onExitChange?.(app, true);
    this.scheduleClose(app, 1);
  }

  /**
   * An exited app runs again: its icon, jobs and services come back as at a normal start. A window of it opening does it
   * (its stream connecting), and so does `tray unexit` (the control route) for an app that cannot or will not open one.
   * Returns whether the app had exited.
   */
  unexit(app: string, why = 'tray unexit'): boolean {
    if (!this.appState(app).exited) return false;
    this.stopClosing(app);
    this.forgetExitWait(app);
    this.change(app, (s) => { s.exited = false; });
    this.o.log.info(`${app}: running again (${why})`);
    this.o.onExitChange?.(app, false);
    return true;
  }

  /** The host's pass `pass` over the app's windows, after the pages had time to close their own (`after` ms when the caller says). */
  private scheduleClose(app: string, pass: number, after?: number): void {
    this.stopClosing(app);
    const ms = after ?? (pass === 1 ? (this.o.closeDelayMs ?? CLOSE_DELAY_MS) : (this.o.closeRetryMs ?? CLOSE_RETRY_MS));
    const timer = setTimeout(() => { this.closePass(app, pass); }, ms);
    timer.unref();
    this.closing.set(app, timer);
  }

  private stopClosing(app: string): void {
    const t = this.closing.get(app);
    if (t) clearTimeout(t);
    this.closing.delete(app);
    this.holdingPass.delete(app);
  }

  /**
   * DK.TRAY.EXIT.BT-SHEET-ON-EXIT: a page's note (`exiting` in its report, POST /tray/<app>) that it is saving before its
   * window closes (true) or is done (false). Only an app that has exited is held: a note at any other time is not heard.
   * While a page is saving no close pass goes to the host (the window is not closed under the save): the pass that was due
   * waits, at most exitWaitMs after the Exit's click, and follows exitDoneMs after the page says it is done. A page that
   * sends no note keeps the timing as it was. One page's "done" ends the wait for all of the app's pages (the report has
   * no page id), and so does the last stream of the app ending.
   */
  private noteExiting(app: string, exiting: boolean): void {
    if (!this.exited(app)) return;
    if (exiting) {
      this.saving.add(app);
      return;
    }
    if (!this.saving.delete(app)) return;
    this.o.log.info(`${app}: its page is done saving; its windows are closed in a moment`);
    this.releaseHeldClose(app);
  }

  /** A close pass that was held for a page that is saving goes ahead exitDoneMs from now. */
  private releaseHeldClose(app: string): void {
    const pass = this.holdingPass.get(app);
    if (pass === undefined) return;
    this.scheduleClose(app, pass, this.o.exitDoneMs ?? EXIT_DONE_DELAY_MS);
  }

  /** How long a close pass of the app still waits for a page that is saving (ms); 0 for none, or once the longest wait is over. */
  private exitWaitLeft(app: string): number {
    if (!this.saving.has(app)) return 0;
    const left = (this.o.exitWaitMs ?? EXIT_WAIT_MS) - (Date.now() - (this.exitedAt.get(app) ?? 0));
    if (left > 0) return left;
    this.saving.delete(app);
    const total = this.o.exitWaitMs ?? EXIT_WAIT_MS;
    this.o.log.warn(`${app}: its page was still saving ${total % 1000 === 0 ? `${total / 1000} s` : `${total} ms`} after Exit; its windows are closed anyway`);
    return 0;
  }

  /** Ends everything the Exit's wait for a saving page kept (the app came back, or is no longer in the tray). */
  private forgetExitWait(app: string): void {
    this.saving.delete(app);
    this.exitedAt.delete(app);
    this.holdingPass.delete(app);
  }

  /**
   * Asks the tray host to close the app's windows through UI Automation (WindowPattern.Close on its own top-level Chrome
   * windows, found by the page origins the tray has seen or by the app's name; never a tabbed browser window). At least
   * two passes, as Chrome shows a window's page to UI Automation only after the first query; up to CLOSE_PASSES while a
   * page of the app still has its stream open. A window that stays open is a warning: the exit stands.
   */
  private closePass(app: string, pass: number): void {
    this.closing.delete(app);
    this.holdingPass.delete(app);
    if (this.stopped || !this.exited(app)) return;
    // after the last pass: only a look, to say so when a window is still there
    if (pass > CLOSE_PASSES) {
      if (this.open(app)) this.o.log.warn(`${app}: a window of it is still open after Exit; it stays exited (a window of it opening ends that)`);
      return;
    }
    // DK.TRAY.EXIT.BT-SHEET-ON-EXIT: a page that said it is saving keeps the host from closing its window: the pass waits for
    // the page's "done" (then follows exitDoneMs later), or for the longest wait, whichever comes first
    const waitMs = this.exitWaitLeft(app);
    if (waitMs > 0) {
      this.o.log.info(`${app}: its page is saving before its window closes; the windows are closed when it is done, ${Math.ceil(waitMs / 1000)} s at most`);
      this.scheduleClose(app, pass, waitMs);
      this.holdingPass.set(app, pass);
      return;
    }
    const conf = this.setting.apps[app];
    if (this.up && this.child && conf) {
      this.child.write(asciiJson({ close: { app, names: windowNames(trayName(app, conf), this.appState(app).titles), origins: this.appState(app).origins ?? [] } }));
    }
    const left = this.open(app);
    if (pass < 2 || (left && pass < CLOSE_PASSES)) this.scheduleClose(app, pass + 1);
    else if (left) this.scheduleClose(app, CLOSE_PASSES + 1);
  }

  private tellWindows(app: string, open: boolean): void {
    for (const [service, b] of this.svc.get(app) ?? []) {
      for (const cb of b.windows) {
        try { cb(open); } catch (err) { this.o.log.error(`${service}: its window handler failed`, err); }
      }
    }
  }

  private appState(app: string): TrayAppState {
    return (this.state[app] ??= emptyTrayState());
  }

  private startup(): AutostartControl {
    return (this.autostart ??= this.o.autostart ?? hostAutostart(serviceBin()));
  }

  /** Whether the service starts at sign-in now (the check mark of Start with Windows). */
  private autostartIsOn(): boolean {
    try { return this.startup().get(); } catch { return false; }
  }

  /** An `action` event to every open page of the app. */
  private send(app: string, data: { id: string; url?: string }): void {
    this.sendEvent(app, 'action', data);
  }

  /** A server-sent event to every open page of the app. */
  private sendEvent(app: string, event: string, data: unknown): void {
    const text = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of this.streams.get(app) ?? []) {
      try { res.write(text); } catch { /* the page's stream is gone */ }
    }
  }

  private change(app: string, fn: (s: TrayAppState) => void): void {
    const s = this.appState(app);
    const before = trayCount(s);
    fn(s);
    if (trayCount(s) > before) this.hidden.delete(app);
    this.save();
    this.render(app);
  }

  private save(): void {
    try {
      fs.mkdirSync(this.o.home, { recursive: true });
      writeFileAtomicSync(path.join(this.o.home, TRAY_STATE_FILE), `${JSON.stringify({ apps: this.state }, null, 2)}\n`);
    } catch (err) {
      this.o.log.error('could not keep the tray counts', err);
    }
  }

  private render(app: string): void {
    if (!this.up || !this.child) return;
    const v = this.view(app);
    if (!v) {
      // an exited app's icon is removed (once; a host that started afresh has none to remove)
      if (this.exited(app) && this.sent.delete(app)) this.child.write(asciiJson({ remove: app }));
      return;
    }
    const line = asciiJson({ set: v });
    if (this.sent.get(app) === line) return;
    this.sent.set(app, line);
    this.child.write(line);
  }

  private renderAll(): void {
    for (const app of Object.keys(this.setting.apps)) this.render(app);
  }

  private closeStreams(app: string): void {
    for (const res of this.streams.get(app) ?? []) res.end();
    this.streams.delete(app);
  }

  private startHost(): void {
    this.restartTimer = undefined;
    if (!this.shouldRun()) return;
    let child: TrayChild;
    try {
      child = (this.o.spawn ?? spawnTrayHost)();
    } catch (err) {
      this.o.log.error('could not start the tray host', err);
      this.gaveUp = true;
      return;
    }
    this.child = child;
    this.up = false;
    this.sent.clear();
    this.startedAt = Date.now();
    child.onLine((l) => { this.line(child, l); });
    child.onExit((code, detail) => { this.hostEnded(child, code, detail); });
  }

  private line(child: TrayChild, l: string): void {
    if (child !== this.child) return;
    if (l === 'ready') { child.write(asciiJson({ pid: this.o.pid ?? process.pid })); return; }
    let m: Record<string, unknown>;
    try { m = JSON.parse(l) as Record<string, unknown>; } catch { return; }
    if (typeof m !== 'object' || m === null) return;
    if (m.up === true) { this.up = true; this.o.log.info('the tray is up'); this.renderAll(); this.watchIcons(); return; }
    if (typeof m.click === 'string' && typeof m.app === 'string') {
      this.click(m.app, m.click).catch((err) => { this.o.log.error('a tray click failed', err); });
      return;
    }
    if (m.readded === true) { this.o.log.info('the taskbar started again: the tray icons were added again'); return; }
    if (typeof m.closed === 'string' && typeof m.n === 'number') {
      if (m.n > 0) this.o.log.info(`${m.closed}: the tray host closed ${m.n} window${m.n === 1 ? '' : 's'} of it`);
      return;
    }
    if (typeof m.error === 'string') this.o.log.warn(`the tray host failed: ${m.error}`);
  }

  private hostEnded(child: TrayChild, code: number | null, detail?: string): void {
    if (child !== this.child) return;
    this.child = undefined;
    this.up = false;
    this.unwatchIcons();
    this.sent.clear();
    if (!this.shouldRun()) return;
    if (Date.now() - this.startedAt > TRAY_STABLE_MS) this.restarts = 0;
    if (this.restarts >= TRAY_RESTARTS) {
      this.gaveUp = true;
      this.o.log.error(`the tray host ended (${code ?? 'no code'}${detail ? `: ${detail}` : ''}) ${TRAY_RESTARTS + 1} times; no tray until the service is reloaded`);
      return;
    }
    this.restarts++;
    this.o.log.warn(`the tray host ended (${code ?? 'no code'}${detail ? `: ${detail}` : ''}); started again`);
    this.restartTimer = setTimeout(() => { this.startHost(); }, this.o.restartDelayMs ?? TRAY_RESTART_DELAY_MS);
  }

  private endHost(): void {
    if (this.restartTimer) { clearTimeout(this.restartTimer); this.restartTimer = undefined; }
    const child = this.child;
    this.child = undefined;
    this.up = false;
    this.unwatchIcons();
    this.sent.clear();
    if (!child) return;
    try { child.write(asciiJson({ exit: true })); child.end(); } catch { /* already gone */ }
  }

  /**
   * DK.TRAY.ICON-FOLLOWS: while the host is up, each icon file is looked at again every ICON_CHECK_MS. A change (the stamp in
   * the view) sends the app's icon again, and the host draws it afresh; nothing is sent while nothing changed (render's line
   * is the same). The timer never keeps the service's process alive.
   */
  private watchIcons(): void {
    this.unwatchIcons();
    this.iconTimer = setInterval(() => { if (this.up) this.renderAll(); }, this.o.iconCheckMs ?? ICON_CHECK_MS);
    this.iconTimer.unref();
  }

  private unwatchIcons(): void {
    if (this.iconTimer) { clearInterval(this.iconTimer); this.iconTimer = undefined; }
  }

  private async launch(app: string, conf: TrayApp, extraArgs?: string[]): Promise<void> {
    let open = this.o.openApp;
    if (!open) {
      this.launcher ??= loadOpenApp(this.setting.pwaKit, this.o.importModule ?? ((spec) => import(spec)));
      open = await this.launcher;
    }
    if (!open) {
      if (!this.warnedLauncher) {
        this.o.log.warn(`could not open ${app}: pwa-kit/browser does not load here (install pwa-kit next to desktop-kit, or name its folder with "tray pwa-kit <folder>"); the tray stays`);
      }
      this.warnedLauncher = true;
      return;
    }
    try {
      await open({ appId: conf.appId, ...(extraArgs ? { extraArgs } : {}) });
    } catch (err) {
      this.o.log.error(`could not open ${app}`, err);
    }
  }
}

/** The origin of a page that may talk to the tray: https, or http on loopback; undefined for anything else. */
function pageOrigin(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const u = new URL(value);
    if (u.protocol === 'https:' || (u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost'))) return u.origin;
  } catch { /* not a URL */ }
  return undefined;
}

/** Keeps the page's origin (newest last, MAX_ORIGINS at most), so the app's windows can be found by it. */
function noteOrigin(s: TrayAppState, origin: string | undefined): void {
  const o = pageOrigin(origin);
  if (!o) return;
  s.origins = [...(s.origins ?? []).filter((x) => x !== o), o].slice(-MAX_ORIGINS);
}

/** A page's window title as kept: no control characters, trimmed, cut; undefined for an empty one. */
function windowTitle(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const t = value.replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, WINDOW_TITLE_MAX).trim();
  return t || undefined;
}

/** Keeps the title a page reported for its window (newest last, MAX_TITLES at most), so the app's windows can be found by it. */
function noteTitle(s: TrayAppState, title: string): void {
  const x = windowTitle(title);
  if (!x) return;
  s.titles = [...(s.titles ?? []).filter((y) => y !== x), x].slice(-MAX_TITLES);
}

/** The names the host looks for in the app's windows: the tray's name for it, then the titles its pages reported. */
function windowNames(name: string, titles: readonly string[] = []): string[] {
  const names = [name, ...titles];
  return names.filter((x, i) => x && names.indexOf(x) === i);
}

/** An action's url is of the page's own origin (or, from no page, an https or loopback address). */
function sameOrigin(url: string, origin: string | undefined): boolean {
  try {
    const u = new URL(url);
    if (origin) return u.origin === origin;
    return u.protocol === 'https:' || (u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost'));
  } catch {
    return false;
  }
}

/** Reads a small JSON body (16 KB at most). */
export async function readJsonBody(req: http.IncomingMessage, max = 16 * 1024): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > max) throw Object.assign(new Error('The body is too large'), { status: 413 });
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null') as unknown;
  } catch {
    throw Object.assign(new Error('The body is not JSON'), { status: 400 });
  }
}
