import { randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { writeFileAtomicSync } from '../store/files';
import { LOOPBACK, assertLoopbackHost, assertNoInspector, listenLoopback } from './bind';
import {
  DAILY_MAX_ATTEMPTS, MIN_RETRY_MS, assertDefinition, assertTimeOfDay, definitionOf, dueDay, endOfDay, retryAtOf, retryDelayMs,
  type AutostartControl, type RunningService, type ServiceContext, type ServiceDefinition,
} from './define';
import { failClosed, leaseFromSetting, type ClaimOptions, type Lease, type LeaseHolder, type LeaseRole, type LeaseState } from './lease';
import { fileLogger, publicMessage, type Logger } from './log';
import { MANIFEST_FILE, createManifestSync, type SyncRole } from './manifestSync';
import { checkRequest, corsHeaders, preflightHeaders } from './origins';
import { CONTROL_FILE, NAME, isOn, loadSettings, serviceHome, type ServiceKind, type ServiceSettings } from './profile';
import { Tray, readJsonBody, type TrayOptions, type TrayUpdate } from './tray';
import { codeInfo, describeCode, stampKit, stampModule, type CodeInfo, type CodeStamp } from './update';

// The service host: one Node process on 127.0.0.1 that runs the services an app registered and the switch has on.
// A service that is off is never imported, let alone started. A local service starts as soon as it is on; a leased one
// only while this machine holds its app's lease, and it is stopped when the lease goes. Its routes are mounted at
// /services/<name>/; GET /health tells a page which machine this is, what runs and who holds each lease.
//
// DK.SERVICE.RELOAD-ON-UPDATE: the host stamps its own code (the kit's built files, version and commit) and each app
// module it loads. Every minute it stamps them again; a stamp that differs, and stays the same for a while (a build
// writes files for a while), is an update. The fix is a restart of the whole process, never a reload of one module:
// Node keeps every module a loaded file imports, so a thin loader's real code, or the host's own dist, cannot be
// loaded again in the same process. The restart waits until no job runs (a job is never cut off, and the next one is
// not started in a gap); after a while a waiting update also holds the next jobs, so a service that always has a job
// running still gets its update. `onRestart` is what starts the successor; a host without it never restarts itself.

/** `exited`: the app of the service has exited from its tray (DK.TRAY.EXIT); the service starts again when a window of the app opens. */
export type ServiceState = 'off' | 'waiting' | 'exited' | 'starting' | 'running' | 'stopping' | 'failed';

export interface ServiceHostOptions {
  /** The settings folder in the profile (default serviceHome()). */
  home?: string;
  /** Overrides the settings' port (0: any free port, for tests). */
  port?: number;
  /** Only "127.0.0.1" is accepted; anything else is refused before a socket is opened. */
  host?: string;
  /** Overrides the lease the settings name. */
  lease?: Lease;
  /** Default: the log file in the settings folder (logs/service.log). */
  log?: Logger;
  /** Services defined in this process; the switch still decides whether each runs. */
  definitions?: ServiceDefinition[];
  /** The kit's version, shown by the health route. */
  version?: string;
  /** How a registered module is loaded (tests count the imports). */
  importModule?: (file: string) => Promise<unknown>;
  /** Write control.json (the CLI's stop and reload use it). Default true. */
  control?: boolean;
  /** Called after a stop the CLI asked for, once everything is stopped (`run` exits the process there). */
  onStopped?: () => void;
  stopTimeoutMs?: number;
  /** How often daily jobs check the clock (default 30 s). */
  dailyCheckMs?: number;
  /** The shortest every() interval of a leased service, whose every run is claimed through the lease (default 1 min; tests set less). */
  leasedEveryMinMs?: number;
  now?: () => Date;
  execArgv?: readonly string[];
  nodeOptions?: string;
  /**
   * The tray (CHROME.TRAY): its host, launcher and platform for the cases. Default: the settings' tray, drawn by
   * Windows' PowerShell, a click opening the app through pwa-kit's openApp. false: no tray whatever the settings say.
   */
  tray?: Partial<Omit<TrayOptions, 'home' | 'log'>> | false;
  /**
   * Start at sign-in, as a service's ctx.tray.autostart reads and switches it (CHROME.BT.TRAY-MENU). The CLI's `run`
   * passes the Startup shortcut (autostartOn and autostartOff); the default has none (get is false, set throws), so a
   * case never touches the Startup folder.
   */
  autostart?: AutostartControl;
  /** The kit's folder (package.json, dist): its built code is watched for an update. Absent: the kit's own code is not watched. */
  kitRoot?: string;
  /** The stamp of the kit's code as this process loaded it (taken once when the process started; default: stamped now). */
  loadedKit?: CodeStamp;
  /** How often the code on disk is looked at (default 1 minute; 0: never). */
  updateCheckMs?: number;
  /** A change must be the same this long before it counts (default 30 s: a build writes dist for a while). */
  updateSettleMs?: number;
  /** Restart by itself once an update is there and no job runs (default true; false: only the tray's or the CLI's request restarts). */
  autoRestart?: boolean;
  /** After this long an update waits, an automatic restart also holds the next jobs, so it can come (default 10 minutes). */
  updateDrainMs?: number;
  /** No automatic restart, and no holding of jobs for one, until this moment (ms since the epoch): a successor that did not come up. */
  holdUpdatesUntil?: number;
  /**
   * Called once a restart has stopped everything, to start the successor (`run --quiet` spawns a new process there and
   * exits). Absent: this host cannot restart itself, so the tray offers no restart and the CLI's restart is refused.
   */
  onRestart?: () => void;
  /** How an app module's code is stamped (tests; default stampModule). */
  stampModule?: (file: string) => CodeStamp;
  /**
   * DK.SERVICE.MANIFEST-SYNC: the host registers the modules of every installed app from its desktop-kit.app.json, at
   * start, on a reload and when a manifest changes. false: no sync (the modules registered by hand are all there is).
   */
  manifestSync?: false | ManifestSyncHostOptions;
}

export interface ManifestSyncHostOptions {
  /** The kit's folder, for the catalog (default: the `kitRoot` option, else setup.json's kit folder). */
  kitFolder?: string;
  /** Watch each installed app's folder for a change of its manifest (default true). */
  watch?: boolean;
  /** A change must be quiet this long before the manifests are read again (default 500 ms). */
  debounceMs?: number;
  /** The slow look at every manifest, in case a watch misses a change, and for a module built since (default 1 minute; 0: never). */
  pollMs?: number;
  /** This machine's role, when neither setup.json nor the lease setting tells it. */
  role?: SyncRole;
}

/** Where a restart for an update stands: `manual`: it is not offered (the host has no onRestart). */
export type RestartState = 'ready' | 'waiting' | 'restarting' | 'manual';

export interface HealthLease {
  holds: boolean;
  holder?: LeaseHolder;
  expiresAt?: string;
  /** This machine's part in the lease, when the lease tells (the shared lease does). */
  role?: LeaseRole;
}

export interface HealthService {
  name: string;
  app?: string;
  kind?: ServiceKind;
  state: ServiceState;
  since: string;
  /** Why it failed: redacted, without this PC's folders. */
  error?: string;
  /** The note the running service set with ctx.status(): redacted, without this PC's folders. */
  note?: string;
  /** The code of its module as it was when the host loaded it (version, commit, newest file time), none for a service defined in process. */
  loaded?: CodeInfo;
}

/** What the host runs and whether the disk holds newer code. */
export interface HealthCode {
  /** The kit's own code as this process loaded it. */
  host: CodeInfo;
  /** There when a changed host or module file is on disk: what changed (`desktop-kit` or a service's name), and where the restart stands. */
  update?: { since: string; what: string[]; restart: RestartState; jobs: number };
}

/** The health route's answer. Holds no settings, no module paths, no origins and no token. */
export interface Health {
  ok: true;
  service: 'desktop-kit-service';
  version: string;
  machine: LeaseHolder;
  startedAt: string;
  code: HealthCode;
  /**
   * The lease of each app with a leased service on here (and of the app the request asked about). `preferred`: this
   * machine is the shared lease's preferred holder.
   */
  lease: { mode: string; preferred?: boolean; apps: Record<string, HealthLease> };
  services: HealthService[];
  /** With ?app=<name>: that app's lease, as the page asks it ("does this machine run my jobs?"). */
  app?: { name: string; holdsLease: boolean; holder?: LeaseHolder; expiresAt?: string; role?: LeaseRole };
}

export interface ServiceHost {
  readonly home: string;
  readonly port: number;
  readonly url: string;
  readonly server: http.Server;
  health(app?: string): Health;
  stateOf(name: string): ServiceState | undefined;
  /** Reads the settings again: services switched on start, those switched off stop, a failed one is tried again. */
  reload(): Promise<void>;
  stop(): Promise<void>;
  /** Looks at the code on disk now (the host does it every `updateCheckMs`); a change counts once it has stayed the same for `updateSettleMs`. */
  checkUpdate(): void;
  /** Settles once the host has stopped. */
  readonly stopped: Promise<void>;
  /** The tray (its status and views; the cases click it). */
  readonly tray: Tray;
}

export const CONTROL_HEADER = 'x-desktop-kit-control';

/** What control.json holds: for the CLI on this PC, never served. */
export interface ControlInfo { pid: number; port: number; token: string; startedAt: string; version: string }

interface Slot {
  name: string;
  def?: ServiceDefinition;
  module?: string;
  /** The module's code as stamped just before it was imported. */
  loaded?: CodeStamp;
  state: ServiceState;
  since: number;
  error?: string;
  /** The note the service set with ctx.status(); gone once the slot is not starting or running. */
  note?: string;
  running?: RunningService;
  abort?: AbortController;
  timers: Set<NodeJS.Timeout>;
}

const active = (s: Slot): boolean => s.state === 'starting' || s.state === 'running';

/** A daily job's failures on one day, kept in the service's data folder so a restart keeps the backoff. */
interface DailyFailures { day: string; failures: number; retryAt: number }

function sendJson(res: http.ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}, head = false): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extra,
    'Content-Length': String(Buffer.byteLength(text)),
  });
  res.end(head ? undefined : text);
}

const sameToken = (given: unknown, token: string): boolean => {
  if (typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
};

async function withTimeout(p: unknown, ms: number): Promise<void> {
  let t: NodeJS.Timeout | undefined;
  try {
    await Promise.race([Promise.resolve(p), new Promise((_, reject) => { t = setTimeout(() => reject(new Error(`did not stop within ${ms} ms`)), ms); })]);
  } finally {
    clearTimeout(t);
  }
}

/** The default module loader: a changed file is loaded afresh on a reload (its modified time is in the URL). */
async function importFile(file: string): Promise<unknown> {
  const { mtimeMs } = fs.statSync(file);
  return import(`${pathToFileURL(file).href}?v=${Math.round(mtimeMs)}`);
}

/** Starts the service host on 127.0.0.1 and resolves once it listens and the services that are on have started. */
export async function startServiceHost(o: ServiceHostOptions = {}): Promise<ServiceHost> {
  assertNoInspector(o.execArgv, o.nodeOptions);
  const bindHost = o.host ?? LOOPBACK;
  assertLoopbackHost(bindHost);
  const home = path.resolve(o.home ?? serviceHome());
  const log = o.log ?? fileLogger(path.join(home, 'logs', 'service.log'));
  const now = o.now ?? (() => new Date());
  const version = o.version ?? '0.0.0';
  const stopTimeoutMs = o.stopTimeoutMs ?? 10_000;
  const dailyCheckMs = o.dailyCheckMs ?? 30_000;
  const leasedEveryMinMs = o.leasedEveryMinMs ?? 60_000;
  const importModule = o.importModule ?? importFile;
  const updateCheckMs = o.updateCheckMs ?? 60_000;
  const updateSettleMs = o.updateSettleMs ?? 30_000;
  const updateDrainMs = o.updateDrainMs ?? 10 * 60_000;
  const autoRestart = o.autoRestart ?? true;
  const stampOfModule = o.stampModule ?? stampModule;
  // the kit's own code as this process loaded it: given by the process that started it, else stamped now
  let loadedKit = o.loadedKit;
  if (!loadedKit && o.kitRoot) { try { loadedKit = stampKit(o.kitRoot); } catch { /* not built just now: the kit is not watched */ } }

  let settings: ServiceSettings = loadSettings(home, (m) => log.warn(m));
  const machine = settings.machine;
  const inline = new Map<string, ServiceDefinition>();
  for (const d of o.definitions ?? []) {
    assertDefinition(d);
    if (inline.has(d.name)) throw new Error(`desktop-kit/service: two definitions are named ${d.name}`);
    inline.set(d.name, d);
  }

  const leaseContext = { machine, log: log.child('lease'), dataDir: path.join(home, 'lease') };
  let leaseSetting = JSON.stringify(settings.lease);
  let lease: Lease = failClosed(o.lease ?? (await leaseFromSetting(settings.lease, leaseContext)), log);
  let unsubscribe: () => void = () => {};
  let leasedApps = new Set<string>();
  const slots = new Map<string, Slot>();
  const startedAt = now();
  const token = randomBytes(32).toString('base64url');
  let port = 0;
  let stopping = false;
  // started once the server listens (a host that fails to start leaves no tray behind)
  // start at sign-in as a service can switch it: the host's own (`run` passes the Startup shortcut), none in the cases;
  // the tray's own Start with Windows (CHROME.LT.TRAY-MENU) is the same switch, unless the tray options name another
  const autostart: AutostartControl = o.autostart ?? {
    get: () => false,
    set: () => { throw new Error('this host has no autostart'); },
  };
  const tray = new Tray({
    autostart, ...(o.tray || {}), home, log: log.child('tray'),
    // an app exiting stops its services, a window of it opening starts them again (DK.TRAY.EXIT)
    onExitChange: (app, exited) => {
      if (o.tray) o.tray.onExitChange?.(app, exited);
      if (!stopping) enqueue(reconcile).catch((err) => log.error('could not follow the app exiting or opening', err));
    },
    // "Restart to update" is offered only by a host that can start its own successor
    ...(o.onRestart ? { restart: () => { requestRestart('tray'); } } : {}),
  });
  const trayOn = o.tray !== false;

  // DK.SERVICE.RELOAD-ON-UPDATE: work in flight, and where an update stands
  /** Jobs of every() and daily() (local and leased), requests to a service's routes and ctx.work(), running now. */
  let running = 0;
  let restarting = false;
  /** Who asked for a restart: from then on no job starts, and the restart follows the last one running. */
  let restartAsked: 'tray' | 'cli' | undefined;
  /** A change on disk that has stayed the same for the settle time: the host runs older code than the disk holds. */
  let update: { since: number; what: string[] } | undefined;
  /** The change seen last and when it was first seen (not yet settled). */
  let candidate: { signature: string; at: number } | undefined;
  let updateTimer: NodeJS.Timeout | undefined;

  /** An automatic restart is on: this host can restart, it is switched on and no failed successor holds it off. */
  const autoOn = (): boolean => autoRestart && o.onRestart !== undefined && now().getTime() >= (o.holdUpdatesUntil ?? 0);
  /**
   * No job starts: a restart is under way or asked, or an update has waited the drain time for a gap between jobs (the
   * next job then waits for the restart, which runs the job in the successor). The daily day is left unmarked and a
   * leased slot unclaimed, so the successor runs both.
   */
  const holdingJobs = (): boolean =>
    restarting || restartAsked !== undefined || (update !== undefined && autoOn() && now().getTime() - update.since >= updateDrainMs);
  /** Starts counting a job; false: no job starts now. Call it before the first await of the job. */
  const begin = (): boolean => {
    if (holdingJobs()) return false;
    running++;
    return true;
  };
  const end = () => {
    running--;
    setImmediate(() => maybeRestart());
  };
  /** The update the tray shows: the entry only on a host that can restart. */
  const trayUpdate = (): TrayUpdate | undefined => {
    if (!o.onRestart) return undefined;
    if (restarting) return { state: 'restarting' };
    if (restartAsked !== undefined) return { state: 'waiting' };
    return update ? { state: 'ready' } : undefined;
  };
  const showUpdate = () => { tray.setUpdate(trayUpdate()); };
  /** Restarts now when one is asked (or due) and nothing runs; else leaves it to the end of the last job. */
  const maybeRestart = () => {
    if (restarting || stopping || !o.onRestart) return;
    if (restartAsked === undefined && !(update !== undefined && autoOn())) return;
    showUpdate();
    if (running > 0 || tray.busy() > 0) return;
    restarting = true;
    showUpdate();
    log.info(`restarting to load ${update ? update.what.join(', ') : 'the code on disk'}`);
    stop().then(() => o.onRestart?.(), (err) => log.error('could not stop for the restart', err));
  };
  /** The tray's or the CLI's request. Undefined: this host cannot restart itself. */
  const requestRestart = (by: 'tray' | 'cli'): 'restarting' | 'waiting' | undefined => {
    if (!o.onRestart || stopping) return undefined;
    if (restartAsked === undefined) {
      restartAsked = by;
      log.info(`a restart was asked from the ${by === 'tray' ? 'tray' : 'command line'}${running ? `; ${running} running, it follows the last one` : ''}`);
    }
    showUpdate();
    setImmediate(() => maybeRestart());
    return restarting || (running === 0 && tray.busy() === 0) ? 'restarting' : 'waiting';
  };

  const stampQuietly = (file: string): CodeStamp | undefined => { try { return stampOfModule(file); } catch { return undefined; } };
  /**
   * Stamps the kit and each loaded module again and compares them with what was loaded. A change must show the same for
   * `updateSettleMs` before it counts (a build writes files for a while); one that changes again starts the wait over;
   * one that goes back to what is loaded is no update. A kit being rebuilt (dist/service/cli.js not there) or a module
   * file that is gone for a moment is no answer: the next look decides.
   */
  const checkUpdate = () => {
    if (stopping || restarting) return;
    const at = now().getTime();
    const found: Array<{ name: string; key: string }> = [];
    if (o.kitRoot && loadedKit) {
      try {
        const k = stampKit(o.kitRoot);
        if (k.key !== loadedKit.key) found.push({ name: 'desktop-kit', key: k.key });
      } catch { return; }
    }
    for (const slot of slots.values()) {
      if (!slot.loaded || !slot.module) continue;
      const m = stampQuietly(slot.module);
      if (m && m.key !== slot.loaded.key) found.push({ name: slot.name, key: m.key });
    }
    if (!found.length) {
      if (candidate || update) {
        candidate = undefined;
        update = undefined;
        log.info('the code on disk is the code loaded again');
        showUpdate();
      }
      return;
    }
    const signature = found.map((f) => `${f.name}:${f.key}`).join(',');
    let cand = candidate;
    if (cand?.signature !== signature) {
      cand = { signature, at };
      candidate = cand;
      // a change after one had settled: it settles again before a restart is offered or made for it
      if (update) { update = undefined; showUpdate(); }
    }
    if (!update && at - cand.at >= updateSettleMs) {
      update = { since: at, what: found.map((f) => f.name) };
      log.info(`the code on disk is newer than the code loaded (${update.what.join(', ')})${o.onRestart ? '' : '; restart the service to load it'}`);
      showUpdate();
    }
    maybeRestart();
  };

  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(fn: () => Promise<T>): Promise<T> => {
    const p = queue.then(fn);
    queue = p.then(() => undefined, () => undefined);
    return p;
  };

  // DK.SERVICE.MANIFEST-SYNC: the modules of every installed app, from its manifest. A sync changes service.json (the
  // modules registered, switched on or marked gone, the origins) and the host then reads it; one that fails (or finds a
  // manifest it cannot read) never stops the host or the other services.
  const syncOptions = o.manifestSync === false ? undefined : (o.manifestSync ?? {});
  const kitFolder = syncOptions?.kitFolder ?? o.kitRoot;
  const manifestSync = syncOptions
    ? createManifestSync({
      home, importModule, log: log.child('manifest'),
      ...(kitFolder ? { kitFolder } : {}),
      ...(syncOptions.role ? { role: syncOptions.role } : {}),
    })
    : undefined;
  const watchers = new Map<string, fs.FSWatcher>();
  let syncDebounce: NodeJS.Timeout | undefined;
  let syncPoll: NodeJS.Timeout | undefined;

  /** Reads the manifests now (call it inside the queue); true when the settings changed and were read again. */
  const runManifestSync = async (): Promise<boolean> => {
    if (!manifestSync || stopping) return false;
    try {
      const r = await manifestSync.run();
      if (r.changed) settings = loadSettings(home, (m) => log.warn(m));
      watchManifests(r.watch);
      return r.changed;
    } catch (err) {
      log.error('the manifest sync failed', err);
      return false;
    }
  };

  /** A watch on each installed app's folder (not below it): a change of its manifest file starts a sync after a quiet moment. */
  const watchManifests = (folders: string[]) => {
    if (syncOptions?.watch === false || stopping) return;
    const wanted = new Set(folders.map((f) => path.resolve(f)));
    for (const [folder, w] of watchers) {
      if (wanted.has(folder)) continue;
      w.close();
      watchers.delete(folder);
    }
    for (const folder of wanted) {
      if (watchers.has(folder)) continue;
      try {
        const w = fs.watch(folder, { persistent: false }, (_event, file) => {
          if (file === null || file === undefined || String(file) === MANIFEST_FILE) scheduleManifestSync(syncOptions?.debounceMs ?? 500);
        });
        w.on('error', () => { w.close(); watchers.delete(folder); });
        watchers.set(folder, w);
      } catch { /* not watchable (gone, or a share): the slow look finds the change */ }
    }
  };

  const followManifests = () => enqueue(async () => {
    if (await runManifestSync()) await reconcile();
  }).catch((err) => log.error('could not follow the manifests', err));

  const scheduleManifestSync = (delay: number) => {
    if (stopping) return;
    clearTimeout(syncDebounce);
    syncDebounce = setTimeout(() => { void followManifests(); }, delay);
    syncDebounce.unref();
  };

  const setState = (slot: Slot, state: ServiceState, error?: string) => {
    if (slot.state !== state) slot.since = now().getTime();
    slot.state = state;
    slot.error = error;
    if (state !== 'starting' && state !== 'running') slot.note = undefined;
  };

  const loadDefinition = async (name: string): Promise<ServiceDefinition> => {
    const own = inline.get(name);
    if (own) return own;
    const file = settings.services[name]?.module;
    if (!file) throw new Error(`the service ${name} has no module registered on this machine`);
    const def = definitionOf(await importModule(file));
    if (def.name !== name) throw new Error(`the module registered as ${name} defines the service ${def.name}`);
    return def;
  };

  const context = (slot: Slot, def: ServiceDefinition, signal: AbortSignal): ServiceContext => {
    const slog = log.child(def.name);
    const dataDir = path.join(home, 'data', def.name);
    fs.mkdirSync(dataDir, { recursive: true });
    const appDataDir = path.join(home, 'apps', def.app);
    fs.mkdirSync(appDataDir, { recursive: true });
    const dailyFile = path.join(dataDir, '.daily.json');
    const retryFile = path.join(dataDir, '.daily-retry.json');
    const track = (t: NodeJS.Timeout) => { slot.timers.add(t); return t; };
    const leased = def.kind === 'leased';
    const jobNames = new Set<string>();
    const nameJob = (given: string | undefined, fallback: string): string => {
      let jobName = given ?? fallback;
      if (!NAME.test(jobName)) throw new Error(`desktop-kit/service: the job name ${JSON.stringify(jobName)} is not lower case letters, digits and hyphens`);
      if (jobNames.has(jobName)) {
        if (given !== undefined) throw new Error(`desktop-kit/service: ${def.name} has two jobs named ${jobName}`);
        let i = 2;
        while (jobNames.has(`${fallback}-${i}`)) i++;
        jobName = `${fallback}-${i}`;
      }
      jobNames.add(jobName);
      return jobName;
    };
    /**
     * Claims a run through the lease. True: run it. False: run elsewhere (or this machine no longer holds the lease).
     * Undefined: the lease could not tell (its store unreachable); the run is not made and is tried again later.
     */
    const claim = async (runJob: string, runSlot: string, warned: { on: boolean }, options?: ClaimOptions): Promise<boolean | undefined> => {
      try {
        const mine = await lease.claimRun(def.app, runJob, runSlot, options);
        warned.on = false;
        return mine;
      } catch (err) {
        if (!warned.on) slog.warn(`${runJob} ${runSlot} could not be claimed through the lease (${publicMessage(err)}); not run, tried again later`);
        warned.on = true;
        return undefined;
      }
    };
    const finish = async (runJob: string, runSlot: string, ok: boolean) => {
      try { await lease.finishRun?.(def.app, runJob, runSlot, ok); } catch (err) { slog.error(`the end of ${runJob} ${runSlot} could not be written`, err); }
    };
    return {
      name: def.name,
      app: def.app,
      kind: def.kind,
      machine: { ...machine },
      log: slog,
      signal,
      dataDir,
      status(note) {
        // a job that outlives its service (or a stopped one's late call) never writes a note on the next run's slot
        if (signal.aborted) return;
        slot.note = typeof note === 'string' && note.trim() ? publicMessage(note) : undefined;
      },
      appDataDir,
      get hostUrl() { return `http://${LOOPBACK}:${port}`; },
      tray: tray.forService(def.app, def.name, autostart),
      setCount: (n) => { tray.setCount(def.app, def.name, n); },
      addCount: (n) => { tray.addCount(def.app, def.name, n); },
      async work(fn) {
        // always runs (it is work the service decided on); the restart waits for it
        running++;
        try { return await fn(); } finally { end(); }
      },
      every(ms, job, options) {
        if (!Number.isFinite(ms) || ms < 1000) throw new Error('desktop-kit/service: every() runs at most once a second');
        if (leased && ms < leasedEveryMinMs) {
          throw new Error(`desktop-kit/service: a leased service's every() runs at most once every ${leasedEveryMinMs / 1000} s (each run is claimed through the lease)`);
        }
        const jobName = nameJob(options?.name, `every-${Math.round(ms)}`);
        let busy = false;
        if (!leased) {
          const run = async () => {
            // the tray menu's Pause timed jobs skips the app's runs until it is unchecked (an exited app has no service running)
            if (busy || signal.aborted || tray.held(def.app)) return;
            // a restart for an update is asked, or overdue: the next run is the successor's
            if (!begin()) return;
            busy = true;
            try { await job(signal); } catch (err) { slog.error('a timed job failed', err); } finally { busy = false; end(); }
          };
          track(setInterval(() => { void run(); }, ms));
          return;
        }
        // a leased job runs once per interval of the clock (the same intervals on every machine), claimed first, so a
        // hand-over between machines neither repeats an interval's run nor runs it on both
        const runJob = `${def.name}.${jobName}`;
        const warned = { on: false };
        const offset = Math.min(1000, Math.floor(ms / 20));
        const tick = async () => {
          if (signal.aborted) return;
          const t = now().getTime();
          later(Math.floor(t / ms) * ms + ms - t + offset);
          if (busy || !lease.state(def.app).holds || tray.held(def.app)) return;
          // counted before the claim: a restart waits for a run that is claimed, and a held run is not claimed (the successor claims it)
          if (!begin()) return;
          busy = true;
          try {
            const runSlot = new Date(Math.floor(t / ms) * ms).toISOString().replace(/:/g, '');
            if ((await claim(runJob, runSlot, warned)) !== true) return;
            let ok = false;
            // DK.TRAY.EXIT.SM-CHECK: the service was stopped while the claim was on its way (the app exited, the lease went):
            // the job is not started with a signal that is already aborted, and the run is ended as not done
            if (!signal.aborted) {
              try { await job(signal); ok = true; } catch (err) { slog.error(`${jobName} ${runSlot} failed`, err); }
            }
            await finish(runJob, runSlot, ok);
          } finally {
            busy = false;
            end();
          }
        };
        const later = (delay: number) => {
          const timer = setTimeout(() => { slot.timers.delete(timer); void tick(); }, delay);
          track(timer);
        };
        const t0 = now().getTime();
        later(Math.floor(t0 / ms) * ms + ms - t0 + offset);
      },
      daily(at, job, options) {
        assertTimeOfDay(at);
        const jobName = nameJob(options?.name, `daily-${at.replace(':', '')}`);
        const runJob = `${def.name}.${jobName}`;
        const warned = { on: false };
        let busy = false;
        // DK.SERVICE.DAILY-RETRY: the day is marked done (.daily.json: job -> day) only by a run that succeeded. A run
        // that did not is a failure of the day (.daily-retry.json: job -> day, failures, retryAt): it is tried again
        // from `retryAt` on, until it succeeds or the day ends. Both files are read again at each write: two jobs of
        // one service share them, and a run can last long enough for the other job to write in between.
        const readMap = <T>(file: string): Record<string, T> => {
          try {
            const v: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
            return typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, T> : {};
          } catch { return {}; }
        };
        const changeMap = <T>(file: string, change: (m: Record<string, T>) => void) => {
          const m = readMap<T>(file);
          change(m);
          writeFileAtomicSync(file, JSON.stringify(m));
        };
        const markDone = (day: string) => {
          changeMap<string>(dailyFile, (m) => { m[jobName] = day; });
          if (jobName in readMap<DailyFailures>(retryFile)) changeMap<DailyFailures>(retryFile, (m) => { delete m[jobName]; });
        };
        const when = (ms: number) => new Date(ms).toISOString();
        const check = async () => {
          if (busy || signal.aborted) return;
          const last = readMap<string>(dailyFile);
          const day = dueDay(now(), at, last[jobName]);
          // paused from the tray (or the app exiting): the day stays unmarked, so it runs on the first check after it ends
          if (!day || tray.held(def.app)) return;
          // the failures of this day so far (those of an earlier day are of no account); backing off until `retryAt`
          const entry = readMap<DailyFailures>(retryFile)[jobName];
          const failed = entry && entry.day === day && Number.isFinite(entry.failures) && Number.isFinite(entry.retryAt) ? entry : undefined;
          if (failed && now().getTime() < failed.retryAt) return;
          // a restart for an update is asked, or overdue: the day stays unmarked, so the successor runs it
          if (!begin()) return;
          busy = true;
          try {
            if (leased) {
              if (!lease.state(def.app).holds) return;
              const mine = await claim(runJob, day, warned, { maxAttempts: DAILY_MAX_ATTEMPTS, ...(failed ? { again: true } : {}) });
              // the lease could not tell: the day is not marked, the next check tries again
              if (mine === undefined) return;
              if (!mine) {
                slog.info(failed
                  ? `${jobName} for ${day} is not tried again: another machine has run it, or its attempts are used up`
                  : `${jobName} for ${day} is run by another machine`);
                markDone(day);
                return;
              }
            }
            // not marked before the run: a run that fails or is cut off is tried again (the successor's start, or the backoff)
            slog.info(`${jobName} for ${day} ${failed ? `started again (${failed.failures} failure${failed.failures === 1 ? '' : 's'} so far today)` : 'started'}`);
            let outcome: unknown;
            let threw = false;
            try {
              outcome = await job(signal);
            } catch (err) {
              threw = true;
              outcome = err;
              slog.error(`${jobName} failed`, err);
            }
            // a result or error naming `retryAt` is a run that did not finish, whatever else it says
            const named = retryAtOf(outcome);
            const ok = !threw && named === undefined;
            if (ok) {
              markDone(day);
              slog.info(`${jobName} for ${day} done`);
            } else {
              const t = now().getTime();
              const cut = signal.aborted;
              // a stop that cut the run off is no failure of the job: the next start runs it at once, with the backoff as it was
              const failures = (failed?.failures ?? 0) + (cut ? 0 : 1);
              const given = named !== undefined && Number.isFinite(named) ? Math.max(named, t + MIN_RETRY_MS) : undefined;
              if (named !== undefined && given === undefined) slog.warn(`${jobName} named a retry time that could not be read; the backoff is used`);
              const retryAt = cut ? t : (given ?? t + retryDelayMs(failures));
              changeMap<DailyFailures>(retryFile, (m) => { m[jobName] = { day, failures, retryAt }; });
              if (!cut) {
                slog.warn(retryAt >= endOfDay(new Date(t))
                  ? `${jobName} for ${day} did not succeed (failure ${failures}); the day ends before ${when(retryAt)}, so it is not tried again today`
                  : `${jobName} for ${day} did not succeed (failure ${failures}); tried again from ${when(retryAt)}${given !== undefined ? ' (the time the job named)' : ''}`);
              }
            }
            if (leased) await finish(runJob, day, ok);
          } catch (err) {
            slog.error(`${jobName} failed`, err);
          } finally {
            busy = false;
            end();
          }
        };
        track(setTimeout(() => { void check(); }, Math.min(1000, dailyCheckMs)));
        track(setInterval(() => { void check(); }, dailyCheckMs));
      },
    };
  };

  const startSlot = async (slot: Slot) => {
    const def = slot.def!;
    setState(slot, 'starting');
    const abort = new AbortController();
    slot.abort = abort;
    try {
      const running = await def.start(context(slot, def, abort.signal));
      slot.running = running ?? {};
      setState(slot, 'running');
      log.info(`started ${def.name} (${def.kind}, ${def.app})`);
    } catch (err) {
      abort.abort();
      for (const t of slot.timers) clearInterval(t);
      slot.timers.clear();
      slot.running = undefined;
      tray.release(def.app, def.name);
      setState(slot, 'failed', publicMessage(err));
      log.error(`${def.name} failed to start`, err);
    }
  };

  const stopSlot = async (slot: Slot, next: ServiceState) => {
    if (!active(slot)) { setState(slot, next); return; }
    setState(slot, 'stopping');
    slot.abort?.abort();
    for (const t of slot.timers) clearInterval(t);
    slot.timers.clear();
    try {
      await withTimeout(slot.running?.stop?.(), stopTimeoutMs);
    } catch (err) {
      log.error(`${slot.name} did not stop cleanly`, err);
    }
    slot.running = undefined;
    // its menu entries, status and handlers go with it
    if (slot.def) tray.release(slot.def.app, slot.name);
    setState(slot, next);
    log.info(`stopped ${slot.name}${next === 'waiting' ? ' (the lease is held elsewhere)' : next === 'exited' ? ' (its app exited)' : ''}`);
  };

  const reconcile = async () => {
    if (stopping) return;
    const names = new Set([...Object.keys(settings.services), ...inline.keys()]);
    for (const [name, slot] of slots) {
      if (!names.has(name)) { await stopSlot(slot, 'off'); slots.delete(name); }
    }
    const wanted = new Set<string>();
    for (const name of [...names].sort()) {
      let slot = slots.get(name);
      if (!slot) {
        slot = { name, state: 'off', since: now().getTime(), timers: new Set() };
        slots.set(name, slot);
      }
      // the switch first: a service that is off is never imported
      if (!isOn(settings, name)) { await stopSlot(slot, 'off'); continue; }
      if (slot.state === 'failed') continue;
      if (slot.def && slot.module !== settings.services[name]?.module && !inline.has(name)) {
        await stopSlot(slot, 'off');
        slot.def = undefined;
      }
      if (!slot.def) {
        try {
          // stamped before the import: a file written while it loads then shows as a change at the next look
          const file = settings.services[name]?.module;
          slot.loaded = file && !inline.has(name) ? stampQuietly(file) : undefined;
          slot.def = await loadDefinition(name);
          slot.module = file;
          if (slot.loaded) log.info(`loaded ${name}: ${describeCode(codeInfo(slot.loaded))}`);
        } catch (err) {
          setState(slot, 'failed', publicMessage(err));
          log.error(`${name} could not be loaded`, err);
          continue;
        }
      }
      const def = slot.def;
      // DK.TRAY.EXIT: an app that has exited runs no service until a window of it opens; a leased app keeps its lease
      // (the jobs are held, as with Pause, not handed to another machine)
      if (tray.exited(def.app)) {
        if (def.kind === 'leased') { wanted.add(def.app); lease.want(def.app); }
        await stopSlot(slot, 'exited');
        continue;
      }
      if (def.kind === 'local') {
        if (!active(slot)) await startSlot(slot);
        continue;
      }
      wanted.add(def.app);
      lease.want(def.app);
      if (lease.state(def.app).holds) {
        if (!active(slot)) await startSlot(slot);
      } else {
        await stopSlot(slot, 'waiting');
      }
    }
    for (const app of leasedApps) if (!wanted.has(app)) await lease.release(app);
    leasedApps = wanted;
  };

  // the promise goes back to the lease: before it hands the lease to another machine it waits until the services here
  // have stopped
  const subscribe = () => {
    unsubscribe = lease.onChange(() => (stopping ? undefined : enqueue(reconcile).catch((err) => log.error('could not follow the lease', err))));
  };

  const reload = () => enqueue(async () => {
    if (stopping) return;
    settings = loadSettings(home, (m) => log.warn(m));
    for (const slot of slots.values()) {
      if (slot.state === 'failed') { setState(slot, 'off'); slot.def = undefined; }
    }
    const next = JSON.stringify(settings.lease);
    if (!o.lease && next !== leaseSetting) {
      // a new lease: stop what the old one allowed, then follow the new one
      for (const slot of slots.values()) if (slot.def?.kind === 'leased') await stopSlot(slot, 'waiting');
      for (const app of leasedApps) await lease.release(app);
      leasedApps = new Set();
      unsubscribe();
      await lease.close();
      lease = failClosed(await leaseFromSetting(settings.lease, leaseContext), log);
      leaseSetting = next;
      subscribe();
      log.info(`the lease is now ${lease.mode}`);
    }
    if (settings.port !== port && o.port === undefined) log.warn(`the port changed to ${settings.port}: it takes effect when the service restarts`);
    tray.configure(trayOn ? settings.tray : undefined);
    // the manifests are read again with the settings (`reload` is also how a person asks for it)
    await runManifestSync();
    await reconcile();
    log.info('settings reloaded');
  });

  const viewLease = (s: LeaseState): HealthLease => ({
    holds: s.holds,
    ...(s.holder ? { holder: { id: s.holder.id, name: s.holder.name } } : {}),
    ...(s.expiresAt !== undefined ? { expiresAt: new Date(s.expiresAt).toISOString() } : {}),
    ...(s.role ? { role: s.role } : {}),
  });

  const hostCode: CodeInfo = loadedKit ? codeInfo(loadedKit) : { version };

  const health = (app?: string): Health => {
    const apps: Record<string, HealthLease> = {};
    for (const a of [...leasedApps].sort()) apps[a] = viewLease(lease.state(a));
    const services: HealthService[] = [...slots.values()].sort((a, b) => a.name.localeCompare(b.name)).map((s) => {
      const entry = settings.services[s.name];
      const out: HealthService = { name: s.name, state: s.state, since: new Date(s.since).toISOString() };
      const appName = s.def?.app ?? entry?.app;
      const kind = s.def?.kind ?? entry?.kind;
      if (appName) out.app = appName;
      if (kind) out.kind = kind;
      if (s.error) out.error = s.error;
      if (s.note) out.note = s.note;
      if (s.loaded) out.loaded = codeInfo(s.loaded);
      return out;
    });
    const restart: RestartState = !o.onRestart ? 'manual' : restarting ? 'restarting' : restartAsked ? 'waiting' : 'ready';
    const h: Health = {
      ok: true,
      service: 'desktop-kit-service',
      version,
      machine: { id: machine.id, name: machine.name },
      startedAt: startedAt.toISOString(),
      code: {
        host: hostCode,
        ...(update ? { update: { since: new Date(update.since).toISOString(), what: update.what, restart, jobs: running } } : {}),
      },
      lease: { mode: lease.mode, ...(lease.preferred ? { preferred: true } : {}), apps },
      services,
    };
    if (app) {
      const s = viewLease(lease.state(app));
      apps[app] = s;
      h.app = {
        name: app,
        holdsLease: s.holds,
        ...(s.holder ? { holder: s.holder } : {}),
        ...(s.expiresAt ? { expiresAt: s.expiresAt } : {}),
        ...(s.role ? { role: s.role } : {}),
      };
    }
    return h;
  };

  const controlFile = path.join(home, CONTROL_FILE);
  let stoppedResolve!: () => void;
  const stopped = new Promise<void>((r) => { stoppedResolve = r; });
  let stopPromise: Promise<void> | undefined;
  const stop = (): Promise<void> => {
    stopPromise ??= (async () => {
      clearInterval(updateTimer);
      clearInterval(syncPoll);
      clearTimeout(syncDebounce);
      for (const w of watchers.values()) w.close();
      watchers.clear();
      await enqueue(async () => {
        stopping = true;
        unsubscribe();
        for (const slot of slots.values()) await stopSlot(slot, 'off');
        for (const app of leasedApps) await lease.release(app);
        leasedApps = new Set();
      });
      await lease.close();
      // the tray's icons go, and the pages' event streams end, so the server can close
      await tray.stop();
      try {
        const c = JSON.parse(fs.readFileSync(controlFile, 'utf8')) as ControlInfo;
        if (c.token === token) fs.rmSync(controlFile, { force: true });
      } catch { /* none, or another host's */ }
      await new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); });
      log.info('stopped');
      stoppedResolve();
    })();
    return stopPromise;
  };

  const control = async (req: http.IncomingMessage, res: http.ServerResponse, url: URL) => {
    // for the CLI on this PC: never from a page, and only with the token from control.json
    if (req.headers.origin !== undefined || req.headers['sec-fetch-site'] !== undefined || !sameToken(req.headers[CONTROL_HEADER], token)) {
      sendJson(res, 403, { error: 'Not allowed' });
      return;
    }
    if (req.method !== 'POST') { sendJson(res, 405, { error: 'Method not allowed' }, { Allow: 'POST' }); return; }
    if (url.pathname === '/control/stop') {
      sendJson(res, 200, { ok: true, stopping: true });
      setImmediate(() => { stop().then(() => o.onStopped?.(), (err) => log.error('could not stop', err)); });
      return;
    }
    if (url.pathname === '/control/reload') {
      await reload();
      sendJson(res, 200, { ok: true, services: health().services });
      return;
    }
    if (url.pathname === '/control/tray-unexit') {
      // `tray unexit <app>` (DK.TRAY.EXIT.UNLINKED): the app runs again without a window of it opening
      const app = url.searchParams.get('app') ?? '';
      if (!NAME.test(app) || !tray.enabled(app)) { sendJson(res, 404, { error: 'No tray for this app' }); return; }
      sendJson(res, 200, { ok: true, unexited: tray.unexit(app, 'tray unexit') });
      return;
    }
    if (url.pathname === '/control/restart') {
      // stops no job: a restart waits for the jobs that run, and holds the next ones
      const r = requestRestart('cli');
      if (!r) { sendJson(res, 409, { error: 'This service cannot restart itself' }); return; }
      sendJson(res, 200, { ok: true, restart: r, jobs: running });
      return;
    }
    sendJson(res, 404, { error: 'Not found' });
  };

  const serviceRoute = (req: http.IncomingMessage, res: http.ServerResponse, name: string, rest: string, url: URL, cors: Record<string, string>) => {
    const slot = slots.get(name);
    if (!slot) { sendJson(res, 404, { error: 'No such service' }, cors); return; }
    if (restarting) { sendJson(res, 503, { error: 'Service restarting', state: 'restarting' }, cors); return; }
    if (slot.state !== 'running') { sendJson(res, 503, { error: 'Service not running', state: slot.state }, cors); return; }
    const handler = slot.running?.http;
    if (!handler) { sendJson(res, 404, { error: 'Not found' }, cors); return; }
    for (const [k, v] of Object.entries(cors)) res.setHeader(k, v);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    req.url = `${rest || '/'}${url.search}`;
    // a request in flight is work: a restart waits for its answer to end
    running++;
    res.once('close', end);
    let finished = false;
    const done = (err?: unknown) => {
      if (finished) return;
      finished = true;
      if (res.headersSent) { if (err) log.error(`${name} failed a request`, err); res.end(); return; }
      if (err) { log.error(`${name} failed a request`, err); sendJson(res, 500, { error: 'Server error' }); } else sendJson(res, 404, { error: 'Not found' });
    };
    // a handler may be async: its rejection is a failure of this request, never an unhandled rejection (which ends the
    // host, and every service in it, on Node 22 and later)
    try {
      const out: unknown = handler(req, res, done);
      Promise.resolve(out).catch((err: unknown) => { done(err ?? new Error('failed')); });
    } catch (err) { done(err ?? new Error('failed')); }
  };

  // CHROME.TRAY: a page of an app the tray shows keeps GET /tray/<app>/events open while its window is (a quick action
  // picked from the menu comes down it) and reports its count with POST /tray/<app> (pwa-kit/service's connectService)
  const trayRoute = async (req: http.IncomingMessage, res: http.ServerResponse, app: string, events: boolean, origin: string | undefined, cors: Record<string, string>) => {
    // DK.TRAY.EXIT.GONE: a page may name its app by the tray's key or by the app's tray name (Brick Tracker's page says `bricktracker`, its key is `lego-tracker`)
    const key = NAME.test(app) ? tray.resolve(app) : undefined;
    if (key === undefined) { sendJson(res, 404, { error: 'No tray for this app' }, cors); return; }
    if (events) {
      if (req.method !== 'GET') { sendJson(res, 405, { error: 'Method not allowed' }, { ...cors, Allow: 'GET' }); return; }
      tray.connect(key, req, res, cors);
      return;
    }
    if (req.method !== 'POST') { sendJson(res, 405, { error: 'Method not allowed' }, { ...cors, Allow: 'POST' }); return; }
    let body: unknown;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendJson(res, (err as { status?: number }).status ?? 400, { error: (err as Error).message }, cors);
      return;
    }
    const r = tray.report(key, body, origin);
    if ('error' in r) { sendJson(res, 400, r, cors); return; }
    sendJson(res, 200, r, cors);
  };

  const handle = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    const check = checkRequest(req, port, settings.origins);
    // no CORS headers on a refusal: the page learns nothing
    if (!check.ok) { sendJson(res, check.status, { error: check.reason }); return; }
    const url = new URL(req.url ?? '/', `http://${LOOPBACK}`);
    const isControl = url.pathname.startsWith('/control/');
    if (req.method === 'OPTIONS') {
      if (!check.origin) { res.writeHead(204, { Allow: 'GET, HEAD, POST, OPTIONS', 'Content-Length': '0' }); res.end(); return; }
      const headers = isControl ? null : preflightHeaders(req, check.origin);
      if (!headers) { sendJson(res, 403, { error: 'Not allowed' }); return; }
      res.writeHead(204, { ...headers, 'Content-Length': '0' });
      res.end();
      return;
    }
    const cors = corsHeaders(check.origin);
    if (url.pathname === '/health') {
      if (req.method !== 'GET' && req.method !== 'HEAD') { sendJson(res, 405, { error: 'Method not allowed' }, { ...cors, Allow: 'GET, HEAD' }); return; }
      const app = url.searchParams.get('app') ?? undefined;
      if (app !== undefined && !NAME.test(app)) { sendJson(res, 400, { error: 'Bad app name' }, cors); return; }
      sendJson(res, 200, health(app), cors, req.method === 'HEAD');
      return;
    }
    if (isControl) { await control(req, res, url); return; }
    const t = /^\/tray\/([^/]+)(\/events)?$/.exec(url.pathname);
    if (t) { await trayRoute(req, res, t[1], !!t[2], check.origin, cors); return; }
    const m = /^\/services\/([^/]+)(\/.*)?$/.exec(url.pathname);
    if (m && NAME.test(m[1])) { serviceRoute(req, res, m[1], m[2] ?? '/', url, cors); return; }
    sendJson(res, 404, { error: 'Not found' }, cors);
  };

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      log.error('a request failed', err);
      if (!res.headersSent) sendJson(res, 500, { error: 'Server error' }); else res.end();
    });
  });
  // a scrape a page waits for may take minutes
  server.requestTimeout = 0;
  server.timeout = 0;

  try {
    port = (await listenLoopback(server, o.port ?? settings.port, bindHost)).port;
  } catch (err) {
    await lease.close();
    throw err;
  }
  if (o.control !== false) {
    const info: ControlInfo = { pid: process.pid, port, token, startedAt: startedAt.toISOString(), version };
    writeFileAtomicSync(controlFile, `${JSON.stringify(info, null, 2)}\n`);
  }
  // before the services start, so a count a service sets in start() is kept
  tray.configure(trayOn ? settings.tray : undefined);
  subscribe();
  // the manifests first: a module an app added since the service last ran starts with the others
  await enqueue(async () => {
    await runManifestSync();
    await reconcile();
  });
  log.info(`listening on http://${LOOPBACK}:${port} as ${machine.name}, lease ${lease.mode}`);
  log.info(`code: host ${describeCode(hostCode)}`);
  if (updateCheckMs > 0) {
    updateTimer = setInterval(checkUpdate, updateCheckMs);
    updateTimer.unref();
  }
  const manifestPollMs = syncOptions?.pollMs ?? 60_000;
  if (manifestSync && manifestPollMs > 0) {
    syncPoll = setInterval(() => { void followManifests(); }, manifestPollMs);
    syncPoll.unref();
  }

  return {
    home,
    get port() { return port; },
    get url() { return `http://${LOOPBACK}:${port}`; },
    server,
    health,
    stateOf: (name) => slots.get(name)?.state,
    reload,
    stop,
    checkUpdate,
    stopped,
    tray,
  };
}

/** The control file a running host wrote (for the CLI), or null. */
export function readControl(home: string): ControlInfo | null {
  try {
    const c = JSON.parse(fs.readFileSync(path.join(home, CONTROL_FILE), 'utf8')) as Partial<ControlInfo>;
    if (typeof c.port !== 'number' || typeof c.token !== 'string' || typeof c.pid !== 'number') return null;
    return c as ControlInfo;
  } catch {
    return null;
  }
}
