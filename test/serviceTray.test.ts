import fs, { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CLOSE_PASSES, DEFAULT_MENU, EXIT_WAIT_ID, MAX_ORIGINS, MAX_TITLES, SERVICE_ENTRY_MAX, STATUS_MAX, TRAY_SCRIPT, TRAY_STATE_FILE, UPDATE_ID, WINDOW_TITLE_MAX, addOrigin, appWord, asciiJson, checkEntries, defineService,
  exitEntry, exitWaitEntry,
  loadOpenApp, loadSettings, memoryLogger, parseSettings, powershellPath, readTrayState, removeTrayApp, setTrayApp, setTrayOn,
  iconStamp, startServiceHost, trayArgs, trayCount, trayEnv, trayLabel, trayMenu, trayStatusText, trayTip, trayView, updateSettings, type AutostartControl,
  type ServiceContext, type ServiceHost, type ServiceHostOptions, type TrayAppState, type TrayChild, type TrayEntry, type TrayView,
} from '../src/service/index.ts';
import { main } from '../src/service/cli.ts';

// CHROME.TRAY: the tray of the local service, the user's pick A (an icon per app, always while the service runs; a
// left click opens the app, the default menu: Open, quick actions, services' entries, changes waiting, Pause timed
// jobs, Hide, and Exit last on every app's menu, DK.TRAY.EXIT). The PowerShell host and pwa-kit's openApp are fakes
// here: no icon is drawn, no window is closed and no browser is started.

const APP = 'lego-tracker';
const APP_ID = 'abcdefghijklmnopabcdefghijklmnop';
const VERCEL = 'https://lego-tracker.vercel.app';

const dirs: string[] = [];
const hosts: ServiceHost[] = [];
const tempDir = (): string => {
  const d = mkdtempSync(path.join(os.tmpdir(), 'dk-tray-'));
  dirs.push(d);
  return d;
};

afterEach(async () => {
  for (const h of hosts.splice(0)) await h.stop();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, what: string, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await wait(10);
  }
}

/** The tray host as the cases drive it: what the service wrote to it, and lines it "prints". */
class FakeHost implements TrayChild {
  written: string[] = [];
  ended = false;
  killed = false;
  exited = false;
  private lines: ((l: string) => void)[] = [];
  private exits: ((code: number | null, detail?: string) => void)[] = [];
  write(line: string): void { this.written.push(line); }
  end(): void { this.ended = true; queueMicrotask(() => { this.exit(0); }); }
  kill(): void { this.killed = true; this.exit(null); }
  onLine(cb: (l: string) => void): void { this.lines.push(cb); }
  onExit(cb: (code: number | null, detail?: string) => void): void { if (this.exited) cb(0); else this.exits.push(cb); }
  say(line: string): void { for (const cb of this.lines) cb(line); }
  exit(code: number | null, detail?: string): void {
    if (this.exited) return;
    this.exited = true;
    for (const cb of this.exits) cb(code, detail);
  }
  /** The host starts: ready, the start line, up. */
  boot(): void { this.say('ready'); this.say('{"up":true}'); }
  messages(): Record<string, unknown>[] { return this.written.map((l) => JSON.parse(l) as Record<string, unknown>); }
  views(app = APP): TrayView[] { return this.messages().map((m) => m.set as TrayView | undefined).filter((v): v is TrayView => v?.app === app); }
  last(app = APP): TrayView | undefined { return this.views(app).at(-1); }
}

function fakes() {
  const spawned: FakeHost[] = [];
  const opened: Array<{ appId: string; extraArgs?: string[] }> = [];
  return {
    spawned,
    opened,
    spawn: () => { const h = new FakeHost(); spawned.push(h); return h; },
    openApp: (o: { appId: string; extraArgs?: string[] }) => { opened.push(o); return {}; },
  };
}

/**
 * A service folder with the app on the tray and the app's site allowed. The app's page has linked before (tray.json says
 * so), as Exit needs (DK.TRAY.EXIT.UNLINKED); `linked = false`: a page that has never opened its stream.
 */
function trayHome(name = 'BrickBudget', linked = true): string {
  const home = tempDir();
  setTrayApp(home, APP, { appId: APP_ID, name });
  addOrigin(home, VERCEL);
  if (linked) writeFileSync(path.join(home, TRAY_STATE_FILE), JSON.stringify({ apps: { [APP]: { linked: true } } }));
  return home;
}

async function startHost(home: string, o: Partial<ServiceHostOptions> = {}) {
  const log = memoryLogger();
  const host = await startServiceHost({ home, port: 0, log, version: '9.9.9', execArgv: [], nodeOptions: '', dailyCheckMs: 40, ...o });
  hosts.push(host);
  return { host, log };
}

/** The tray options of a case: the fakes, and short waits before the host closes an exited app's windows (DK.TRAY.EXIT). */
const trayOptions = (f: ReturnType<typeof fakes>) => ({ spawn: f.spawn, openApp: f.openApp, platform: 'win32' as const, restartDelayMs: 10, closeDelayMs: 30, closeRetryMs: 30 });

async function startTray(home: string, o: Partial<ServiceHostOptions> = {}) {
  const f = fakes();
  const { host, log } = await startHost(home, { tray: trayOptions(f), ...o });
  return { host, log, f };
}

/** The Startup shortcut as a flag: the real one is never read or written here. */
function fakeAutostart(on = false) {
  const sets: boolean[] = [];
  let fail = false;
  const auto: AutostartControl = {
    get: () => on,
    set: (next) => { if (fail) throw new Error('powershell.exe is not there'); sets.push(next); on = next; },
  };
  return { auto, sets, failing: () => { fail = true; } };
}

/** The host's own autostart is the tray's Start with Windows (the service's start at sign-in, shared with ctx.tray.autostart). */
async function startTrayWith(home: string, autostart: AutostartControl) {
  const f = fakes();
  const { host, log } = await startHost(home, { autostart, tray: trayOptions(f) });
  return { host, log, f };
}

const BRICK_MENU = ['open', 'action:refresh', 'action:settings', '-', 'autostart', '-', 'quit'];

interface Reply { status: number; json: unknown }
function post(port: number, route: string, body: string, headers: Record<string, string> = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port, method: 'POST', path: route,
      headers: { host: `127.0.0.1:${port}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), ...headers },
    }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => { text += c; });
      res.on('end', () => {
        let json: unknown;
        try { json = JSON.parse(text); } catch { json = undefined; }
        resolve({ status: res.statusCode ?? 0, json });
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}

/** Opens a page's event stream; resolves once it is open, with the events read so far and a close(). */
function events(port: number, app = APP, headers: Record<string, string> = { origin: VERCEL }): Promise<{ status: number; text: () => string; close: () => void }> {
  return new Promise((resolve, reject) => {
    let text = '';
    const req = http.get({ host: '127.0.0.1', port, path: `/tray/${app}/events`, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      res.setEncoding('utf8');
      res.on('data', (c: string) => { text += c; });
      res.on('error', () => undefined);
      resolve({ status: res.statusCode ?? 0, text: () => text, close: () => { req.destroy(); } });
    });
    req.on('error', (e) => { if (!text) reject(e); });
  });
}

const state = (o: Partial<TrayAppState> = {}): TrayAppState => ({ page: 0, services: {}, pending: 0, actions: [], paused: false, exited: false, linked: true, ...o });

describe('the tray view', () => {
  it('counts the page\'s own count plus every service\'s share', () => {
    expect(trayCount(state({ page: 2, services: { scraper: 3, prices: 1 } }))).toBe(6);
    expect(trayCount(state({ page: -4, services: { a: Number.NaN } }))).toBe(0);
  });

  it('labels 1 to 99, then 99+, nothing at 0', () => {
    expect([0, 1, 42, 99, 100, 5000].map(trayLabel)).toEqual(['', '1', '42', '99', '99+', '99+']);
  });

  it('words the tooltip as the design does, 63 characters at most', () => {
    expect(trayTip('BrickBudget', state({ page: 3, pending: 2 }))).toBe('BrickBudget: 3 new, 2 changes waiting');
    expect(trayTip('SmakMal', state())).toBe('SmakMal: 0 new (none)');
    expect(trayTip('BrickBudget', state({ page: 1, paused: true }))).toBe('BrickBudget: 1 new (timed jobs paused)');
    const long = trayTip('A name long enough to pass the limit of Windows', state({ page: 12, pending: 30, paused: true }));
    expect(long.length).toBeLessThanOrEqual(63);
    expect(long.endsWith('...')).toBe(true);
  });

  it('builds the picked menu: Open (bold), the quick actions, changes waiting, Pause timed jobs, Hide, a separator and Exit last', () => {
    const menu = trayMenu('BrickBudget', state({ pending: 0, paused: true, actions: [{ id: 'add', title: 'Add a set & price', url: `${VERCEL}/add` }] }));
    expect(menu.map((i) => (i.sep ? '-' : i.id))).toEqual(['open', '-', 'action:add', '-', 'pending', 'pause', '-', 'hide', '-', 'exit']);
    expect(menu[0]).toMatchObject({ text: 'Open BrickBudget', bold: true });
    expect(menu[2].text).toBe('Add a set && price');
    expect(menu.find((i) => i.id === 'pending')).toMatchObject({ text: 'Changes waiting for the desktop: 0', disabled: true });
    expect(menu.find((i) => i.id === 'pause')?.checked).toBe(true);
    expect(menu.find((i) => i.id === 'hide')?.text).toBe('Hide this icon until next close');
    expect(menu.at(-1)).toEqual({ id: 'exit', text: 'Exit' });
    expect(menu.filter((i) => /quit|exit/i.test(i.text ?? ''))).toHaveLength(1);
    expect(trayMenu('X', state({ pending: 4 })).find((i) => i.id === 'pending')?.disabled).toBe(false);
  });

  it('writes ASCII only to the host', () => {
    expect(asciiJson({ tip: 'Smak\u00e5l: 1 new' })).toBe('{"tip":"Smak\\u00e5l: 1 new"}');
  });

  it('words the tooltip with the app\'s own status in place of "N new", 63 characters at most', () => {
    expect(trayTip('Brick Tracker', state({ status: '57 sets in Firebase, prices 1 Dec, 04:02' }))).toBe('Brick Tracker: 57 sets in Firebase, prices 1 Dec, 04:02');
    expect(trayTip('Brick Tracker', state({ page: 2, status: 'offline', pending: 1 }))).toBe('Brick Tracker: offline, 1 changes waiting');
    const long = trayTip('Brick Tracker', state({ status: 'x'.repeat(100), paused: true }));
    expect(long.length).toBe(63);
    expect(long.endsWith('...')).toBe(true);
    expect(trayStatusText('  in sync,\n\t57 sets\u0000 ')).toBe('in sync, 57 sets');
    expect(trayStatusText('y'.repeat(500))).toHaveLength(STATUS_MAX);
  });

  it('builds an app\'s own menu in its order, Start with Windows where it names it, and Exit last whatever it names', () => {
    const actions = [{ id: 'refresh', title: 'Refresh prices now', url: `${VERCEL}/?refresh=prices` }, { id: 'settings', title: 'Settings...', url: `${VERCEL}/?open=storage` }];
    // its old `quit` token is this Exit, wherever it stood: it is accepted, places nothing, and Exit is last
    const menu = trayMenu('Brick Tracker', state({ actions, menu: ['open', 'action:refresh', 'action:settings', '-', 'autostart', '-', 'quit'] }), {}, true);
    expect(menu.map((i) => (i.sep ? '-' : i.id))).toEqual(['open', 'action:refresh', 'action:settings', '-', 'autostart', '-', 'exit']);
    expect(menu.find((i) => i.id === 'autostart')).toEqual({ id: 'autostart', text: 'Start with Windows', checked: true });
    expect(menu.at(-1)).toEqual({ id: 'exit', text: 'Exit' });
    expect(trayMenu('Brick Tracker', state({ menu: ['autostart'] })).find((i) => i.id === 'autostart')?.checked).toBe(false);
    // separators only between entries; an action it does not have, an entry named twice and the quit and exit tokens are left out
    const odd = trayMenu('X', state({ actions, menu: ['-', 'open', '-', '-', 'action:gone', 'actions', 'action:refresh', '-', 'open', 'quit', 'exit', '-'] }));
    expect(odd.map((i) => (i.sep ? '-' : i.id))).toEqual(['open', '-', 'action:refresh', 'action:settings', '-', 'exit']);
    // a token in the middle of the menu does not move Exit
    expect(trayMenu('X', state({ menu: ['open', 'quit', '-', 'pause'] })).map((i) => (i.sep ? '-' : i.id))).toEqual(['open', '-', 'pause', '-', 'exit']);
    // no menu of its own: the picked one, as before, with Exit
    expect(trayMenu('X', state()).map((i) => (i.sep ? '-' : i.id))).toEqual(['open', '-', 'pending', 'pause', '-', 'hide', '-', 'exit']);
    expect(DEFAULT_MENU).not.toContain('quit');
    expect(DEFAULT_MENU).not.toContain('exit');
    expect(DEFAULT_MENU).not.toContain('autostart');
  });

  it('shows the services\' entries only where an app\'s own menu names `services`', () => {
    const entries = { 'bt-tray': [{ id: 'check', text: 'Check' }] };
    const named = trayMenu('Brick Tracker', state({ menu: ['open', '-', 'services', '-', 'quit'] }), entries);
    expect(named.map((i) => (i.sep ? '-' : i.id))).toEqual(['open', '-', 'svc:bt-tray:check', '-', 'exit']);
    // named twice, placed once; a custom menu without it shows none (its README note)
    const twice = trayMenu('Brick Tracker', state({ menu: ['services', 'open', 'services'] }), entries);
    expect(twice.map((i) => (i.sep ? '-' : i.id))).toEqual(['svc:bt-tray:check', 'open', '-', 'exit']);
    const none = trayMenu('Brick Tracker', state({ menu: ['open', 'quit'] }), entries);
    expect(none.map((i) => (i.sep ? '-' : i.id))).toEqual(['open', '-', 'exit']);
    expect(DEFAULT_MENU).toContain('services');
  });

  it('puts the services\' entries between the quick actions and Changes waiting, ids svc:<service>:<id>, a check box with its state', () => {
    const entries: Record<string, readonly TrayEntry[]> = {
      'bt-tray': [
        { id: 'check', text: 'Check wishlist prices now' },
        { id: 'auto', text: 'Check prices automatically', checked: true },
        { sep: true },
        { id: 'quit', text: 'Quit & close', disabled: true },
      ],
      'a-first': [{ id: 'x', text: 'First', checked: false }],
    };
    const menu = trayMenu('BrickBudget', state({ actions: [{ id: 'add', title: 'Add', url: `${VERCEL}/add` }] }), entries);
    expect(menu.map((i) => (i.sep ? '-' : i.id))).toEqual([
      'open', '-', 'action:add', '-', 'svc:a-first:x', 'svc:bt-tray:check', 'svc:bt-tray:auto', '-', 'svc:bt-tray:quit', '-', 'pending', 'pause', '-', 'hide', '-', 'exit',
    ]);
    expect(menu.find((i) => i.id === 'svc:bt-tray:auto')).toEqual({ id: 'svc:bt-tray:auto', text: 'Check prices automatically', checked: true });
    expect(menu.find((i) => i.id === 'svc:a-first:x')?.checked).toBe(false);
    expect(menu.find((i) => i.id === 'svc:bt-tray:check')).toEqual({ id: 'svc:bt-tray:check', text: 'Check wishlist prices now' });
    expect(menu.find((i) => i.id === 'svc:bt-tray:quit')).toMatchObject({ text: 'Quit && close', disabled: true });
    // no services: the picked menu as it was
    expect(trayMenu('BrickBudget', state(), {}).map((i) => (i.sep ? '-' : i.id))).toEqual(['open', '-', 'pending', 'pause', '-', 'hide', '-', 'exit']);
  });

  it('puts the update entry above Exit, which stays last', () => {
    expect(trayMenu('X', state(), {}, false, { state: 'ready' }).map((i) => (i.sep ? '-' : i.id))).toEqual(['open', '-', 'pending', 'pause', '-', 'hide', '-', UPDATE_ID, '-', 'exit']);
    expect(trayMenu('X', state({ menu: ['open', 'quit'] }), {}, false, { state: 'waiting' }).map((i) => (i.sep ? '-' : i.id))).toEqual(['open', '-', UPDATE_ID, '-', 'exit']);
  });

  it('appends a service\'s status to the tooltip, still 63 characters at most', () => {
    expect(trayTip('BrickBudget', state(), 'checking wishlist prices')).toBe('BrickBudget: 0 new (none) - checking wishlist prices');
    expect(trayTip('BrickBudget', state({ page: 2 }), 'checking wishlist prices')).toBe('BrickBudget: 2 new - checking wishlist prices');
    const long = trayTip('BrickBudget', state({ page: 12, pending: 30, paused: true }), 'checking wishlist prices');
    expect(long.length).toBeLessThanOrEqual(63);
    expect(long.endsWith('...')).toBe(true);
  });
});

describe('a service\'s tray entries (checkEntries)', () => {
  it('keeps a plain item, a check box, a disabled item and a separator, trimmed', () => {
    expect(checkEntries([
      { id: 'a', text: ' A ' },
      { sep: true },
      { id: 'b', text: 'B', checked: false },
      { id: 'c', text: 'C', checked: true, disabled: true },
    ])).toEqual([{ id: 'a', text: 'A' }, { sep: true }, { id: 'b', text: 'B', checked: false }, { id: 'c', text: 'C', checked: true, disabled: true }]);
    expect(checkEntries([])).toEqual([]);
  });

  it('refuses more than 12, a bad or repeated id, a missing text, and what is not a list of objects', () => {
    expect(SERVICE_ENTRY_MAX).toBe(12);
    const many = Array.from({ length: 13 }, (_, i) => ({ id: `e${i}`, text: 'E' }));
    expect(() => checkEntries(many)).toThrow(/12 at most/);
    expect(checkEntries(many.slice(0, 12))).toHaveLength(12);
    expect(() => checkEntries([{ id: 'has space', text: 'x' }])).toThrow(/is not letters, digits/);
    expect(() => checkEntries([{ id: 'a', text: 'x' }, { id: 'a', text: 'y' }])).toThrow(/two tray entries have the id a/);
    expect(() => checkEntries([{ id: 'a', text: '  ' }])).toThrow(/has no text/);
    expect(() => checkEntries('nope')).toThrow(/a list/);
    expect(() => checkEntries([null])).toThrow(/is an object/);
  });
});

describe('the tray host', () => {
  it('is Windows\' own signed PowerShell, hidden, the script on stdin: no file, no encoded command, no policy change, no compiled code', () => {
    expect(powershellPath({ SystemRoot: 'C:\\Windows' })).toBe(path.join('C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'));
    const args = trayArgs();
    expect(args).toEqual(['-NoProfile', '-NonInteractive', '-STA', '-WindowStyle', 'Hidden', '-Command', '-']);
    // the exact list above is the policy check: nothing but these flags reaches PowerShell
    expect(args.join(' ')).not.toMatch(/EncodedCommand|remote-debugging|inspect/i);
    expect(TRAY_SCRIPT).not.toContain('\n');
    expect(TRAY_SCRIPT).not.toContain('"');
    expect(TRAY_SCRIPT).not.toMatch(/Invoke-Expression|iex |DownloadString|Net\.WebClient|Invoke-WebRequest/i);
    // only the installed Windows assemblies are loaded, by name: no compiled code, no other library
    const loaded = [...TRAY_SCRIPT.matchAll(/Add-Type\s+(\S+)\s+([\w.]+)/g)].map((m) => `${m[1]} ${m[2]}`);
    expect(loaded.sort()).toEqual([
      '-AssemblyName System.Drawing',
      '-AssemblyName System.Windows.Forms',
      '-AssemblyName UIAutomationClient',
      '-AssemblyName UIAutomationTypes',
    ]);
    expect(TRAY_SCRIPT.match(/Add-Type/g)).toHaveLength(4);
    expect(TRAY_SCRIPT).toContain('NotifyIcon');
  });

  // DK.TRAY.EXIT: the host closes what is left of an exited app's windows. Measured on this PC (2026-12-28, Chrome with a throwaway
  // profile): a window's UI Automation name is its page's title, WindowPattern.Close closes it and Chrome ends with its last window;
  // the page's own document (its URL) is empty to a UI Automation client that is not a screen reader.
  it('closes an exited app\'s windows from the host script: its own top-level Chrome windows, by name or origin, never a tabbed browser window', () => {
    const close = TRAY_SCRIPT.match(/function CloseApp\(\$j\) \{.*?Send @\{ closed = /)?.[0] ?? '';
    expect(close).toContain("ClassNameProperty, 'Chrome_WidgetWin_1'");
    expect(close).toContain('[System.Windows.Automation.WindowPattern]::Pattern).Close()');
    // a tabbed Chrome or Edge window ("<title> - Google Chrome") is skipped before anything is matched
    expect(close.indexOf("'Google Chrome'")).toBeGreaterThan(0);
    expect(close.indexOf("'Google Chrome'")).toBeLessThan(close.indexOf('.Close()'));
    expect(close).toContain('Microsoft.{0,2}Edge');
    // only a window of a chrome.exe process: an Electron desktop app (also Chrome_WidgetWin_1, often titled like its Chrome app) is not closed
    expect(close).toContain('GetProcessById([int]$w.Current.ProcessId).ProcessName');
    expect(close).toContain("if ($pn -ne 'chrome') { continue }");
    expect(close.indexOf("$pn -ne 'chrome'")).toBeLessThan(close.indexOf('.Close()'));
    // by the window's name (the tray's name or a title the page reported), as it is or before a separator; else by the page's origin
    expect(close).toContain('$nm -eq [string]$x');
    expect(close).toContain('[regex]::Escape([string]$x) + $sep');
    expect(close).toContain('GetLeftPart([System.UriPartial]::Authority)');
    expect(close).toContain('@($j.origins) -contains $o');
    // the host asks for a close, never a kill, and a failure of one window does not stop the rest
    expect(TRAY_SCRIPT).not.toMatch(/Stop-Process|\.Kill\(|taskkill|CloseMainWindow/i);
    expect(TRAY_SCRIPT).toContain('if ($j.close) { CloseApp $j.close }');
    expect(TRAY_SCRIPT).toContain('Send @{ closed = [string]$j.app; n = $n }');
  });

  it('gives the host only the environment Windows needs, none of the service\'s keys', () => {
    const env = trayEnv({ SystemRoot: 'C:\\Windows', Path: 'C:\\Windows', TEMP: 'C:\\t', GITHUB_TOKEN: 'x', DESKTOP_KIT_SERVICE_HOME: 'C:\\h', NODE_OPTIONS: '--inspect' });
    expect(Object.keys(env).sort()).toEqual(['Path', 'SystemRoot', 'TEMP']);
  });
});

describe('the tray settings', () => {
  it('reads a file without a tray as on with no app (so no icon), and drops a doubtful entry', () => {
    expect(parseSettings({ machine: { id: 'm', name: 'PC' } }).tray).toEqual({ on: true, apps: {} });
    const warnings: string[] = [];
    const s = parseSettings({
      machine: { id: 'm', name: 'PC' },
      tray: { on: false, apps: { a: { appId: APP_ID, name: 'A', color: '#3a5a40' }, b: { appId: 'not-an-id' }, c: { appId: APP_ID, icon: 'relative.ico' }, 'Bad Name': { appId: APP_ID } } },
    }, (m) => warnings.push(m));
    expect(s.tray).toEqual({ on: false, apps: { a: { appId: APP_ID, name: 'A', color: '#3a5a40' } } });
    expect(warnings.length).toBe(3);
  });

  it('is changed by the helpers, a bad app id refused', () => {
    const home = tempDir();
    setTrayApp(home, APP, { appId: APP_ID, name: 'BrickBudget' });
    setTrayOn(home, false);
    expect(loadSettings(home).tray).toEqual({ on: false, apps: { [APP]: { appId: APP_ID, name: 'BrickBudget' } } });
    expect(() => setTrayApp(home, APP, { appId: 'chrome-app' })).toThrow(/Chrome app id/);
    expect(removeTrayApp(home, APP)).toBe(true);
    expect(removeTrayApp(home, APP)).toBe(false);
  });

  it('is set from the command line', async () => {
    const home = tempDir();
    const lines: string[] = [];
    const run = (...argv: string[]) => main(argv, { env: { DESKTOP_KIT_SERVICE_HOME: home }, out: (l) => lines.push(l), err: (l) => lines.push(l) });
    expect(await run('tray', 'app', APP, APP_ID, '--name', 'BrickBudget', '--color', '#3a5a40')).toBe(0);
    expect(await run('tray', 'off')).toBe(0);
    lines.length = 0;
    expect(await run('tray', 'status')).toBe(0);
    expect(lines[0]).toMatch(/^tray: off/);
    expect(lines.join('\n')).toContain(APP_ID);
    expect(await run('tray', 'app', APP, 'nope')).toBe(1);
  });
});

describe('the tray in the service', () => {
  it('shows an icon per app while the service runs, with its count, tooltip and menu', async () => {
    const { host, f } = await startTray(trayHome());
    expect(f.spawned.length).toBe(1);
    const h = f.spawned[0];
    h.say('ready');
    expect(JSON.parse(h.written[0])).toEqual({ pid: process.pid });
    h.say('{"up":true}');
    expect(h.last()).toMatchObject({ app: APP, tip: 'BrickBudget: 0 new (none)', label: '', visible: true, letter: 'B' });
    expect(host.tray.status()).toMatchObject({ on: true, drawing: true });
  });

  it('totals the page\'s count and the services\' shares; a page report takes the shares as seen', async () => {
    let ctx: { setCount(n: number): void; addCount(n: number): void } | undefined;
    const scraper = defineService({ name: 'lt-scraper', app: APP, kind: 'local', start: (c) => { ctx = c; } });
    const home = trayHome();
    updateSettings(home, (s) => { s.services['lt-scraper'] = { on: true }; });
    const { host, f } = await startTray(home, { definitions: [scraper] });
    await until(() => !!ctx, 'the service to start');
    f.spawned[0].boot();
    ctx!.addCount(2);
    ctx!.addCount(1);
    expect(host.tray.status().apps[APP].count).toBe(3);
    expect(f.spawned[0].last()?.label).toBe('3');
    const r = await post(host.port, `/tray/${APP}`, JSON.stringify({ count: 4, pending: 2 }), { origin: VERCEL });
    expect(r).toEqual({ status: 200, json: { ok: true } });
    expect(host.tray.status().apps[APP]).toMatchObject({ count: 4, pending: 2 });
    ctx!.setCount(5);
    expect(host.tray.status().apps[APP].count).toBe(9);
    expect(f.spawned[0].last()).toMatchObject({ label: '9', tip: 'BrickBudget: 9 new, 2 changes waiting' });
    ctx!.setCount(0);
    expect(host.tray.status().apps[APP].count).toBe(4);
    // kept for the next start
    expect(readTrayState(home)[APP]).toMatchObject({ page: 4, pending: 2, services: {} });
  });

  it('labels a large count 99+', async () => {
    const { host, f } = await startTray(trayHome());
    f.spawned[0].boot();
    await post(host.port, `/tray/${APP}`, JSON.stringify({ count: 250 }));
    expect(f.spawned[0].last()?.label).toBe('99+');
  });

  it('keeps the icon while no window is open, hides it on Hide until the app\'s window closes or the count rises', async () => {
    const { host, f } = await startTray(trayHome());
    const h = f.spawned[0];
    h.boot();
    expect(h.last()?.visible).toBe(true);
    const page = await events(host.port);
    expect(page.status).toBe(200);
    await until(() => host.tray.status().apps[APP].open, 'the page to connect');
    expect(h.last()?.visible).toBe(true);
    h.say(`{"app":"${APP}","click":"hide"}`);
    expect(h.last()?.visible).toBe(false);
    expect(host.tray.status().apps[APP].hidden).toBe(true);
    // the window closes: the icon is back
    page.close();
    await until(() => !host.tray.status().apps[APP].open, 'the page to go');
    expect(h.last()?.visible).toBe(true);
    // hidden again, then a new count shows it
    h.say(`{"app":"${APP}","click":"hide"}`);
    expect(h.last()?.visible).toBe(false);
    await post(host.port, `/tray/${APP}`, JSON.stringify({ count: 1 }));
    expect(h.last()).toMatchObject({ visible: true, label: '1' });
  });

  it('opens the app by its Chrome app id on a click, a quick action in the open window or at its address', async () => {
    const { host, f } = await startTray(trayHome());
    const h = f.spawned[0];
    h.boot();
    h.say(`{"app":"${APP}","click":"open"}`);
    await until(() => f.opened.length === 1, 'the app to open');
    expect(f.opened[0]).toEqual({ appId: APP_ID });

    await post(host.port, `/tray/${APP}`, JSON.stringify({ actions: [{ id: 'add', title: 'Add a set', url: `${VERCEL}/add` }, { id: 'evil', title: 'Elsewhere', url: 'https://example.com/x' }] }), { origin: VERCEL });
    expect(h.last()?.menu.filter((i) => i.id?.startsWith('action:')).map((i) => i.id)).toEqual(['action:add']);
    h.say(`{"app":"${APP}","click":"action:add"}`);
    await until(() => f.opened.length === 2, 'the action to open');
    expect(f.opened[1]).toEqual({ appId: APP_ID, extraArgs: [`--app-launch-url-for-shortcuts-menu-item=${VERCEL}/add`] });

    const page = await events(host.port);
    await until(() => host.tray.status().apps[APP].open, 'the page to connect');
    h.say(`{"app":"${APP}","click":"action:add"}`);
    await until(() => f.opened.length === 3, 'the window to come forward');
    expect(f.opened[2]).toEqual({ appId: APP_ID });
    await until(() => page.text().includes('event: action'), 'the action event');
    expect(page.text()).toContain(`data: {"id":"add","url":"${VERCEL}/add"}`);
    page.close();

    await post(host.port, `/tray/${APP}`, JSON.stringify({ pending: 2 }));
    h.say(`{"app":"${APP}","click":"pending"}`);
    await until(() => f.opened.length === 4, 'changes waiting to open the app');
    expect(f.opened.every((o) => o.appId === APP_ID)).toBe(true);
  });

  it('pauses the app\'s timed jobs from the menu, and runs them again when unchecked', async () => {
    const home = trayHome();
    writeFileSync(path.join(home, TRAY_STATE_FILE), JSON.stringify({ apps: { [APP]: { paused: true } } }));
    let runs = 0;
    const job = defineService({ name: 'lt-daily', app: APP, kind: 'local', start: (c) => { c.daily('00:00', () => { runs++; }); } });
    updateSettings(home, (s) => { s.services['lt-daily'] = { on: true }; });
    const { host, f } = await startTray(home, { definitions: [job], now: () => new Date(2026, 10, 29, 9, 0) });
    f.spawned[0].boot();
    expect(host.tray.paused(APP)).toBe(true);
    expect(f.spawned[0].last()?.menu.find((i) => i.id === 'pause')?.checked).toBe(true);
    expect(f.spawned[0].last()?.tip).toContain('(timed jobs paused)');
    await wait(200);
    expect(runs).toBe(0);
    f.spawned[0].say(`{"app":"${APP}","click":"pause"}`);
    expect(host.tray.paused(APP)).toBe(false);
    await until(() => runs === 1, 'the daily job to run after the pause');
  });

  it('skips the retry of a failed daily job while the app is paused, and makes it once when unpaused (DK.SERVICE.DAILY-RETRY)', async () => {
    const home = trayHome();
    const clock = { at: new Date(2026, 11, 24, 4, 0).getTime() };
    const at = (h: number, m = 0) => new Date(2026, 11, 24, h, m).getTime();
    let runs = 0;
    const job = defineService({
      name: 'lt-daily', app: APP, kind: 'local',
      start: (c) => { c.daily('04:00', () => { runs++; if (runs === 1) throw new Error('quota (429)'); }); },
    });
    updateSettings(home, (s) => { s.services['lt-daily'] = { on: true }; });
    const { host, f } = await startTray(home, { definitions: [job], now: () => new Date(clock.at) });
    f.spawned[0].boot();
    // the first run fails: the day is not marked, the retry waits for 04:15
    await until(() => runs === 1, 'the first run');
    const dataDir = path.join(home, 'data', 'lt-daily');
    await until(() => existsSync(path.join(dataDir, '.daily-retry.json')), 'the failure to be recorded');
    expect(existsSync(path.join(dataDir, '.daily.json'))).toBe(false);
    // paused from the menu, then the backoff passes: no retry while paused
    f.spawned[0].say(`{"app":"${APP}","click":"pause"}`);
    expect(host.tray.paused(APP)).toBe(true);
    clock.at = at(6, 0);
    await wait(250);
    expect(runs).toBe(1);
    expect(existsSync(path.join(dataDir, '.daily.json'))).toBe(false);
    // unpaused: the retry runs once, succeeds, and the day is marked
    f.spawned[0].say(`{"app":"${APP}","click":"pause"}`);
    expect(host.tray.paused(APP)).toBe(false);
    await until(() => runs === 2, 'the retry after the pause');
    await until(() => existsSync(path.join(dataDir, '.daily.json')), 'the day to be marked');
    expect(JSON.parse(readFileSync(path.join(dataDir, '.daily.json'), 'utf8'))).toEqual({ 'daily-0400': '2026-12-24' });
    await wait(250);
    expect(runs).toBe(2);
  });

  it('answers 404 for an app without a tray icon, 400 for a body that is not a report', async () => {
    const { host } = await startTray(trayHome());
    expect((await post(host.port, '/tray/other-app', '{"count":1}')).status).toBe(404);
    expect((await post(host.port, `/tray/${APP}`, '{"count":-1}')).status).toBe(400);
    expect((await post(host.port, `/tray/${APP}`, 'not json')).status).toBe(400);
    expect((await post(host.port, `/tray/${APP}`, '[1]')).status).toBe(400);
    expect((await post(host.port, `/tray/${APP}`, '{"count":1}', { origin: 'https://evil.example' })).status).toBe(403);
    expect((await events(host.port, 'other-app')).status).toBe(404);
  });

  it('draws no tray with the switch off, and follows the switch on a reload', async () => {
    const home = trayHome();
    setTrayOn(home, false);
    const { host, f } = await startTray(home);
    expect(f.spawned.length).toBe(0);
    expect((await post(host.port, `/tray/${APP}`, '{"count":1}')).status).toBe(404);
    setTrayOn(home, true);
    await host.reload();
    expect(f.spawned.length).toBe(1);
    f.spawned[0].boot();
    setTrayOn(home, false);
    await host.reload();
    expect(f.spawned[0].messages().at(-1)).toEqual({ exit: true });
    expect(f.spawned[0].ended).toBe(true);
    expect(host.tray.status().drawing).toBe(false);
  });

  it('draws no tray without an app, off Windows, or when the host is started with tray: false', async () => {
    const a = await startTray(tempDir());
    expect(a.f.spawned.length).toBe(0);
    const b = await startTray(trayHome(), { tray: { spawn: () => { throw new Error('not called'); }, platform: 'linux' } });
    expect(b.host.tray.status().drawing).toBe(false);
    expect(b.log.lines.some((l) => /Windows only/.test(l))).toBe(true);
    const c = await startHost(trayHome(), { tray: false });
    expect(c.host.tray.status().on).toBe(false);
  });

  it('keeps the tray when pwa-kit cannot be loaded, and says so once', async () => {
    const f = fakes();
    const { log } = await startHost(trayHome(), { tray: { spawn: f.spawn, importModule: () => Promise.reject(new Error('Cannot find package')), platform: 'win32' } });
    const h = f.spawned[0];
    h.boot();
    h.say(`{"app":"${APP}","click":"open"}`);
    h.say(`{"app":"${APP}","click":"open"}`);
    await until(() => log.lines.some((l) => /could not open lego-tracker: pwa-kit\/browser does not load/.test(l)), 'the warning');
    await wait(20);
    expect(log.lines.filter((l) => /does not load/.test(l)).length).toBe(1);
    expect(h.ended).toBe(false);
  });

  it('starts a host that ended again, three times, then gives up until a reload; a host that cannot start is logged', async () => {
    const { host, log, f } = await startTray(trayHome());
    for (let i = 0; i < 4; i++) {
      await until(() => f.spawned.length === i + 1, `start ${i + 1}`);
      f.spawned[i].exit(1, 'boom');
    }
    await wait(50);
    expect(f.spawned.length).toBe(4);
    expect(log.lines.some((l) => /ended .* 4 times; no tray until the service is reloaded/.test(l))).toBe(true);
    await host.reload();
    expect(f.spawned.length).toBe(5);

    const broken = await startHost(trayHome(), { tray: { spawn: () => { throw new Error('powershell.exe is not there'); }, platform: 'win32' } });
    expect(broken.log.lines.some((l) => /could not start the tray host: .*powershell\.exe is not there/.test(l))).toBe(true);
    expect(broken.host.tray.status().drawing).toBe(false);
  });

  it('takes an app\'s own status and menu from its report, keeps them for the next start, and refuses a bad one', async () => {
    const home = trayHome('Brick Tracker');
    const { auto } = fakeAutostart();
    const { host, f } = await startTrayWith(home, auto);
    const h = f.spawned[0];
    h.boot();
    const actions = [{ id: 'refresh', title: 'Refresh prices now', url: `${VERCEL}/?refresh=prices` }, { id: 'settings', title: 'Settings...', url: `${VERCEL}/?open=storage` }];
    const r = await post(host.port, `/tray/${APP}`, JSON.stringify({ count: 0, actions, status: '57 sets in Firebase, prices 1 Dec, 04:02', menu: BRICK_MENU }), { origin: VERCEL });
    expect(r).toEqual({ status: 200, json: { ok: true } });
    expect(h.last()?.tip).toBe('Brick Tracker: 57 sets in Firebase, prices 1 Dec, 04:02');
    // the app's own `quit` token is the Exit entry (DK.TRAY.EXIT); the menu as reported is kept as it was
    expect(h.last()?.menu.map((i) => (i.sep ? '-' : i.id))).toEqual([...BRICK_MENU.slice(0, -1), 'exit']);
    expect(readTrayState(home)[APP]).toMatchObject({ status: '57 sets in Firebase, prices 1 Dec, 04:02', menu: BRICK_MENU });
    expect((await post(host.port, `/tray/${APP}`, JSON.stringify({ menu: ['open', 'reboot'] }), { origin: VERCEL })).status).toBe(400);
    expect((await post(host.port, `/tray/${APP}`, JSON.stringify({ menu: 'open' }), { origin: VERCEL })).status).toBe(400);
    expect((await post(host.port, `/tray/${APP}`, JSON.stringify({ menu: Array(17).fill('-') }), { origin: VERCEL })).status).toBe(400);
    expect((await post(host.port, `/tray/${APP}`, JSON.stringify({ status: 5 }), { origin: VERCEL })).status).toBe(400);
    // a report without them leaves them as they are
    await post(host.port, `/tray/${APP}`, JSON.stringify({ count: 0 }), { origin: VERCEL });
    expect(h.last()?.tip).toBe('Brick Tracker: 57 sets in Firebase, prices 1 Dec, 04:02');
    // an empty status and an empty menu give the app the tray's own again
    await post(host.port, `/tray/${APP}`, JSON.stringify({ status: '', menu: [] }), { origin: VERCEL });
    expect(h.last()?.tip).toBe('Brick Tracker: 0 new (none)');
    expect(h.last()?.menu.map((i) => (i.sep ? '-' : i.id))).toEqual(['open', '-', 'action:refresh', 'action:settings', '-', 'pending', 'pause', '-', 'hide', '-', 'exit']);
  });

  it('shows and sets the service\'s start at sign-in from Start with Windows, on every icon that has it', async () => {
    const home = trayHome('Brick Tracker');
    setTrayApp(home, 'smakmal', { appId: 'bcdefghijklmnopabcdefghijklmnopa', name: 'SmakMal' });
    const a = fakeAutostart(false);
    const { host, log, f } = await startTrayWith(home, a.auto);
    const h = f.spawned[0];
    h.boot();
    await post(host.port, `/tray/${APP}`, JSON.stringify({ menu: BRICK_MENU }), { origin: VERCEL });
    await post(host.port, '/tray/smakmal', JSON.stringify({ menu: ['open', 'autostart'] }), { origin: VERCEL });
    const checked = (app: string) => h.last(app)?.menu.find((i) => i.id === 'autostart')?.checked;
    expect(checked(APP)).toBe(false);
    h.say(`{"app":"${APP}","click":"autostart"}`);
    await until(() => a.sets.length === 1, 'the shortcut to be written');
    expect(a.sets).toEqual([true]);
    expect(checked(APP)).toBe(true);
    expect(checked('smakmal')).toBe(true);
    expect(log.lines.some((l) => /start with Windows on/.test(l))).toBe(true);
    h.say('{"app":"smakmal","click":"autostart"}');
    await until(() => a.sets.length === 2, 'the shortcut to be removed');
    expect(a.sets).toEqual([true, false]);
    expect(checked(APP)).toBe(false);
    // a failure is logged and the check box stays as it was
    a.failing();
    h.say(`{"app":"${APP}","click":"autostart"}`);
    await until(() => log.lines.some((l) => /could not change Start with Windows: .*powershell\.exe is not there/.test(l)), 'the failure');
    expect(checked(APP)).toBe(false);
    // an app whose menu does not have it cannot set it
    await post(host.port, `/tray/${APP}`, JSON.stringify({ menu: [] }), { origin: VERCEL });
    const before = a.sets.length;
    h.say(`{"app":"${APP}","click":"autostart"}`);
    await wait(30);
    expect(a.sets.length).toBe(before);
  });

  // DK.TRAY.EXIT: the user, 2026-12-28: "the chrome apps should have an exit (close) option that truly closes them, not just to the tray"
  it('exits an app from its Exit entry, on the default menu and on its own: its pages are told to close, the icon is removed, a window opening brings it back', async () => {
    const home = trayHome('Brick Tracker');
    const { host, log, f } = await startTrayWith(home, fakeAutostart().auto);
    const h = f.spawned[0];
    h.boot();
    expect(h.last()?.menu.at(-1)).toEqual({ id: 'exit', text: 'Exit' });
    await post(host.port, `/tray/${APP}`, JSON.stringify({ menu: BRICK_MENU }), { origin: VERCEL });
    expect(h.last()?.menu.at(-1)).toEqual({ id: 'exit', text: 'Exit' });
    expect(h.last()?.menu.filter((i) => i.id === 'exit' || i.id === 'quit')).toHaveLength(1);
    const page = await events(host.port);
    await until(() => host.tray.status().apps[APP].open, 'the page to connect');
    const drawn = h.views().length;

    h.say(`{"app":"${APP}","click":"exit"}`);
    await until(() => page.text().includes('event: exit'), 'the exit event');
    // the event's name and payload, and the old action event for a page built before it
    expect(page.text()).toContain(`event: exit\ndata: {"app":"${APP}"}\n\n`);
    expect(page.text()).toContain('event: action\ndata: {"id":"quit"}\n\n');
    // the icon is removed (not kept with "(quit)"), the jobs are held, the state is kept; the page's stream is not ended
    expect(host.tray.status().apps[APP]).toMatchObject({ exited: true, hidden: false, open: true });
    expect(host.tray.exited(APP)).toBe(true);
    expect(host.tray.held(APP)).toBe(true);
    expect(host.tray.view(APP)).toBeUndefined();
    expect(h.messages().filter((m) => m.remove !== undefined)).toEqual([{ remove: APP }]);
    expect(h.views().length).toBe(drawn);
    expect(f.opened).toEqual([]);
    expect(readTrayState(home)[APP]).toMatchObject({ exited: true, origins: [VERCEL] });
    expect(log.lines.some((l) => /lego-tracker: exited by its tray menu/.test(l))).toBe(true);

    // the host closes what is left of the app's windows: at least twice, up to CLOSE_PASSES while a page's stream is open
    await until(() => h.messages().filter((m) => m.close !== undefined).length === CLOSE_PASSES, 'the host to close the windows');
    expect(h.messages().find((m) => m.close !== undefined)).toEqual({ close: { app: APP, names: ['Brick Tracker'], origins: [VERCEL] } });
    await until(() => log.lines.some((l) => /still open after Exit; it stays exited/.test(l)), 'the warning');
    expect(h.messages().filter((m) => m.close !== undefined)).toHaveLength(CLOSE_PASSES);
    h.say(`{"closed":"${APP}","n":2}`);
    await until(() => log.lines.some((l) => /the tray host closed 2 windows of it/.test(l)), 'the host\'s answer in the log');
    expect(host.tray.exited(APP)).toBe(true);

    // a click that was on its way when the icon went does nothing, not even Open
    h.say(`{"app":"${APP}","click":"open"}`);
    h.say(`{"app":"${APP}","click":"exit"}`);
    await wait(40);
    expect(f.opened).toEqual([]);
    expect(h.messages().filter((m) => m.remove !== undefined)).toHaveLength(1);

    // a window of the app opening (a new stream) ends the exit: the icon is drawn again as at a normal start
    const again = await events(host.port);
    await until(() => !host.tray.exited(APP), 'the app to run again');
    expect(h.views().length).toBe(drawn + 1);
    expect(h.last()).toMatchObject({ visible: true, tip: 'Brick Tracker: 0 new (none)' });
    expect(h.last()?.menu.at(-1)).toEqual({ id: 'exit', text: 'Exit' });
    expect(host.tray.held(APP)).toBe(false);
    expect(readTrayState(home)[APP].exited).toBe(false);
    page.close();
    again.close();
  });

  it('closes the app\'s windows twice at least and stops there when no page is open, and takes the old `quit` click for Exit on a menu that never had it', async () => {
    const home = trayHome('Brick Tracker');
    const { host, log, f } = await startTrayWith(home, fakeAutostart().auto);
    const h = f.spawned[0];
    h.boot();
    h.say(`{"app":"${APP}","click":"quit"}`);
    await until(() => host.tray.exited(APP), 'the app to exit');
    await until(() => h.messages().filter((m) => m.close !== undefined).length === 2, 'two passes');
    await wait(120);
    expect(h.messages().filter((m) => m.close !== undefined)).toEqual(Array(2).fill({ close: { app: APP, names: ['Brick Tracker'], origins: [] } }));
    expect(log.lines.some((l) => /still open/.test(l))).toBe(false);
    // no icon, no balloon, and nothing but a window of the app brings it back: not a report, not a quick action
    host.tray.notify(APP, 'Prices', 'checked');
    expect(h.messages().some((m) => m.notify !== undefined)).toBe(false);
    const sets = h.messages().filter((m) => m.set !== undefined).length;
    expect((await post(host.port, `/tray/${APP}`, JSON.stringify({ count: 2 }), { origin: VERCEL })).status).toBe(200);
    await wait(30);
    expect(host.tray.exited(APP)).toBe(true);
    expect(h.messages().filter((m) => m.set !== undefined)).toHaveLength(sets);
    // the count it reported while exited is there when it comes back
    const page = await events(host.port);
    await until(() => !host.tray.exited(APP), 'the app to run again');
    expect(h.last()).toMatchObject({ label: '2', tip: 'Brick Tracker: 2 new' });
    page.close();
  });

  it('stops closing windows once a window of the app opens again, and when the tray stops', async () => {
    const { host, f } = await startTrayWith(trayHome('Brick Tracker'), fakeAutostart().auto);
    const h = f.spawned[0];
    h.boot();
    h.say(`{"app":"${APP}","click":"exit"}`);
    await until(() => h.messages().filter((m) => m.close !== undefined).length === 1, 'the first pass');
    const page = await events(host.port);
    await until(() => !host.tray.exited(APP), 'the app to run again');
    await wait(120);
    expect(h.messages().filter((m) => m.close !== undefined)).toHaveLength(1);
    page.close();
    h.say(`{"app":"${APP}","click":"exit"}`);
    await until(() => host.tray.exited(APP), 'the app to exit again');
    await host.tray.stop();
    const sent = h.written.length;
    await wait(120);
    expect(h.written.length).toBe(sent);
  });

  // DK.TRAY.EXIT.BT-SHEET-ON-EXIT: BrickBudget's Electron app held its close for a copy to the Google Sheet (15 s at most); the Chrome
  // app's page does the same on the Exit event and says so in its report (`exiting`), so the host does not close its window under the copy
  describe('a page that is saving before its window closes (DK.TRAY.EXIT.BT-SHEET-ON-EXIT)', () => {
    const closes = (h: FakeHost) => h.messages().filter((m) => m.close !== undefined).length;
    /** The tray with short waits: the first pass 120 ms after the click (the page's note is in long before), the longest wait 400 ms, the first pass 25 ms after the page is done. */
    async function startHolding(home: string, exitWaitMs = 400) {
      const f = fakes();
      const { host, log } = await startHost(home, { autostart: fakeAutostart().auto, tray: { ...trayOptions(f), closeDelayMs: 120, exitWaitMs, exitDoneMs: 25 } });
      const h = f.spawned[0];
      h.boot();
      return { host, log, f, h };
    }
    const note = (port: number, exiting: unknown) => post(port, `/tray/${APP}`, JSON.stringify({ exiting }), { origin: VERCEL });

    it('holds the first close pass while the page says it is saving, and follows shortly after the page says it is done', async () => {
      const home = trayHome('Brick Tracker');
      const { host, log, h } = await startHolding(home);
      const page = await events(host.port);
      await until(() => host.tray.status().apps[APP].open, 'the page to connect');
      h.say(`{"app":"${APP}","click":"exit"}`);
      await until(() => page.text().includes('event: exit'), 'the exit event');
      expect(await note(host.port, true)).toEqual({ status: 200, json: { ok: true } });
      // well past the 30 ms the passes would have been: nothing was closed under the page's save
      await wait(150);
      expect(closes(h)).toBe(0);
      expect(host.tray.exited(APP)).toBe(true);
      expect(log.lines.some((l) => /lego-tracker: its page is saving before its window closes/.test(l))).toBe(true);
      const t = Date.now();
      expect(await note(host.port, false)).toEqual({ status: 200, json: { ok: true } });
      await until(() => closes(h) >= 1, 'the first pass after the page was done');
      expect(Date.now() - t).toBeLessThan(300); // exitDoneMs (25 ms) after the note, not the longest wait
      expect(log.lines.some((l) => /its page is done saving/.test(l))).toBe(true);
      // the passes go on as they always did (a page's stream is open)
      await until(() => closes(h) === CLOSE_PASSES, 'the rest of the passes');
      page.close();
    });

    it('closes anyway when the page is still saving after exitWaitMs (the 15 s ceiling), and warns', async () => {
      const { host, log, h } = await startHolding(trayHome('Brick Tracker'), 250);
      const page = await events(host.port);
      await until(() => host.tray.status().apps[APP].open, 'the page to connect');
      const t = Date.now();
      h.say(`{"app":"${APP}","click":"exit"}`);
      await until(() => host.tray.exited(APP), 'the app to exit');
      await note(host.port, true);
      await wait(150);
      expect(closes(h)).toBe(0);
      await until(() => closes(h) >= 1, 'the first pass at the ceiling');
      const waited = Date.now() - t;
      expect(waited).toBeGreaterThanOrEqual(230);
      expect(waited).toBeLessThan(600);
      expect(log.lines.some((l) => /lego-tracker: its page was still saving 250 ms after Exit; its windows are closed anyway/.test(l))).toBe(true);
      page.close();
    });

    it('closes the window when the page\'s stream ends while it was saving (the window went by itself)', async () => {
      const { host, h } = await startHolding(trayHome('Brick Tracker'));
      const page = await events(host.port);
      await until(() => host.tray.status().apps[APP].open, 'the page to connect');
      h.say(`{"app":"${APP}","click":"exit"}`);
      await until(() => page.text().includes('event: exit'), 'the exit event');
      await note(host.port, true);
      await wait(100);
      expect(closes(h)).toBe(0);
      page.close();
      await until(() => closes(h) >= 1, 'the pass once the page is gone');
    });

    it('keeps the timing of a page that sends no note, and hears no note while the app has not exited', async () => {
      const { host, h } = await startHolding(trayHome('Brick Tracker'));
      // a note before any Exit is taken and forgotten: it holds nothing later
      const views = h.views().length;
      expect(await note(host.port, true)).toEqual({ status: 200, json: { ok: true } });
      // the note alone keeps and draws nothing (it is no count, status or menu)
      expect(h.views().length).toBe(views);
      const t = Date.now();
      h.say(`{"app":"${APP}","click":"exit"}`);
      await until(() => host.tray.exited(APP), 'the app to exit');
      await until(() => closes(h) >= 1, 'the first pass at the usual time');
      expect(Date.now() - t).toBeLessThan(300);
    });

    it('refuses an `exiting` that is not true or false, and a note that comes with other fields is still a report', async () => {
      const { host, h } = await startHolding(trayHome('Brick Tracker'));
      expect((await note(host.port, 'yes')).status).toBe(400);
      expect((await note(host.port, 1)).status).toBe(400);
      const r = await post(host.port, `/tray/${APP}`, JSON.stringify({ count: 3, exiting: false }), { origin: VERCEL });
      expect(r).toEqual({ status: 200, json: { ok: true } });
      expect(host.tray.status().apps[APP].count).toBe(3);
      expect(h.last()).toMatchObject({ label: '3' });
    });

    it('a wait ends with the exit: the app coming back, or a second Exit, is not held by the first one\'s note', async () => {
      const { host, h } = await startHolding(trayHome('Brick Tracker'));
      const first = await events(host.port);
      await until(() => host.tray.status().apps[APP].open, 'the page to connect');
      h.say(`{"app":"${APP}","click":"exit"}`);
      await until(() => first.text().includes('event: exit'), 'the exit event');
      await note(host.port, true);
      // a window opening ends the exit, and with it the page's note
      const second = await events(host.port);
      await until(() => !host.tray.exited(APP), 'the app to run again');
      h.say(`{"app":"${APP}","click":"exit"}`);
      await until(() => host.tray.exited(APP), 'the app to exit again');
      await until(() => closes(h) >= 1, 'the first pass, not held by the earlier note');
      first.close();
      second.close();
    });
  });

  it('keeps an app exited across a restart of the service: no icon drawn, `tray status` names it, a window of it opening brings it back', async () => {
    const home = trayHome('Brick Tracker');
    setTrayApp(home, 'smakmal', { appId: 'bcdefghijklmnopabcdefghijklmnopa', name: 'SmakMal' });
    const first = await startTray(home);
    first.f.spawned[0].boot();
    first.f.spawned[0].say(`{"app":"${APP}","click":"exit"}`);
    await until(() => first.host.tray.exited(APP), 'the app to exit');
    await first.host.stop();

    const lines: string[] = [];
    expect(await main(['tray', 'status'], { env: { DESKTOP_KIT_SERVICE_HOME: home }, out: (l) => lines.push(l), err: (l) => lines.push(l) })).toBe(0);
    expect(lines.find((l) => l.includes(APP))).toMatch(/exited \(no icon, no timed jobs, until a window of it opens\)/);
    expect(lines.find((l) => l.includes('smakmal'))).not.toMatch(/exited/);

    const second = await startTray(home);
    const h = second.f.spawned[0];
    h.boot();
    expect(second.host.tray.exited(APP)).toBe(true);
    expect(h.views(APP)).toEqual([]);
    expect(h.views('smakmal')).toHaveLength(1);
    const page = await events(second.host.port);
    await until(() => !second.host.tray.exited(APP), 'the app to run again');
    expect(h.views(APP)).toHaveLength(1);
    page.close();
  });

  it('reads a tray.json from before Exit with `quit: true` as an exited app', () => {
    const home = trayHome();
    writeFileSync(path.join(home, TRAY_STATE_FILE), JSON.stringify({ apps: { [APP]: { quit: true, origins: [VERCEL, 'not a url', 'ftp://x.test', `${VERCEL}/path`] } } }));
    expect(readTrayState(home)[APP]).toMatchObject({ exited: true, origins: [VERCEL] });
    expect(readTrayState(home)[APP]).not.toHaveProperty('quit');
  });

  it('keeps the page origins it sees (the newest last, 4 at most) so the app\'s windows can be found by them', async () => {
    const home = trayHome();
    for (const o of ['https://a.example', 'https://b.example', 'https://c.example', 'https://d.example']) addOrigin(home, o);
    const { host } = await startTray(home);
    for (const o of ['https://a.example', 'https://b.example', 'https://c.example', 'https://d.example', VERCEL, 'https://b.example']) {
      expect((await post(host.port, `/tray/${APP}`, JSON.stringify({ count: 0 }), { origin: o })).status).toBe(200);
    }
    expect(readTrayState(home)[APP].origins).toEqual(['https://c.example', 'https://d.example', VERCEL, 'https://b.example']);
    // a request without an origin (the CLI, a script) adds none
    await post(host.port, `/tray/${APP}`, JSON.stringify({ count: 1 }));
    expect(readTrayState(home)[APP].origins).toHaveLength(MAX_ORIGINS);
  });

  it('keeps the window titles a page reports (newest last, 4 at most) and sends them to the host with the tray\'s name, to close the windows by', async () => {
    const home = trayHome('Brick Tracker');
    const { host, f } = await startTray(home);
    const h = f.spawned[0];
    h.boot();
    const report = (body: unknown) => post(host.port, `/tray/${APP}`, JSON.stringify(body), { origin: VERCEL });
    expect((await report({ count: 0, title: 'Brick Tracker - Deals' })).status).toBe(200);
    expect(readTrayState(home)[APP].titles).toEqual(['Brick Tracker - Deals']);
    // a title that is not a text is refused and changes nothing; a blank one is ignored; control characters and long ones are cleaned
    expect((await report({ title: 5 })).status).toBe(400);
    expect((await report({ title: '   ' })).status).toBe(200);
    expect((await report({ title: 'Wish\tlist\n  page' })).status).toBe(200);
    expect((await report({ title: 'x'.repeat(200) })).status).toBe(200);
    expect(readTrayState(home)[APP].titles).toEqual(['Brick Tracker - Deals', 'Wish list page', 'x'.repeat(WINDOW_TITLE_MAX)]);
    for (const t of ['One', 'Two', 'Brick Tracker - Deals']) await report({ title: t });
    // a title seen again moves to the end
    expect(readTrayState(home)[APP].titles).toEqual(['x'.repeat(WINDOW_TITLE_MAX), 'One', 'Two', 'Brick Tracker - Deals']);
    expect(readTrayState(home)[APP].titles).toHaveLength(MAX_TITLES);
    // an exit sends the tray's name first, then the titles, each once
    h.say(`{"app":"${APP}","click":"exit"}`);
    await until(() => h.messages().some((m) => m.close !== undefined), 'the first pass');
    const names = (h.messages().find((m) => m.close !== undefined) as { close: { names: string[] } }).close.names;
    expect(names[0]).toBe('Brick Tracker');
    expect(names).toEqual([...new Set(names)]);
    expect(names).toContain('Brick Tracker - Deals');
    expect(names).toHaveLength(1 + MAX_TITLES);
  });

  it('puts the services\' entries on an app\'s own menu where it names `services`, and ends it with Exit whatever it names', async () => {
    const home = trayHome('Brick Tracker');
    updateSettings(home, (s) => { s.services['bt-tray'] = { on: true }; });
    const def = defineService({ name: 'bt-tray', app: APP, kind: 'local', start: (c) => { c.tray.setEntries([{ id: 'check', text: 'Check wishlist prices now' }]); } });
    const f = fakes();
    const { host } = await startHost(home, { definitions: [def], autostart: fakeAutostart().auto, tray: trayOptions(f) });
    const h = f.spawned[0];
    h.boot();
    const ids = () => (h.last()?.menu ?? []).map((i) => (i.sep ? '-' : i.id));
    await until(() => ids().includes('svc:bt-tray:check'), 'the service\'s entry');
    await post(host.port, `/tray/${APP}`, JSON.stringify({ menu: ['open', '-', 'services', '-', 'autostart', 'quit'] }), { origin: VERCEL });
    expect(ids()).toEqual(['open', '-', 'svc:bt-tray:check', '-', 'autostart', '-', 'exit']);
    h.say(`{"app":"${APP}","click":"exit"}`);
    await until(() => host.tray.exited(APP), 'the app to exit');
    expect(host.tray.view(APP)).toBeUndefined();
  });

  it('ends the host and the pages\' streams when the service stops', async () => {
    const { host, f } = await startTray(trayHome());
    f.spawned[0].boot();
    const page = await events(host.port);
    await until(() => host.tray.status().apps[APP].open, 'the page to connect');
    await host.stop();
    expect(f.spawned[0].messages().at(-1)).toEqual({ exit: true });
    expect(f.spawned[0].ended).toBe(true);
    page.close();
  });
});

// CHROME.BT.TRAY-MENU: a service's own entries on its app's menu (ctx.tray), its balloon, status, window events and exit (DK.TRAY.EXIT).
describe('a service on the tray menu', () => {
  const SVC = 'bt-tray';
  const clickLine = (id: string, app = APP): string => JSON.stringify({ app, click: id });

  /** The service is started and the tray's host spawned, not yet up (call boot()). */
  async function startSvc(setup: (c: ServiceContext) => void = () => undefined, o: Partial<ServiceHostOptions> = {}, home = trayHome()) {
    updateSettings(home, (s) => { s.services[SVC] = { on: true }; });
    const box: { ctx?: ServiceContext } = {};
    const def = defineService({ name: SVC, app: APP, kind: 'local', start: (c) => { box.ctx = c; setup(c); } });
    const r = await startTray(home, { definitions: [def], ...o });
    await until(() => !!box.ctx, 'the service to start');
    return { ...r, home, ctx: box.ctx!, h: r.f.spawned[0] };
  }
  const svcIds = (v: TrayView | undefined): (string | undefined)[] => (v?.menu ?? []).filter((i) => i.id?.startsWith('svc:')).map((i) => i.id);

  it('puts its entries on the icon\'s menu and routes a click to its one handler, with the entry\'s own id', async () => {
    const clicks: string[] = [];
    const { h, ctx } = await startSvc((c) => {
      c.tray.setEntries([{ id: 'check', text: 'Check wishlist prices now' }, { id: 'auto', text: 'Check prices automatically', checked: true }]);
      c.tray.onClick((id) => { clicks.push(id); });
    });
    h.boot();
    expect(svcIds(h.last())).toEqual(['svc:bt-tray:check', 'svc:bt-tray:auto']);
    expect(h.last()?.menu.find((i) => i.id === 'svc:bt-tray:auto')?.checked).toBe(true);
    h.say(clickLine('svc:bt-tray:check'));
    await until(() => clicks.length === 1, 'the click');
    h.say(clickLine('svc:bt-tray:auto'));
    await until(() => clicks.length === 2, 'the second click');
    // an id the service did not set, another service, and a malformed id reach nobody
    for (const id of ['svc:bt-tray:nope', 'svc:other:check', 'svc:bt-tray', 'svc::check', 'svc:']) h.say(clickLine(id));
    await wait(40);
    expect(clicks).toEqual(['check', 'auto']);
    // the menu does not toggle a check box: the service sets its entries again
    ctx.tray.setEntries([{ id: 'check', text: 'Check wishlist prices now' }, { id: 'auto', text: 'Check prices automatically', checked: false }]);
    expect(h.last()?.menu.find((i) => i.id === 'svc:bt-tray:auto')?.checked).toBe(false);
    // the same entries again send nothing more to the host
    const sent = h.written.length;
    ctx.tray.setEntries([{ id: 'check', text: 'Check wishlist prices now' }, { id: 'auto', text: 'Check prices automatically', checked: false }]);
    expect(h.written.length).toBe(sent);
  });

  it('logs a click handler that fails, and keeps the menu', async () => {
    const { h, log } = await startSvc((c) => {
      c.tray.setEntries([{ id: 'check', text: 'Check' }]);
      c.tray.onClick(() => { throw new Error('boom'); });
    });
    h.boot();
    h.say(clickLine('svc:bt-tray:check'));
    await until(() => log.lines.some((l) => /the tray entry check failed/.test(l)), 'the log line');
    expect(svcIds(h.last())).toEqual(['svc:bt-tray:check']);
  });

  it('refuses entries that are too many or wrong, and keeps the ones it had', async () => {
    const { h, ctx } = await startSvc((c) => { c.tray.setEntries([{ id: 'a', text: 'A' }]); });
    h.boot();
    expect(() => ctx.tray.setEntries(Array.from({ length: 13 }, (_, i) => ({ id: `e${i}`, text: 'E' })))).toThrow(/12 at most/);
    expect(() => ctx.tray.setEntries([{ id: 'a', text: 'A' }, { id: 'a', text: 'B' }])).toThrow(/two tray entries/);
    expect(svcIds(h.last())).toEqual(['svc:bt-tray:a']);
    ctx.tray.setEntries([]);
    expect(svcIds(h.last())).toEqual([]);
  });

  it('shows a status in the tooltip and takes it away again', async () => {
    const { h, ctx } = await startSvc();
    h.boot();
    ctx.tray.setStatus('checking wishlist prices');
    expect(h.last()?.tip).toBe('BrickBudget: 0 new (none) - checking wishlist prices');
    ctx.tray.setStatus(undefined);
    expect(h.last()?.tip).toBe('BrickBudget: 0 new (none)');
    ctx.tray.setStatus('  ');
    expect(h.last()?.tip).toBe('BrickBudget: 0 new (none)');
  });

  it('sends a balloon from the app\'s icon as a notify line, and only while the icon is drawn', async () => {
    const { h, ctx } = await startSvc();
    ctx.tray.notify('BrickBudget', 'before the host is up');
    expect(h.written).toEqual([]);
    h.boot();
    ctx.tray.notify('BrickBudget', 'Another PC checks the prices (Köln)');
    expect(h.messages().at(-1)).toEqual({ notify: { app: APP, title: 'BrickBudget', text: 'Another PC checks the prices (Köln)' } });
    expect(h.written.at(-1)).not.toMatch(/[^\x20-\x7e]/);
    ctx.tray.notify('', 'x'.repeat(400));
    const n = (h.messages().at(-1) as { notify: { title: string; text: string } }).notify;
    expect(n.title).toBe('BrickBudget');
    expect(n.text.length).toBe(255);
    expect(n.text.endsWith('...')).toBe(true);
  });

  // Skinner, blocking: NotifyIcon.ShowBalloonTip throws on an empty text, the tick's catch ends the host's thread, every app's icon goes
  // and one of TRAY_RESTARTS is used up. A blank text sends no balloon, and the host script skips one as a second guard.
  it('sends no balloon for an empty or blank text, keeps the host running, and still sends a normal one', async () => {
    const { h, f, ctx, log } = await startSvc();
    h.boot();
    const sent = h.written.length;
    ctx.tray.notify('BrickBudget', '');
    ctx.tray.notify('BrickBudget', '   ');
    ctx.tray.notify('BrickBudget', ' \t\r\n ');
    ctx.tray.notify('', '');
    expect(h.written.length).toBe(sent);
    expect(h.messages().some((m) => m.notify !== undefined)).toBe(false);
    expect(log.lines.some((l) => /no balloon sent: its text is empty/.test(l))).toBe(true);
    // the host is not ended, killed or started again
    await wait(60);
    expect(h.ended).toBe(false);
    expect(h.killed).toBe(false);
    expect(h.exited).toBe(false);
    expect(f.spawned.length).toBe(1);
    // a normal balloon still goes out, and so does one whose text has spaces around it
    ctx.tray.notify('BrickBudget', 'Prices checked');
    expect(h.messages().at(-1)).toEqual({ notify: { app: APP, title: 'BrickBudget', text: 'Prices checked' } });
    ctx.tray.notify('BrickBudget', '  padded  ');
    expect(h.messages().at(-1)).toEqual({ notify: { app: APP, title: 'BrickBudget', text: 'padded' } });
    expect(h.written.length).toBe(sent + 2);
  });

  it('skips a blank balloon in the host script too, so a bad line never ends the host thread', () => {
    const balloon = TRAY_SCRIPT.match(/function Balloon\(\$j\) \{.*?ShowBalloonTip\(/)?.[0] ?? '';
    expect(balloon).toContain('[string]::IsNullOrWhiteSpace([string]$j.text)');
    // the guard comes before the call that throws
    expect(balloon.indexOf('IsNullOrWhiteSpace')).toBeGreaterThan(0);
    expect(balloon.indexOf('IsNullOrWhiteSpace')).toBeLessThan(balloon.indexOf('ShowBalloonTip'));
    expect(balloon).toMatch(/IsNullOrWhiteSpace\(\[string\]\$j\.text\)\) \{ return \}/);
  });

  it('tells the window events: the first window opens, the last one closes; stopping the service tells nobody', async () => {
    const seen: boolean[] = [];
    const { host, ctx } = await startSvc((c) => { c.tray.onWindow((open) => { seen.push(open); }); });
    expect(ctx.tray.windowOpen()).toBe(false);
    const a = await events(host.port);
    const b = await events(host.port);
    await until(() => seen.length === 1, 'the first window');
    expect(seen).toEqual([true]);
    expect(ctx.tray.windowOpen()).toBe(true);
    a.close();
    await wait(60);
    expect(seen).toEqual([true]);
    b.close();
    await until(() => seen.length === 2, 'the last window to close');
    expect(seen).toEqual([true, false]);
    expect(ctx.tray.windowOpen()).toBe(false);
    const c = await events(host.port);
    await until(() => seen.length === 3, 'a window again');
    await host.stop();
    c.close();
    await wait(40);
    expect(seen).toEqual([true, false, true]);
  });

  // DK.TRAY.EXIT: ctx.tray.exit() is the menu's Exit, and ctx.tray.quit() (the name before it) is the same
  it('exits the app from a service (ctx.tray.exit): its icon is removed, its service stops, the exit is kept across a restart', async () => {
    let starts = 0;
    const { host, h, ctx, home } = await startSvc((c) => { starts++; c.tray.setEntries([{ id: 'check', text: 'Check' }]); });
    h.boot();
    expect(svcIds(h.last())).toEqual(['svc:bt-tray:check']);
    expect(host.stateOf(SVC)).toBe('running');
    ctx.tray.exit();
    expect(host.tray.exited(APP)).toBe(true);
    expect(host.tray.held(APP)).toBe(true);
    expect(host.tray.status().apps[APP].exited).toBe(true);
    expect(host.tray.view(APP)).toBeUndefined();
    expect(h.messages().filter((m) => m.remove !== undefined)).toEqual([{ remove: APP }]);
    expect(readTrayState(home)[APP].exited).toBe(true);
    await until(() => host.stateOf(SVC) === 'exited', 'the service to stop with its app');
    // another exit, by either name, changes nothing: the service is gone, and so is its context
    const sent = h.written.length;
    ctx.tray.exit();
    ctx.tray.quit();
    expect(h.written.length).toBe(sent);
    await host.stop();

    // the service started again: the exit stands, no icon is drawn and the service is not started
    const def = defineService({ name: SVC, app: APP, kind: 'local', start: () => { starts++; } });
    const again = await startTray(home, { definitions: [def] });
    again.f.spawned[0].boot();
    await until(() => again.host.stateOf(SVC) === 'exited', 'the service to wait for its app');
    expect(again.host.tray.exited(APP)).toBe(true);
    expect(again.host.tray.status().apps[APP].exited).toBe(true);
    expect(again.f.spawned[0].views()).toEqual([]);
    expect(starts).toBe(1);
  });

  it('holds the app\'s timed jobs and service while it has exited, and runs them once a window of it opens', async () => {
    const home = trayHome();
    writeFileSync(path.join(home, TRAY_STATE_FILE), JSON.stringify({ apps: { [APP]: { exited: true, linked: true } } }));
    updateSettings(home, (s) => { s.services[SVC] = { on: true }; });
    let runs = 0;
    let starts = 0;
    const def = defineService({
      name: SVC, app: APP, kind: 'local',
      start: (c) => { starts++; c.tray.setEntries([{ id: 'check', text: 'Check' }]); c.daily('00:00', () => { runs++; }); },
    });
    const { host, f } = await startTray(home, { definitions: [def], now: () => new Date(2026, 10, 29, 9, 0) });
    const h = f.spawned[0];
    h.boot();
    await until(() => host.stateOf(SVC) === 'exited', 'the service to wait for its app');
    await wait(200);
    expect(starts).toBe(0);
    expect(runs).toBe(0);
    expect(h.views()).toEqual([]);
    // the icon's menu is gone: a click that was on its way, even Open, does nothing
    h.say(clickLine('open'));
    await wait(40);
    expect(f.opened).toEqual([]);
    // a window of the app opening: the icon, the service and its jobs come back as at a normal start
    const page = await events(host.port);
    await until(() => host.stateOf(SVC) === 'running', 'the service to start again');
    expect(host.tray.exited(APP)).toBe(false);
    expect(host.tray.held(APP)).toBe(false);
    expect(starts).toBe(1);
    expect(svcIds(h.last())).toEqual(['svc:bt-tray:check']);
    expect(readTrayState(home)[APP].exited).toBe(false);
    await until(() => runs === 1, 'the daily job to run after the exit');
    page.close();
  });

  it('stays exited until a window of the app opens: a click on its way, a report, Pause or Hide do not bring it back', async () => {
    const { host, f, h, ctx } = await startSvc((c) => { c.tray.setEntries([{ id: 'check', text: 'Check' }]); });
    h.boot();
    const report = JSON.stringify({ pending: 1, actions: [{ id: 'add', title: 'Add', url: `${VERCEL}/add` }] });
    await post(host.port, `/tray/${APP}`, report, { origin: VERCEL });
    ctx.tray.exit();
    expect(host.tray.exited(APP)).toBe(true);
    for (const id of ['open', 'pending', 'action:add', 'pause', 'hide', 'autostart', 'svc:bt-tray:check']) h.say(clickLine(id));
    expect((await post(host.port, `/tray/${APP}`, report, { origin: VERCEL })).status).toBe(200);
    await wait(60);
    expect(f.opened).toEqual([]);
    expect(host.tray.exited(APP)).toBe(true);
    expect(host.tray.status().apps[APP]).toMatchObject({ exited: true, paused: false, hidden: false });
    // a window of the app opening does
    const page = await events(host.port);
    await until(() => !host.tray.exited(APP), 'a window to end the exit');
    await until(() => svcIds(h.last()).length === 1, 'the service to set its entries again');
    expect(svcIds(h.last())).toEqual(['svc:bt-tray:check']);
    expect(host.tray.status().apps[APP]).toMatchObject({ exited: false, pending: 1 });
    page.close();
  });

  it('ignores a click on a service\'s entry while the app has exited', async () => {
    const clicks: string[] = [];
    const { h, ctx } = await startSvc((c) => {
      c.tray.setEntries([{ id: 'check', text: 'Check' }]);
      c.tray.onClick((id) => { clicks.push(id); });
    });
    h.boot();
    ctx.tray.exit();
    h.say(clickLine('svc:bt-tray:check'));
    await wait(40);
    expect(clicks).toEqual([]);
  });

  it('takes its entries, status, handlers and window events away when it stops, and its calls then do nothing', async () => {
    const clicks: string[] = [];
    const seen: boolean[] = [];
    const { host, h, ctx, home } = await startSvc((c) => {
      c.tray.setEntries([{ id: 'check', text: 'Check' }]);
      c.tray.setStatus('checking');
      c.tray.onClick((id) => { clicks.push(id); });
      c.tray.onWindow((open) => { seen.push(open); });
    });
    h.boot();
    expect(svcIds(h.last())).toEqual(['svc:bt-tray:check']);
    expect(h.last()?.tip).toContain('checking');
    updateSettings(home, (s) => { s.services[SVC] = { on: false }; });
    await host.reload();
    expect(svcIds(h.last())).toEqual([]);
    expect(h.last()?.tip).toBe('BrickBudget: 0 new (none)');
    const sent = h.written.length;
    ctx.tray.setEntries([{ id: 'late', text: 'Late' }]);
    ctx.tray.setStatus('late');
    ctx.tray.notify('Late', 'late');
    ctx.tray.exit();
    expect(h.written.length).toBe(sent);
    expect(host.tray.exited(APP)).toBe(false);
    h.say(clickLine('svc:bt-tray:check'));
    const page = await events(host.port);
    await until(() => host.tray.status().apps[APP].open, 'the page to connect');
    page.close();
    await wait(40);
    expect(clicks).toEqual([]);
    expect(seen).toEqual([]);
    // started again, it has a fresh menu
    updateSettings(home, (s) => { s.services[SVC] = { on: true }; });
    await host.reload();
    await until(() => svcIds(h.last()).length === 1, 'the service to set its entries again');
  });

  it('does nothing on an app the tray does not name, without throwing', async () => {
    const home = tempDir();
    updateSettings(home, (s) => { s.services[SVC] = { on: true }; });
    const box: { ctx?: ServiceContext } = {};
    const def = defineService({ name: SVC, app: 'other-app', kind: 'local', start: (c) => { box.ctx = c; } });
    const { host, f } = await startTray(home, { definitions: [def] });
    await until(() => !!box.ctx, 'the service to start');
    const t = box.ctx!.tray;
    t.setEntries([{ id: 'a', text: 'A' }]);
    t.setStatus('x');
    t.notify('x', 'y');
    t.exit();
    t.quit();
    expect(t.windowOpen()).toBe(false);
    expect(host.tray.exited('other-app')).toBe(false);
    expect(host.tray.held('other-app')).toBe(false);
    expect(f.spawned.length).toBe(0);
    expect(() => t.setEntries([{ id: 'bad id', text: 'x' }])).toThrow();
  });

  it('switches start at sign-in through the host\'s autostart, never the Startup folder in a case', async () => {
    const { ctx } = await startSvc();
    expect(ctx.tray.autostart.get()).toBe(false);
    expect(() => ctx.tray.autostart.set(true)).toThrow(/no autostart/);

    let on = false;
    const calls: boolean[] = [];
    const autostart: AutostartControl = { get: () => on, set: (v) => { on = v; calls.push(v); } };
    const b = await startSvc(undefined, { autostart }, trayHome());
    expect(b.ctx.tray.autostart.get()).toBe(false);
    await b.ctx.tray.autostart.set(true);
    expect(b.ctx.tray.autostart.get()).toBe(true);
    await b.ctx.tray.autostart.set(false);
    expect(calls).toEqual([true, false]);
  });

  it('gives the app\'s services one shared folder and the host\'s own address', async () => {
    const home = trayHome();
    updateSettings(home, (s) => { s.services[SVC] = { on: true }; s.services['bt-other'] = { on: true }; });
    const boxes: Record<string, ServiceContext> = {};
    const defs = [SVC, 'bt-other'].map((name) => defineService({ name, app: APP, kind: 'local', start: (c) => { boxes[name] = c; } }));
    const { host } = await startTray(home, { definitions: defs });
    await until(() => Object.keys(boxes).length === 2, 'both services to start');
    const a = boxes[SVC];
    expect(a.appDataDir).toBe(path.join(home, 'apps', APP));
    expect(boxes['bt-other'].appDataDir).toBe(a.appDataDir);
    expect(a.appDataDir).not.toBe(a.dataDir);
    expect(existsSync(a.appDataDir)).toBe(true);
    expect(a.hostUrl).toBe(`http://127.0.0.1:${host.port}`);
  });
});

// DK.TRAY.EXIT.UNLINKED: an exited app comes back only by a page's stream connecting, so an app whose page never opens
// one (Rawe Ceek, before its page had connectService) must not be offered Exit, and one stranded that way is returned.
describe('Exit only for an app whose page has linked (DK.TRAY.EXIT.UNLINKED)', () => {
  const clickLine = (id: string, app = APP): string => JSON.stringify({ app, click: id });
  const ids = (v: TrayView | undefined): (string | undefined)[] => (v?.menu ?? []).map((i) => (i.sep ? '-' : i.id));
  const run = (args: string[], home: string) => {
    const lines: string[] = [];
    return main(args, { env: { DESKTOP_KIT_SERVICE_HOME: home }, out: (l) => lines.push(l), err: (l) => lines.push(l) }).then((code) => ({ code, lines }));
  };

  it('leaves Exit off the menu of an app whose page has never linked, a greyed note in its place (DK.TRAY.EXIT.GONE), with no stray separator, on every kind of menu', () => {
    const unlinked = state({ linked: false });
    expect(ids(trayView(APP, { appId: APP_ID }, unlinked, false))).toEqual(['open', '-', 'pending', 'pause', '-', 'hide', '-', EXIT_WAIT_ID]);
    expect(trayMenu('X', state({ linked: undefined })).some((i) => i.id === 'exit')).toBe(false);
    // the note is greyed (a click does nothing), says what brings Exit, and is never the Exit entry
    expect(trayMenu('X', unlinked).at(-1)).toEqual({ id: 'exit-wait', text: 'Exit (open its window once first)', disabled: true });
    expect(EXIT_WAIT_ID).not.toBe(exitEntry().id);
    expect(trayMenu('X', state({ linked: undefined })).at(-1)).toEqual(exitWaitEntry());
    // an app's own menu, its old quit token, and one that names nothing else
    expect(ids({ menu: trayMenu('X', state({ linked: false, menu: ['open', '-', 'autostart', 'quit'] }), {}, false) } as TrayView)).toEqual(['open', '-', 'autostart', '-', EXIT_WAIT_ID]);
    expect(ids({ menu: trayMenu('X', state({ linked: false, menu: ['quit'] })) } as TrayView)).toEqual([EXIT_WAIT_ID]);
    // an update note stays above the Exit note, which is last
    expect(ids({ menu: trayMenu('X', state({ linked: false }), {}, false, { state: 'ready' }) } as TrayView)).toEqual(['open', '-', 'pending', 'pause', '-', 'hide', '-', UPDATE_ID, '-', EXIT_WAIT_ID]);
    // once linked it is as it was: a separator and Exit, last
    expect(ids({ menu: trayMenu('X', state({ linked: true })) } as TrayView)).toEqual(['open', '-', 'pending', 'pause', '-', 'hide', '-', 'exit']);
  });

  it('keeps the link when a page first opens its stream: Exit appears on the menu, tray.json holds it, and it stays after the stream and the service end', async () => {
    const home = trayHome('Brick Tracker', false);
    const { host, log, f } = await startTray(home);
    const h = f.spawned[0];
    h.boot();
    expect(ids(h.last())).not.toContain('exit');
    expect(host.tray.status().apps[APP]).toMatchObject({ linked: false, exited: false });
    // a report from a page that has no stream is not a link
    expect((await post(host.port, `/tray/${APP}`, JSON.stringify({ count: 1 }), { origin: VERCEL })).status).toBe(200);
    expect(ids(h.last())).not.toContain('exit');
    expect(readTrayState(home)[APP].linked).toBeUndefined();
    const page = await events(host.port);
    await until(() => ids(h.last()).includes('exit'), 'Exit on the menu');
    expect(ids(h.last()).at(-1)).toBe('exit');
    expect(host.tray.status().apps[APP]).toMatchObject({ linked: true, open: true });
    expect(readTrayState(home)[APP].linked).toBe(true);
    expect(log.lines.filter((l) => /opened its event stream for the first time/.test(l))).toHaveLength(1);
    // the page going away does not take it back, a second stream does not say it again, and a restart keeps it
    page.close();
    await until(() => !host.tray.status().apps[APP].open, 'the page to go');
    expect(host.tray.status().apps[APP].linked).toBe(true);
    const second = await events(host.port);
    await until(() => host.tray.status().apps[APP].open, 'the second page');
    second.close();
    expect(log.lines.filter((l) => /for the first time/.test(l))).toHaveLength(1);
    await host.stop();
    const again = await startTray(home);
    again.f.spawned[0].boot();
    expect(again.host.tray.status().apps[APP].linked).toBe(true);
    expect(ids(again.f.spawned[0].last())).toContain('exit');
  });

  it('does not exit an app whose page has never linked: the click, the old quit click and ctx.tray.exit() change nothing and are logged', async () => {
    const home = trayHome('Rawe Ceek', false);
    updateSettings(home, (s) => { s.services['rc-svc'] = { on: true }; });
    const box: { ctx?: ServiceContext } = {};
    let starts = 0;
    const def = defineService({ name: 'rc-svc', app: APP, kind: 'local', start: (c) => { starts++; box.ctx = c; } });
    const { host, log, f } = await startTray(home, { definitions: [def] });
    const h = f.spawned[0];
    h.boot();
    await until(() => !!box.ctx, 'the service to start');
    const sent = h.written.length;
    h.say(clickLine('exit'));
    h.say(clickLine('quit'));
    box.ctx!.tray.exit();
    box.ctx!.tray.quit();
    await wait(80);
    expect(host.tray.exited(APP)).toBe(false);
    expect(host.tray.held(APP)).toBe(false);
    expect(h.written.length).toBe(sent);
    expect(h.messages().filter((m) => m.remove !== undefined || m.close !== undefined)).toEqual([]);
    expect(host.stateOf('rc-svc')).toBe('running');
    expect(starts).toBe(1);
    expect(readTrayState(home)[APP]?.exited ?? false).toBe(false);
    expect(log.lines.filter((l) => /lego-tracker: not exited \(.*\): no page of it has ever opened its event stream/.test(l)).length).toBe(4);
  });

  it('returns an exited app whose page never linked when the service starts, and keeps an exited app whose page has', async () => {
    const home = trayHome('Brick Tracker', false);
    setTrayApp(home, 'smakmal', { appId: 'bcdefghijklmnopabcdefghijklmnopa', name: 'SmakMal' });
    // a state written before the link was kept: both exited, only smakmal's page ever linked
    writeFileSync(path.join(home, TRAY_STATE_FILE), JSON.stringify({ apps: { [APP]: { exited: true, page: 4 }, smakmal: { exited: true, linked: true } } }));
    updateSettings(home, (s) => { s.services['rc-svc'] = { on: true }; });
    let starts = 0;
    const def = defineService({ name: 'rc-svc', app: APP, kind: 'local', start: () => { starts++; } });
    const { host, log, f } = await startTray(home, { definitions: [def] });
    const h = f.spawned[0];
    h.boot();
    await until(() => host.stateOf('rc-svc') === 'running', 'the service of the returned app');
    expect(starts).toBe(1);
    expect(host.tray.exited(APP)).toBe(false);
    expect(h.last()).toMatchObject({ visible: true, label: '4' });
    expect(ids(h.last())).not.toContain('exit');
    expect(readTrayState(home)[APP]).toMatchObject({ exited: false, page: 4 });
    expect(log.lines.some((l) => /lego-tracker: running again \(it had exited, but no page of it has ever opened its event stream/.test(l))).toBe(true);
    // the one that linked stays exited
    expect(host.tray.exited('smakmal')).toBe(true);
    expect(h.views('smakmal')).toEqual([]);
    expect(readTrayState(home).smakmal).toMatchObject({ exited: true, linked: true });
  });

  it('shows in `tray status` an app that never linked, exited or not, and names how it comes back', async () => {
    const home = trayHome('Brick Tracker', false);
    setTrayApp(home, 'smakmal', { appId: 'bcdefghijklmnopabcdefghijklmnopa', name: 'SmakMal' });
    expect((await run(['tray', 'status'], home)).lines.filter((l) => l.includes(APP) || l.includes('smakmal'))).toEqual([
      expect.stringMatching(/lego-tracker .*nothing reported yet \(no Exit until a page of it opens its stream\)/),
      expect.stringMatching(/smakmal .*nothing reported yet \(no Exit until a page of it opens its stream\)/),
    ]);
    writeFileSync(path.join(home, TRAY_STATE_FILE), JSON.stringify({ apps: { [APP]: { exited: true }, smakmal: { exited: true, linked: true } } }));
    const lines = (await run(['tray', 'status'], home)).lines;
    expect(lines.find((l) => l.includes(APP))).toMatch(/exited, but no page of it has ever linked: it runs again when the service starts, or now with "tray unexit lego-tracker"/);
    expect(lines.find((l) => l.includes('smakmal'))).toMatch(/exited \(no icon, no timed jobs, until a window of it opens\)/);
  });

  it('runs `tray unexit <app>` against a running service: the icon, the jobs and the service come back without a window opening', async () => {
    const home = trayHome('Brick Tracker');
    const { host, log, f } = await startTray(home);
    const h = f.spawned[0];
    h.boot();
    h.say(clickLine('exit'));
    await until(() => host.tray.exited(APP), 'the app to exit');
    expect(h.last()).toBeDefined();
    const drawn = h.views().length;
    const r = await run(['tray', 'unexit', APP], home);
    expect(r).toEqual({ code: 0, lines: [`${APP} runs again: its icon, timed jobs and services are back`] });
    expect(host.tray.exited(APP)).toBe(false);
    expect(h.views().length).toBe(drawn + 1);
    expect(readTrayState(home)[APP].exited).toBe(false);
    expect(log.lines.some((l) => /lego-tracker: running again \(tray unexit\)/.test(l))).toBe(true);
    // an app that had not exited, one the tray does not name, and a missing name
    expect((await run(['tray', 'unexit', APP], home)).lines).toEqual([`${APP} had not exited`]);
    const bad = await run(['tray', 'unexit', 'nope'], home);
    expect(bad.code).toBe(1);
    expect(bad.lines.join('\n')).toMatch(/nope is not on the tray/);
    expect((await run(['tray', 'unexit'], home)).code).toBe(2);
  });

  it('runs `tray unexit <app>` with no service running: tray.json is changed and the next start runs the app, other fields and apps untouched', async () => {
    const home = trayHome('Brick Tracker');
    setTrayApp(home, 'smakmal', { appId: 'bcdefghijklmnopabcdefghijklmnopa', name: 'SmakMal' });
    writeFileSync(path.join(home, TRAY_STATE_FILE), JSON.stringify({ apps: { [APP]: { exited: true, linked: true, page: 3, status: 'ok' }, smakmal: { quit: true, linked: true } } }));
    const r = await run(['tray', 'unexit', APP], home);
    expect(r).toEqual({ code: 0, lines: [`${APP} is not exited any more; it runs when the service starts`] });
    expect(readTrayState(home)[APP]).toMatchObject({ exited: false, linked: true, page: 3, status: 'ok' });
    expect(readTrayState(home).smakmal.exited).toBe(true);
    expect((await run(['tray', 'unexit', 'smakmal'], home)).lines).toEqual(['smakmal is not exited any more; it runs when the service starts']);
    const file = JSON.parse(readFileSync(path.join(home, TRAY_STATE_FILE), 'utf8')) as { apps: Record<string, Record<string, unknown>> };
    expect(file.apps.smakmal).not.toHaveProperty('quit');
    expect((await run(['tray', 'unexit', 'smakmal'], home)).lines).toEqual(['smakmal had not exited']);
    const { host, f } = await startTray(home);
    f.spawned[0].boot();
    expect(host.tray.exited(APP)).toBe(false);
    expect(f.spawned[0].views(APP)).toHaveLength(1);
  });

  it('fails `tray unexit <app>` with no service running when tray.json is corrupt: exit code 1 and an error line, the file untouched, never "had not exited"', async () => {
    const home = trayHome('Brick Tracker');
    const file = path.join(home, TRAY_STATE_FILE);
    for (const text of ['{ "apps": { "lego-tracker": { "exited": tru', 'null', '[]']) {
      writeFileSync(file, text);
      const r = await run(['tray', 'unexit', APP], home);
      expect(r.code).toBe(1);
      expect(r.lines).toHaveLength(1);
      expect(r.lines[0]).toMatch(/^desktop-kit-service: could not end the exit of lego-tracker in .*tray\.json, lego-tracker is still exited \(/);
      expect(r.lines.join('\n')).not.toMatch(/had not exited/);
      expect(readFileSync(file, 'utf8')).toBe(text);
    }
  });

  it('fails `tray unexit <app>` with no service running when tray.json cannot be written: exit code 1 and an error line, the exit still on file', async () => {
    const home = trayHome('Brick Tracker');
    const file = path.join(home, TRAY_STATE_FILE);
    const before = JSON.stringify({ apps: { [APP]: { exited: true, linked: true } } });
    writeFileSync(file, before);
    // EIO is not one of the codes the atomic write retries (EPERM, EBUSY and EACCES are), so this stays fast
    const rename = vi.spyOn(fs, 'renameSync').mockImplementation(() => { throw Object.assign(new Error('EIO: i/o error, rename'), { code: 'EIO' }); });
    try {
      const r = await run(['tray', 'unexit', APP], home);
      expect(r.code).toBe(1);
      expect(r.lines).toHaveLength(1);
      expect(r.lines[0]).toMatch(/could not end the exit of lego-tracker .*lego-tracker is still exited \(EIO: i\/o error, rename\)/);
      expect(r.lines.join('\n')).not.toMatch(/had not exited/);
    } finally {
      rename.mockRestore();
    }
    expect(readFileSync(file, 'utf8')).toBe(before);
    expect(readTrayState(home)[APP].exited).toBe(true);
  });

  it('still says "had not exited", with code 0, for `tray unexit <app>` when tray.json is missing, the app is not in it, or it had not exited', async () => {
    const home = trayHome('Brick Tracker');
    const file = path.join(home, TRAY_STATE_FILE);
    rmSync(file, { force: true });
    expect(await run(['tray', 'unexit', APP], home)).toEqual({ code: 0, lines: [`${APP} had not exited`] });
    writeFileSync(file, JSON.stringify({ apps: { smakmal: { exited: true } } }));
    expect(await run(['tray', 'unexit', APP], home)).toEqual({ code: 0, lines: [`${APP} had not exited`] });
    writeFileSync(file, JSON.stringify({ apps: { [APP]: { exited: false } } }));
    expect(await run(['tray', 'unexit', APP], home)).toEqual({ code: 0, lines: [`${APP} had not exited`] });
  });

  it('gives a page that links its way back: Exit, then a window opening, then Exit again', async () => {
    const { host, f } = await startTray(trayHome('Brick Tracker', false));
    const h = f.spawned[0];
    h.boot();
    h.say(clickLine('exit'));
    await wait(60);
    expect(host.tray.exited(APP)).toBe(false);
    const page = await events(host.port);
    await until(() => ids(h.last()).includes('exit'), 'Exit on the menu');
    h.say(clickLine('exit'));
    await until(() => host.tray.exited(APP), 'the app to exit');
    const again = await events(host.port);
    await until(() => !host.tray.exited(APP), 'the app to run again');
    page.close();
    again.close();
  });
});

// DK.TRAY.EXIT.GONE: the user, 2026-12-29: "the exit button from the chrome apps has vanished, it was there yesterday". Brick Tracker's
// deployed page opens /tray/bricktracker/events, the tray's key for it is `lego-tracker` (name "Brick Tracker"): its page had never
// linked, so DK.TRAY.EXIT.UNLINKED took its Exit away. A page may name its app by the key or by the app's tray name.
describe('a page names its app by the tray name (DK.TRAY.EXIT.GONE)', () => {
  const ids = (v: TrayView | undefined): (string | undefined)[] => (v?.menu ?? []).map((i) => (i.sep ? '-' : i.id));
  const NAMED = /lego-tracker: a page names it "bricktracker" \(the tray's key for it is "lego-tracker"\)/;

  it('compares names as a person writes them: case, spaces, dashes and accents do not count', () => {
    expect(appWord('Brick Tracker')).toBe('bricktracker');
    expect(appWord('brick-tracker')).toBe('bricktracker');
    expect(appWord('BrickTracker')).toBe('bricktracker');
    expect(appWord('SmakMål')).toBe('smakmal');
    expect(appWord('Rawe  Ceek!')).toBe('raweceek');
    expect(appWord('---')).toBe('');
  });

  it('links an app whose page says `bricktracker`: its stream and report are the app\'s, Exit appears, the name is logged once', async () => {
    const home = trayHome('Brick Tracker', false);
    const { host, log, f } = await startTray(home);
    const h = f.spawned[0];
    h.boot();
    expect(ids(h.last()).at(-1)).toBe('exit-wait');
    // a report under the page's name counts for the app and records the page's origin
    const r = await post(host.port, '/tray/bricktracker', JSON.stringify({ count: 3 }), { origin: VERCEL });
    expect(r.status).toBe(200);
    await until(() => h.last()?.label === '3', 'the count on the icon');
    expect(host.tray.status().apps[APP]).toMatchObject({ count: 3, linked: false });
    // its stream is the app's: the link is made, Exit takes the note's place, tray.json holds it under the key
    const page = await events(host.port, 'bricktracker');
    expect(page.status).toBe(200);
    await until(() => ids(h.last()).includes('exit'), 'Exit on the menu');
    expect(ids(h.last())).not.toContain('exit-wait');
    expect(ids(h.last()).at(-1)).toBe('exit');
    expect(host.tray.status().apps[APP]).toMatchObject({ linked: true, open: true });
    expect(Object.keys(host.tray.status().apps)).toEqual([APP]);
    expect(readTrayState(home)[APP]).toMatchObject({ linked: true, origins: [VERCEL] });
    expect(Object.keys(readTrayState(home))).toEqual([APP]);
    // the quick-action events of the app reach this page, and Exit tells it to close
    h.say(JSON.stringify({ app: APP, click: 'exit' }));
    await until(() => page.text().includes('event: exit'), 'the exit event');
    expect(page.text()).toContain(`event: exit\ndata: {"app":"${APP}"}\n\n`);
    await until(() => host.tray.exited(APP), 'the app to exit');
    // a window opening under that name brings it back
    const again = await events(host.port, 'bricktracker');
    await until(() => !host.tray.exited(APP), 'the app to run again');
    page.close();
    again.close();
    // said once for the name, however many pages use it, and it points at the key
    expect(log.lines.filter((l) => NAMED.test(l))).toHaveLength(1);
    expect(log.lines.filter((l) => /for the first time/.test(l))).toHaveLength(1);
  });

  it('answers the app\'s own key as before, says nothing about it, and prefers the key to a name that fits another app', async () => {
    const home = trayHome('Brick Tracker', false);
    // `bricktracker` is a key of its own here, so a page naming it is that app and never `lego-tracker` named "Brick Tracker"
    setTrayApp(home, 'bricktracker', { appId: 'bcdefghijklmnopabcdefghijklmnopa', name: 'Other Bricks' });
    const { host, log } = await startTray(home);
    expect(host.tray.resolve(APP)).toBe(APP);
    expect(host.tray.resolve('bricktracker')).toBe('bricktracker');
    const page = await events(host.port, 'bricktracker');
    expect(page.status).toBe(200);
    await until(() => host.tray.status().apps.bricktracker.linked === true, 'the page to link its own app');
    expect(host.tray.status().apps[APP]).toMatchObject({ linked: false, open: false });
    page.close();
    const own = await events(host.port, APP);
    await until(() => host.tray.status().apps[APP].linked === true, 'the app to link');
    own.close();
    expect(log.lines.some((l) => /a page names it/.test(l))).toBe(false);
  });

  it('answers 404 for a name that fits two apps or none, and never makes a link or a state entry for it', async () => {
    const home = trayHome('Brick Tracker', false);
    setTrayApp(home, 'brick-two', { appId: 'bcdefghijklmnopabcdefghijklmnopa', name: 'Brick  Tracker' });
    const { host, log } = await startTray(home);
    // two apps are "Brick Tracker": the page cannot say which
    expect(host.tray.resolve('bricktracker')).toBeUndefined();
    expect((await post(host.port, '/tray/bricktracker', '{"count":1}', { origin: VERCEL })).status).toBe(404);
    expect((await events(host.port, 'bricktracker')).status).toBe(404);
    // a name that is no app's, a word of nothing, and a name that is not a route name
    for (const name of ['other-app', 'brick', '---', 'brick.tracker']) {
      expect(host.tray.resolve(name)).toBeUndefined();
      expect((await post(host.port, `/tray/${name}`, '{"count":1}', { origin: VERCEL })).status).toBe(404);
      expect((await events(host.port, name)).status).toBe(404);
    }
    expect(Object.values(host.tray.status().apps).map((a) => a.linked)).toEqual([false, false]);
    expect(readTrayState(home)[APP]?.linked).toBeUndefined();
    expect(log.lines.some((l) => /a page names it/.test(l))).toBe(false);
  });

  it('answers 404 for every name while the tray is off', async () => {
    const home = trayHome('Brick Tracker', false);
    setTrayOn(home, false);
    const { host } = await startTray(home);
    expect(host.tray.resolve(APP)).toBeUndefined();
    expect(host.tray.resolve('bricktracker')).toBeUndefined();
    expect((await events(host.port, 'bricktracker')).status).toBe(404);
  });
});

// DK.TRAY.ICON-FOLLOWS: the host draws a face once per key and keeps it, so an icon file that Chrome wrote again under the
// same path (an app installed again) stayed the old picture on the tray until the service restarted. The view now carries the
// file's stamp (modified time and size), the host's face key has it, and the running tray looks at the file now and then.
describe('the tray follows an icon file that is written again', () => {
  /** An icon file in a folder of its own; `write` makes it newer (mtime pushed on, as a rewrite a moment later would be). */
  function iconFile(name = 'App.ico') {
    const file = path.join(tempDir(), name);
    let n = 0;
    const write = (body: string): void => {
      writeFileSync(file, body);
      n += 5;
      const t = new Date(Date.now() + n * 1000);
      fs.utimesSync(file, t, t);
    };
    write('one');
    return { file, write };
  }

  function iconHome(file: string): string {
    const home = tempDir();
    setTrayApp(home, APP, { appId: APP_ID, name: 'BrickBudget', icon: file });
    addOrigin(home, VERCEL);
    writeFileSync(path.join(home, TRAY_STATE_FILE), JSON.stringify({ apps: { [APP]: { linked: true } } }));
    return home;
  }

  it('stamps a file by its modified time and size; none for a file that is not there or not a file', () => {
    const { file, write } = iconFile();
    const a = iconStamp(file);
    expect(a).toMatch(/^\d+-3$/);
    expect(iconStamp(file)).toBe(a);
    write('one!');
    expect(iconStamp(file)).not.toBe(a);
    expect(iconStamp(path.join(path.dirname(file), 'nope.ico'))).toBeUndefined();
    expect(iconStamp(path.dirname(file))).toBeUndefined();
    expect(iconStamp(undefined)).toBeUndefined();
    expect(iconStamp('')).toBeUndefined();
  });

  it('has the stamp in the view (not in the pure trayView), and none for an app without an icon file', async () => {
    const { file } = iconFile();
    const { host, f } = await startTray(iconHome(file));
    f.spawned[0].boot();
    expect(f.spawned[0].last()?.icon).toBe(file);
    expect(f.spawned[0].last()?.stamp).toBe(iconStamp(file));
    expect(trayView(APP, { appId: APP_ID, icon: file }, { page: 0, services: {}, pending: 0, actions: [], paused: false, exited: false }, false).stamp).toBeUndefined();
    host.tray.configure({ on: true, apps: { [APP]: { appId: APP_ID, name: 'BrickBudget' } } });
    expect(f.spawned[0].last()?.stamp).toBeUndefined();
  });

  it('sends the icon again when the file is written again, and sends nothing while it is the same', async () => {
    const { file, write } = iconFile();
    const f = fakes();
    await startHost(iconHome(file), { tray: { ...trayOptions(f), iconCheckMs: 20 } });
    const h = f.spawned[0];
    h.boot();
    expect(h.views()).toHaveLength(1);
    const first = h.last()!.stamp;
    expect(first).toBeDefined();
    await wait(120);
    expect(h.views()).toHaveLength(1);
    write('a new picture, longer');
    await until(() => h.views().length === 2, 'the icon to be sent again');
    expect(h.last()?.stamp).toBe(iconStamp(file));
    expect(h.last()?.stamp).not.toBe(first);
    await wait(120);
    expect(h.views()).toHaveLength(2);
  });

  it('draws a file that was not there at first once it is, and the tile again when it goes', async () => {
    const dir = tempDir();
    const file = path.join(dir, 'Later.ico');
    const f = fakes();
    await startHost(iconHome(file), { tray: { ...trayOptions(f), iconCheckMs: 20 } });
    const h = f.spawned[0];
    h.boot();
    expect(h.last()?.stamp).toBeUndefined();
    writeFileSync(file, 'ico');
    await until(() => h.last()?.stamp !== undefined, 'the file to be seen');
    expect(h.last()?.stamp).toBe(iconStamp(file));
    rmSync(file);
    await until(() => h.last()?.stamp === undefined, 'the file to be missed');
    expect(h.last()?.icon).toBe(file);
  });

  it('looks at the files only while the host is up, and again after a restarted host', async () => {
    const { file, write } = iconFile();
    const f = fakes();
    await startHost(iconHome(file), { tray: { ...trayOptions(f), iconCheckMs: 20 } });
    const first = f.spawned[0];
    first.boot();
    first.exit(1, 'gone');
    await until(() => f.spawned.length === 2, 'the host to start again');
    const second = f.spawned[1];
    write('written while the host was down');
    await wait(100);
    expect(second.views()).toHaveLength(0);
    second.boot();
    expect(second.views()).toHaveLength(1);
    expect(second.last()?.stamp).toBe(iconStamp(file));
    write('written again');
    await until(() => second.views().length === 2, 'the new file to be drawn');
    expect(first.views()).toHaveLength(1);
  });

  it('has the stamp in the host\'s face key, so a face is made again for a new one', () => {
    expect(TRAY_SCRIPT).toContain("[string]$j.icon + '|' + [string]$j.stamp + '|'");
    // a picture that is not 32 px is scaled with the smooth mode, and the mode is taken off before the number is drawn
    expect(TRAY_SCRIPT).toMatch(/\$img\.Width -ne 32.*HighQualityBicubic.*DrawImage\(\$img, 0, 0, 32, 32\); \$g\.InterpolationMode = \[System\.Drawing\.Drawing2D\.InterpolationMode\]::Default/);
  });
});

describe('loading pwa-kit\'s openApp', () => {
  it('takes the package first, else the built kit in the named folder, else none', async () => {
    const calls: unknown[] = [];
    const kit = path.resolve('/kits/pwa-kit');
    const fromFolder = await loadOpenApp(kit, (spec) => (spec.startsWith('file:') ? Promise.resolve({ openApp: (o: unknown) => { calls.push(o); } }) : Promise.reject(new Error('no package'))));
    expect(fromFolder).toBeDefined();
    await fromFolder!({ appId: APP_ID });
    expect(calls).toEqual([{ appId: APP_ID }]);
    expect(await loadOpenApp(undefined, () => Promise.reject(new Error('no package')))).toBeUndefined();
    expect(await loadOpenApp(kit, () => Promise.resolve({}))).toBeUndefined();
  });
});
