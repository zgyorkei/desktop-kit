import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeFileAtomicSync } from '../store/files';
import { LOOPBACK } from './bind';
import { normalizeOrigin } from './origins';

// The service's settings on this machine: which services it knows, which of them are on, the origins that may call
// it, the port and the lease. One JSON file in the user's profile (%LOCALAPPDATA%, not Roaming: it is this machine's
// own and must not follow the user to another PC), never in a repository. A service the file does not name, or names
// without "on": true, is off: the switch fails closed.

export type ServiceKind = 'leased' | 'local';

/** A service an app registered on this machine. */
export interface ServiceEntry {
  /** The module that defines it (an absolute path), imported only while the service is on. */
  module?: string;
  /** The app it belongs to and its kind, as the module declared them when it was added (shown by `services list`). */
  app?: string;
  kind?: ServiceKind;
  /** The per-machine switch. Missing or anything but true: off. */
  on: boolean;
}

/**
 * Which lease the leased services wait for. 'none' (the default): no lease, so no leased service runs (fail closed
 * until CHROME.LEASE's shared lease). 'solo': this machine always holds it (one machine only, never on two).
 * { module }: a module whose createLease(context) returns the Lease (CHROME.LEASE's shared lease plugs in here).
 */
export type LeaseSetting = 'none' | 'solo' | { module: string };

export interface ServiceSettings {
  /** This machine as the lease and the health route name it: a random id kept for good, and the computer's name. */
  machine: { id: string; name: string };
  port: number;
  /** The web apps' own origins that may call the service (https, e.g. https://lego-tracker.vercel.app). */
  origins: string[];
  services: Record<string, ServiceEntry>;
  lease: LeaseSetting;
}

export const DEFAULT_PORT = 47380;
export const SETTINGS_FILE = 'service.json';
export const CONTROL_FILE = 'control.json';

/** A service's or an app's name: lower case letters, digits and hyphens (it is a path segment of its routes). */
export const NAME = /^[a-z0-9][a-z0-9-]{0,47}$/;

export function assertName(name: unknown, what = 'service'): asserts name is string {
  if (typeof name !== 'string' || !NAME.test(name)) {
    throw new Error(`desktop-kit/service: the ${what} name ${JSON.stringify(name)} is not lower case letters, digits and hyphens`);
  }
}

/**
 * The service's folder in the user's profile: DESKTOP_KIT_SERVICE_HOME if set, else %LOCALAPPDATA%\desktop-kit\service
 * on Windows and ~/.local/state/desktop-kit/service elsewhere.
 */
export function serviceHome(env: NodeJS.ProcessEnv = process.env): string {
  if (env.DESKTOP_KIT_SERVICE_HOME) return path.resolve(env.DESKTOP_KIT_SERVICE_HOME);
  if (process.platform === 'win32') {
    const local = env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(local, 'desktop-kit', 'service');
  }
  return path.join(env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'), 'desktop-kit', 'service');
}

/** The repository a folder is inside (the nearest parent with a .git), or undefined. */
export function repositoryOf(dir: string): string | undefined {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    if (path.dirname(d) === d) return undefined;
  }
}

/** Throws when the folder is inside a git repository: the switch and the origins are this machine's, never committed. */
export function assertOutsideRepository(home: string): void {
  const repo = repositoryOf(home);
  if (repo) throw new Error(`desktop-kit/service: the settings folder ${home} is inside the repository ${repo}; it belongs in the user's profile`);
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Throws on a port that is not a whole number from 1024 to 65535. */
export function assertPort(port: unknown): asserts port is number {
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error(`desktop-kit/service: the port ${JSON.stringify(port)} is not a whole number from 1024 to 65535`);
  }
}

function readLease(v: unknown): LeaseSetting {
  if (v === undefined || v === 'none') return 'none';
  if (v === 'solo') return 'solo';
  if (isObject(v) && typeof v.module === 'string' && path.isAbsolute(v.module)) return { module: v.module };
  throw new Error(`desktop-kit/service: the lease setting ${JSON.stringify(v)} is not "none", "solo" or { "module": "<absolute path>" }`);
}

/**
 * The settings as read from the file, checked. Anything doubtful about a service makes it off, never on. A "host" in
 * the file other than 127.0.0.1 is refused outright: the service listens on loopback only.
 */
export function parseSettings(raw: unknown, warn: (message: string) => void = () => {}): ServiceSettings {
  if (!isObject(raw)) throw new Error('desktop-kit/service: the settings file does not hold a JSON object');
  if ('host' in raw && raw.host !== LOOPBACK) {
    throw new Error(`desktop-kit/service: refused the host ${JSON.stringify(raw.host)} in the settings: the service listens on ${LOOPBACK} only`);
  }
  const m = raw.machine;
  if (!isObject(m) || typeof m.id !== 'string' || !m.id || typeof m.name !== 'string') {
    throw new Error('desktop-kit/service: the settings file names no machine');
  }
  const port = raw.port ?? DEFAULT_PORT;
  assertPort(port);
  const origins: string[] = [];
  for (const o of Array.isArray(raw.origins) ? raw.origins : []) {
    try {
      const n = normalizeOrigin(String(o));
      if (!origins.includes(n)) origins.push(n);
    } catch (err) {
      warn(`ignored the origin ${JSON.stringify(o)}: ${(err as Error).message}`);
    }
  }
  const services: Record<string, ServiceEntry> = {};
  for (const [name, e] of Object.entries(isObject(raw.services) ? raw.services : {})) {
    if (!NAME.test(name) || !isObject(e)) { warn(`ignored the service entry ${JSON.stringify(name)}`); continue; }
    const entry: ServiceEntry = { on: e.on === true };
    if (typeof e.module === 'string' && path.isAbsolute(e.module)) entry.module = e.module;
    else if (e.module !== undefined) { warn(`the service ${name} names no absolute module path: it stays off`); entry.on = false; }
    if (typeof e.app === 'string' && NAME.test(e.app)) entry.app = e.app;
    if (e.kind === 'leased' || e.kind === 'local') entry.kind = e.kind;
    services[name] = entry;
  }
  return { machine: { id: m.id, name: m.name }, port, origins, services, lease: readLease(raw.lease) };
}

/** Fresh settings for this machine: a new id, the computer's name, nothing registered, nothing on. */
export const defaultSettings = (): ServiceSettings => ({
  machine: { id: randomUUID(), name: os.hostname() },
  port: DEFAULT_PORT,
  origins: [],
  services: {},
  lease: 'none',
});

export const settingsFile = (home: string): string => path.join(home, SETTINGS_FILE);

/** Reads the settings, writing fresh ones the first time. Throws on a file it cannot read as settings (fail closed). */
export function loadSettings(home: string, warn?: (message: string) => void): ServiceSettings {
  assertOutsideRepository(home);
  const file = settingsFile(home);
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    const fresh = defaultSettings();
    saveSettings(home, fresh);
    return fresh;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error(`desktop-kit/service: ${file} is not valid JSON; fix or delete it (deleting it turns every service off)`);
  }
  return parseSettings(raw, warn);
}

export function saveSettings(home: string, settings: ServiceSettings): void {
  assertOutsideRepository(home);
  writeFileAtomicSync(settingsFile(home), `${JSON.stringify(settings, null, 2)}\n`);
}

/** Reads, changes and writes the settings in one step. */
export function updateSettings(home: string, change: (s: ServiceSettings) => void): ServiceSettings {
  const s = loadSettings(home);
  change(s);
  saveSettings(home, s);
  return s;
}

/** Whether the switch has the service on. Off unless the file says "on": true. */
export const isOn = (settings: ServiceSettings, name: string): boolean => settings.services[name]?.on === true;

/** Registers a service by name (off unless `on`), or updates its module, app and kind; its switch is kept. */
export function registerService(home: string, name: string, entry: Omit<ServiceEntry, 'on'> & { on?: boolean }): ServiceSettings {
  assertName(name);
  if (entry.module !== undefined && !path.isAbsolute(entry.module)) throw new Error('desktop-kit/service: a service module is given by its absolute path');
  return updateSettings(home, (s) => {
    const was = s.services[name];
    s.services[name] = { ...was, ...entry, on: entry.on ?? was?.on ?? false };
  });
}

export function unregisterService(home: string, name: string): boolean {
  let had = false;
  updateSettings(home, (s) => { had = name in s.services; delete s.services[name]; });
  return had;
}

/** Turns a registered service on or off on this machine. */
export function setServiceOn(home: string, name: string, on: boolean): ServiceSettings {
  return updateSettings(home, (s) => {
    const e = s.services[name];
    if (!e) throw new Error(`desktop-kit/service: no service ${name} is registered on this machine`);
    e.on = on;
  });
}

export function addOrigin(home: string, origin: string): string {
  const n = normalizeOrigin(origin);
  updateSettings(home, (s) => { if (!s.origins.includes(n)) s.origins.push(n); });
  return n;
}

export function removeOrigin(home: string, origin: string): boolean {
  let n: string;
  try { n = normalizeOrigin(origin); } catch { n = origin; }
  let had = false;
  updateSettings(home, (s) => { had = s.origins.includes(n); s.origins = s.origins.filter((o) => o !== n); });
  return had;
}
