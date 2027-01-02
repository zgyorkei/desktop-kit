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
export interface PendingModule {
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
export interface FirestoreLeaseApp {
  /** The app's Firebase project (its Google Cloud project id). */
  projectId: string;
  /** The service account key file the service signs in with: an absolute path in the profile, never a repository. */
  keyFile: string;
  /** Default "(default)". */
  databaseId?: string;
}

/** The shared lease: a Firestore document per app (leases/<app>) in the app's own project. */
export interface FirestoreLeaseSetting {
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
export type LeaseSetting = 'none' | 'solo' | { module: string } | { firestore: FirestoreLeaseSetting };

/** A Chrome app the tray shows an icon for (CHROME.TRAY): its installed app id, the name on its tooltip, its face. */
export interface TrayApp {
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
export interface TraySetting {
  /** The per-machine switch (default on; no app named means no tray either). */
  on: boolean;
  apps: Record<string, TrayApp>;
  /** The folder of a built pwa-kit (its dist/browser holds openApp), when desktop-kit cannot import pwa-kit itself. */
  pwaKit?: string;
}

export const APP_ID = /^[a-p]{32}$/;
const COLOR = /^#[0-9a-fA-F]{6}$/;
const ICON_FILE = /\.(ico|png)$/i;

export interface ServiceSettings {
  /** This machine as the lease and the health route name it: a random id kept for good, and the computer's name. */
  machine: { id: string; name: string };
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

/** A Google Cloud project id, and a Firestore database id. */
export const PROJECT_ID = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
export const DATABASE_ID = /^(\(default\)|[a-z][a-z0-9-]{2,61}[a-z0-9])$/;

/** The shared lease's setting, checked. An app entry that is doubtful is left out: that app's lease is never held. */
function readFirestoreLease(v: unknown, warn: (message: string) => void): FirestoreLeaseSetting {
  if (!isObject(v)) throw new Error('desktop-kit/service: the lease setting { "firestore": ... } holds no object');
  const apps: Record<string, FirestoreLeaseApp> = {};
  for (const [app, e] of Object.entries(isObject(v.apps) ? v.apps : {})) {
    if (!NAME.test(app) || !isObject(e)) { warn(`ignored the lease entry ${JSON.stringify(app)}`); continue; }
    if (typeof e.projectId !== 'string' || !PROJECT_ID.test(e.projectId)) { warn(`the lease of ${app} names no Firebase project id: it is never held here`); continue; }
    if (typeof e.keyFile !== 'string' || !path.isAbsolute(e.keyFile)) { warn(`the lease of ${app} names no absolute key file path: it is never held here`); continue; }
    if (e.databaseId !== undefined && (typeof e.databaseId !== 'string' || !DATABASE_ID.test(e.databaseId))) { warn(`the lease of ${app} names a doubtful database id: it is never held here`); continue; }
    apps[app] = { projectId: e.projectId, keyFile: e.keyFile, ...(typeof e.databaseId === 'string' ? { databaseId: e.databaseId } : {}) };
  }
  return { preferred: v.preferred === true, apps };
}

function readLease(v: unknown, warn: (message: string) => void): LeaseSetting {
  if (v === undefined || v === 'none') return 'none';
  if (v === 'solo') return 'solo';
  if (isObject(v) && typeof v.module === 'string' && path.isAbsolute(v.module)) return { module: v.module };
  if (isObject(v) && 'firestore' in v) return { firestore: readFirestoreLease(v.firestore, warn) };
  throw new Error(`desktop-kit/service: the lease setting ${JSON.stringify(v)} is not "none", "solo", { "firestore": ... } or { "module": "<absolute path>" }`);
}

/** Checks one tray app entry; a reason when it is not one. */
export function trayAppProblem(e: TrayApp): string | undefined {
  if (typeof e.appId !== 'string' || !APP_ID.test(e.appId)) return 'names no Chrome app id (32 letters a to p)';
  if (e.name !== undefined && (typeof e.name !== 'string' || e.name.length > 40)) return 'names a name that is not text of 40 characters at most';
  if (e.icon !== undefined && (typeof e.icon !== 'string' || !path.isAbsolute(e.icon) || !ICON_FILE.test(e.icon))) return 'names an icon that is not an absolute .ico or .png path';
  if (e.color !== undefined && (typeof e.color !== 'string' || !COLOR.test(e.color))) return 'names a colour that is not #rrggbb';
  return undefined;
}

function readTray(v: unknown, warn: (message: string) => void): TraySetting {
  if (v === undefined) return { on: true, apps: {} };
  if (!isObject(v)) { warn('ignored the tray setting: it is not an object, so no tray'); return { on: false, apps: {} }; }
  const apps: Record<string, TrayApp> = {};
  for (const [app, e] of Object.entries(isObject(v.apps) ? v.apps : {})) {
    if (!NAME.test(app) || !isObject(e)) { warn(`ignored the tray entry ${JSON.stringify(app)}`); continue; }
    const entry = { ...e } as unknown as TrayApp;
    const problem = trayAppProblem(entry);
    if (problem) { warn(`the tray entry of ${app} ${problem}: it has no icon`); continue; }
    apps[app] = {
      appId: entry.appId,
      ...(entry.name !== undefined ? { name: entry.name } : {}),
      ...(entry.icon !== undefined ? { icon: entry.icon } : {}),
      ...(entry.color !== undefined ? { color: entry.color } : {}),
    };
  }
  const tray: TraySetting = { on: v.on !== false, apps };
  if (typeof v.pwaKit === 'string' && path.isAbsolute(v.pwaKit)) tray.pwaKit = v.pwaKit;
  else if (v.pwaKit !== undefined) warn('ignored the tray\'s pwaKit folder: it is not an absolute path');
  return tray;
}

/** Whether the setting is the shared (Firestore) lease. */
export const isFirestoreLease = (s: LeaseSetting): s is { firestore: FirestoreLeaseSetting } => typeof s === 'object' && 'firestore' in s;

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
    // DK.SERVICE.MANIFEST-SYNC: a file from before it has none of these, and reads as registered by hand
    if (typeof e.manifest === 'string' && NAME.test(e.manifest)) entry.manifest = e.manifest;
    if (e.offByHand === true) entry.offByHand = true;
    if (e.gone === true) entry.gone = true;
    services[name] = entry;
  }
  const settings: ServiceSettings = { machine: { id: m.id, name: m.name }, port, origins, services, lease: readLease(raw.lease, warn), tray: readTray(raw.tray, warn) };
  const originsFrom: Record<string, string> = {};
  for (const [o, app] of Object.entries(isObject(raw.originsFrom) ? raw.originsFrom : {})) {
    if (origins.includes(o) && typeof app === 'string' && NAME.test(app)) originsFrom[o] = app;
  }
  if (Object.keys(originsFrom).length) settings.originsFrom = originsFrom;
  const originsOff: string[] = [];
  for (const o of Array.isArray(raw.originsOff) ? raw.originsOff : []) {
    try {
      const n = normalizeOrigin(String(o));
      if (!originsOff.includes(n)) originsOff.push(n);
    } catch { /* not an origin: it blocks nothing */ }
  }
  if (originsOff.length) settings.originsOff = originsOff;
  const pending = readPending(raw.pending);
  if (pending.length) settings.pending = pending;
  return settings;
}

function readPending(v: unknown): PendingModule[] {
  const out: PendingModule[] = [];
  for (const p of Array.isArray(v) ? v : []) {
    if (!isObject(p) || typeof p.app !== 'string' || !NAME.test(p.app) || typeof p.folder !== 'string' || !path.isAbsolute(p.folder)) continue;
    if (typeof p.module !== 'string' || !p.module || (p.why !== 'missing' && p.why !== 'error')) continue;
    const entry: PendingModule = { app: p.app, folder: p.folder, module: p.module, why: p.why };
    if (typeof p.error === 'string') entry.error = p.error;
    if (Array.isArray(p.build)) {
      const build = p.build.filter((s): s is string[] => Array.isArray(s) && s.length > 0 && s.every((a) => typeof a === 'string'));
      if (build.length) entry.build = build;
    }
    out.push(entry);
  }
  return out;
}

/** Fresh settings for this machine: a new id, the computer's name, nothing registered, nothing on. */
export const defaultSettings = (): ServiceSettings => ({
  machine: { id: randomUUID(), name: os.hostname() },
  port: DEFAULT_PORT,
  origins: [],
  services: {},
  lease: 'none',
  tray: { on: true, apps: {} },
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
    const next: ServiceEntry = { ...was, ...entry, on: entry.on ?? was?.on ?? false };
    // switched on by hand: a sync may keep it on
    if (entry.on === true) delete next.offByHand;
    s.services[name] = next;
  });
}

export function unregisterService(home: string, name: string): boolean {
  let had = false;
  updateSettings(home, (s) => { had = name in s.services; delete s.services[name]; });
  return had;
}

/**
 * Turns a registered service on or off on this machine. The switch is the user's: one switched off is recorded as off by
 * hand, and a manifest sync keeps it off (DK.SERVICE.MANIFEST-SYNC); switched on again, the record goes.
 */
export function setServiceOn(home: string, name: string, on: boolean): ServiceSettings {
  return updateSettings(home, (s) => {
    const e = s.services[name];
    if (!e) throw new Error(`desktop-kit/service: no service ${name} is registered on this machine`);
    e.on = on;
    if (on) delete e.offByHand;
    else e.offByHand = true;
  });
}

/** Allows an origin by hand (the same checks a manifest's origins pass). It is then the user's: a manifest dropping it later does not remove it. */
export function addOrigin(home: string, origin: string): string {
  const n = normalizeOrigin(origin);
  updateSettings(home, (s) => {
    if (!s.origins.includes(n)) s.origins.push(n);
    if (s.originsFrom) { delete s.originsFrom[n]; if (!Object.keys(s.originsFrom).length) delete s.originsFrom; }
    if (s.originsOff) { s.originsOff = s.originsOff.filter((o) => o !== n); if (!s.originsOff.length) delete s.originsOff; }
  });
  return n;
}

const firestoreOf = (s: ServiceSettings): FirestoreLeaseSetting =>
  (isFirestoreLease(s.lease) ? s.lease.firestore : { preferred: false, apps: {} });

/** Makes the lease the shared one (keeping its apps and the preferred flag when it already is). */
export function setFirestoreLease(home: string): ServiceSettings {
  return updateSettings(home, (s) => { s.lease = { firestore: firestoreOf(s) }; });
}

/** Sets an app's Firebase project for the shared lease, and makes the lease the shared one. */
export function setLeaseApp(home: string, app: string, entry: FirestoreLeaseApp): ServiceSettings {
  assertName(app, 'app');
  if (!PROJECT_ID.test(entry.projectId)) throw new Error(`desktop-kit/service: ${JSON.stringify(entry.projectId)} is not a Google Cloud project id`);
  if (!path.isAbsolute(entry.keyFile)) throw new Error('desktop-kit/service: the key file is given by its absolute path');
  if (entry.databaseId !== undefined && !DATABASE_ID.test(entry.databaseId)) {
    throw new Error(`desktop-kit/service: ${JSON.stringify(entry.databaseId)} is not a Firestore database id`);
  }
  return updateSettings(home, (s) => {
    const f = firestoreOf(s);
    f.apps[app] = { projectId: entry.projectId, keyFile: entry.keyFile, ...(entry.databaseId ? { databaseId: entry.databaseId } : {}) };
    s.lease = { firestore: f };
  });
}

/** Takes an app out of the shared lease; returns its entry as it was, or undefined. */
export function removeLeaseApp(home: string, app: string): FirestoreLeaseApp | undefined {
  let was: FirestoreLeaseApp | undefined;
  updateSettings(home, (s) => {
    if (!isFirestoreLease(s.lease)) return;
    was = s.lease.firestore.apps[app];
    delete s.lease.firestore.apps[app];
  });
  return was;
}

/** Makes this machine the shared lease's preferred holder, or not. Throws unless the lease is the shared one. */
export function setLeasePreferred(home: string, preferred: boolean): ServiceSettings {
  return updateSettings(home, (s) => {
    if (!isFirestoreLease(s.lease)) throw new Error('desktop-kit/service: the preferred machine is a setting of the shared lease; set "lease firestore" first');
    s.lease.firestore.preferred = preferred;
  });
}

export function removeOrigin(home: string, origin: string): boolean {
  let n: string;
  try { n = normalizeOrigin(origin); } catch { n = origin; }
  let had = false;
  updateSettings(home, (s) => {
    had = s.origins.includes(n);
    s.origins = s.origins.filter((o) => o !== n);
    if (s.originsFrom) { delete s.originsFrom[n]; if (!Object.keys(s.originsFrom).length) delete s.originsFrom; }
    // removed by hand: no manifest sync allows it again
    if (had && !(s.originsOff ?? []).includes(n)) s.originsOff = [...(s.originsOff ?? []), n];
  });
  return had;
}

const trayOf = (s: ServiceSettings): TraySetting => (s.tray ??= { on: true, apps: {} });

/** The tray's per-machine switch (off on the mini PC, which has no desktop to show it on). */
export function setTrayOn(home: string, on: boolean): ServiceSettings {
  return updateSettings(home, (s) => { trayOf(s).on = on; });
}

/** Names an app the tray shows an icon for, or changes its entry. */
export function setTrayApp(home: string, app: string, entry: TrayApp): ServiceSettings {
  assertName(app, 'app');
  const problem = trayAppProblem(entry);
  if (problem) throw new Error(`desktop-kit/service: the tray entry of ${app} ${problem}`);
  return updateSettings(home, (s) => {
    trayOf(s).apps[app] = {
      appId: entry.appId,
      ...(entry.name !== undefined ? { name: entry.name } : {}),
      ...(entry.icon !== undefined ? { icon: entry.icon } : {}),
      ...(entry.color !== undefined ? { color: entry.color } : {}),
    };
  });
}

export function removeTrayApp(home: string, app: string): boolean {
  let had = false;
  updateSettings(home, (s) => { const t = trayOf(s); had = app in t.apps; delete t.apps[app]; });
  return had;
}

/** Names the folder of a built pwa-kit for the tray's clicks (absolute), or clears it (undefined). */
export function setTrayPwaKit(home: string, folder: string | undefined): ServiceSettings {
  if (folder !== undefined && !path.isAbsolute(folder)) throw new Error('desktop-kit/service: the pwa-kit folder is given by its absolute path');
  return updateSettings(home, (s) => {
    const t = trayOf(s);
    if (folder === undefined) delete t.pwaKit;
    else t.pwaKit = folder;
  });
}
