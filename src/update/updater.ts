import { compareVersions, feedVersion } from './versions';

/**
 * What the kit uses of electron-updater's AppUpdater (the app's own `autoUpdater`, passed in as Electron is). The app
 * depends on electron-updater; the kit does not load it.
 */
export interface UpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  allowDowngrade: boolean;
  allowPrerelease: boolean;
  disableWebInstaller: boolean;
  requestHeaders: Record<string, string | number | readonly string[] | undefined> | null;
  /** Where electron-updater writes its own messages (the console by default); the kit points it at the app's log. */
  logger: UpdaterLogger | null;
  setFeedURL(options: GenericFeed): void;
  checkForUpdates(): Promise<{ updateInfo: { version: string; releaseDate?: string; releaseNotes?: unknown } } | null>;
  downloadUpdate(): Promise<string[]>;
  on(event: 'download-progress', listener: (progress: { percent: number }) => void): unknown;
}

/** electron-updater's logger: each call a string or an Error. */
export interface UpdaterLogger {
  info(message?: unknown): void;
  warn(message?: unknown): void;
  error(message?: unknown): void;
}

/** electron-updater's generic feed, as the kit configures it (also written into app-update.yml by packaging). */
export interface GenericFeed {
  provider: 'generic';
  url: string;
  channel?: string;
  /** One range per request: private storage behind a short-lived link need not answer multi-range requests. */
  useMultipleRangeRequest?: boolean;
}

export type UpdateState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  /** Nobody signed in: the feed answers only the signed-in owner, so there is nothing to ask. */
  | { kind: 'signed-out' }
  | { kind: 'up-to-date'; version: string }
  /** The user is being asked. */
  | { kind: 'available'; version: string }
  /** The user said not now: not asked again for this version until the app starts again. */
  | { kind: 'declined'; version: string }
  | { kind: 'downloading'; version: string; percent: number }
  /** Downloaded: it installs when the app quits, never sooner. */
  | { kind: 'ready'; version: string }
  /** macOS: an unsigned app cannot update itself there; the user is sent to the download page. */
  | { kind: 'newer-available'; version: string; downloadPage: string | null }
  | { kind: 'error'; message: string };

export interface UpdateOffer {
  version: string;
  releaseDate: string | null;
  releaseNotes: string | null;
  /** macOS: yes opens the download page instead of downloading. */
  manual: boolean;
}

export interface UpdateLog {
  info(line: string): void;
  warn(line: string): void;
  error(line: string): void;
}

export interface UpdaterOptions {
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
  fetchText?: (url: string, headers: Record<string, string>) => Promise<{ status: number; text: string }>;
}

export interface AppUpdates {
  /** Schedules the first check and the daily ones. */
  start(): void;
  /** Checks now (a menu's "Check for updates"); one at a time. */
  check(): Promise<UpdateState>;
  readonly state: UpdateState;
  stop(): void;
}

const DAY = 24 * 60 * 60 * 1000;
const redact = (text: string): string => text.replace(/Bearer\s+[^\s"',]+/gi, 'Bearer [redacted]');
const describeLogValue = (m: unknown): string => {
  if (typeof m === 'string') return m;
  if (m instanceof Error) return m.stack ?? m.message;
  if (m === null || m === undefined) return '';
  try {
    return JSON.stringify(m) ?? '';
  } catch {
    // a cycle or a BigInt: say what it was rather than throw inside the logger
    return `[unserialisable ${typeof m}]`;
  }
};
const logText = (m: unknown): string => redact(describeLogValue(m));

/** electron-updater's messages to the app's log, prefixed, with any token taken out. */
const updaterLogger = (log: UpdateLog): UpdaterLogger => ({
  info: (m) => log.info(`electron-updater: ${logText(m)}`),
  warn: (m) => log.warn(`electron-updater: ${logText(m)}`),
  error: (m) => log.error(`electron-updater: ${logText(m)}`),
});

const notes = (n: unknown): string | null =>
  typeof n === 'string' ? n : Array.isArray(n) ? n.map((x) => (x as { note?: string })?.note ?? '').join('\n') || null : null;

const defaultFetch = async (url: string, headers: Record<string, string>) => {
  const r = await fetch(url, { headers, redirect: 'follow' });
  return { status: r.status, text: await r.text() };
};

/**
 * The app's updates: electron-updater on the generic feed, never downloading without the user's yes and installing
 * only when the app quits (autoInstallOnAppQuit), never restarting it. Every request carries the signed-in owner's
 * token; the feed (desktop-kit/update/server) answers only them. Unsigned (the user's decision): nothing verifies the
 * update but the feed's HTTPS and that owner check.
 */
export function createUpdater(o: UpdaterOptions): AppUpdates {
  const platform = o.platform ?? process.platform;
  const channel = o.channel ?? 'latest';
  const feed = o.feedUrl.replace(/\/+$/, '');
  const log: UpdateLog = o.log ?? { info: () => {}, warn: () => {}, error: () => {} };
  const declined = new Set<string>();
  let state: UpdateState = { kind: 'idle' };
  let running: Promise<UpdateState> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const set = (s: UpdateState): UpdateState => {
    state = s;
    o.onState?.(s);
    return s;
  };

  if (platform !== 'darwin') {
    const u = o.updater;
    u.autoDownload = false;
    u.autoInstallOnAppQuit = true;
    u.allowDowngrade = false;
    u.allowPrerelease = false;
    u.disableWebInstaller = true;
    if (o.log) u.logger = updaterLogger(o.log);
    u.setFeedURL({ provider: 'generic', url: feed, channel, useMultipleRangeRequest: false });
    u.on('download-progress', (p) => {
      if (state.kind === 'downloading') set({ ...state, percent: Math.round(p.percent ?? 0) });
    });
  }

  const auth = async (): Promise<Record<string, string> | null> => {
    const token = await o.token();
    return token ? { authorization: `Bearer ${token}` } : null;
  };

  async function checkMac(headers: Record<string, string>): Promise<UpdateState> {
    const r = await (o.fetchText ?? defaultFetch)(`${feed}/${channel}-mac.yml`, headers);
    if (r.status !== 200) throw new Error(`the feed answered HTTP ${r.status}`);
    const version = feedVersion(r.text);
    if (!version) throw new Error(`${channel}-mac.yml names no version`);
    if (compareVersions(version, o.currentVersion) <= 0) return set({ kind: 'up-to-date', version: o.currentVersion });
    const page = o.downloadPage ?? null;
    set({ kind: 'newer-available', version, downloadPage: page });
    if (!declined.has(version) && page && (await o.ask({ version, releaseDate: null, releaseNotes: null, manual: true }))) {
      await o.openExternal?.(page);
    } else {
      declined.add(version);
    }
    return state;
  }

  async function checkWindows(headers: Record<string, string>): Promise<UpdateState> {
    const u = o.updater;
    u.requestHeaders = headers;
    const result = await u.checkForUpdates();
    const info = result?.updateInfo;
    if (!info?.version || compareVersions(info.version, o.currentVersion) <= 0) return set({ kind: 'up-to-date', version: o.currentVersion });
    const version = info.version;
    if (declined.has(version)) return set({ kind: 'declined', version });
    set({ kind: 'available', version });
    const yes = await o.ask({ version, releaseDate: info.releaseDate ?? null, releaseNotes: notes(info.releaseNotes), manual: false });
    if (!yes) {
      declined.add(version);
      log.info(`Update ${version}: not now`);
      return set({ kind: 'declined', version });
    }
    // a fresh token: the question may have waited longer than the last one lives
    const fresh = await auth();
    if (!fresh) return set({ kind: 'signed-out' });
    u.requestHeaders = fresh;
    set({ kind: 'downloading', version, percent: 0 });
    await u.downloadUpdate();
    log.info(`Update ${version} downloaded; it installs when the app quits`);
    return set({ kind: 'ready', version });
  }

  async function run(): Promise<UpdateState> {
    if (state.kind === 'ready') return state;
    set({ kind: 'checking' });
    try {
      const headers = await auth();
      if (!headers) return set({ kind: 'signed-out' });
      return platform === 'darwin' ? await checkMac(headers) : await checkWindows(headers);
    } catch (e) {
      const message = redact(String((e as Error)?.message ?? e).split('\n')[0]);
      log.warn(`Update check failed: ${message}`);
      return set({ kind: 'error', message });
    }
  }

  const check = (): Promise<UpdateState> => {
    if (!running) running = run().finally(() => (running = null));
    return running;
  };

  const schedule = (ms: number) => {
    timer = setTimeout(() => {
      void check().finally(() => schedule(o.everyMs ?? DAY));
    }, ms);
    timer.unref?.();
  };

  return {
    start: () => {
      if (!timer) schedule(o.firstCheckMs ?? 15_000);
    },
    check,
    get state() {
      return state;
    },
    stop: () => {
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}
