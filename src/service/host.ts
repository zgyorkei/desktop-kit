import { randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { writeFileAtomicSync } from '../store/files';
import { LOOPBACK, assertLoopbackHost, assertNoInspector, listenLoopback } from './bind';
import { assertDefinition, assertTimeOfDay, definitionOf, dueDay, type AutostartControl, type RunningService, type ServiceContext, type ServiceDefinition } from './define';
import { failClosed, leaseFromSetting, type Lease, type LeaseHolder, type LeaseRole, type LeaseState } from './lease';
import { fileLogger, publicMessage, type Logger } from './log';
import { checkRequest, corsHeaders, preflightHeaders } from './origins';
import { CONTROL_FILE, NAME, isOn, loadSettings, serviceHome, type ServiceKind, type ServiceSettings } from './profile';
import { Tray, readJsonBody, type TrayOptions } from './tray';

// The service host: one Node process on 127.0.0.1 that runs the services an app registered and the switch has on.
// A service that is off is never imported, let alone started. A local service starts as soon as it is on; a leased one
// only while this machine holds its app's lease, and it is stopped when the lease goes. Its routes are mounted at
// /services/<name>/; GET /health tells a page which machine this is, what runs and who holds each lease.

export type ServiceState = 'off' | 'waiting' | 'starting' | 'running' | 'stopping' | 'failed';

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
}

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
}

/** The health route's answer. Holds no settings, no module paths, no origins and no token. */
export interface Health {
  ok: true;
  service: 'desktop-kit-service';
  version: string;
  machine: LeaseHolder;
  startedAt: string;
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
  const tray = new Tray({ autostart, ...(o.tray || {}), home, log: log.child('tray') });
  const trayOn = o.tray !== false;

  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(fn: () => Promise<T>): Promise<T> => {
    const p = queue.then(fn);
    queue = p.then(() => undefined, () => undefined);
    return p;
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
    const claim = async (runJob: string, runSlot: string, warned: { on: boolean }): Promise<boolean | undefined> => {
      try {
        const mine = await lease.claimRun(def.app, runJob, runSlot);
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
      every(ms, job, options) {
        if (!Number.isFinite(ms) || ms < 1000) throw new Error('desktop-kit/service: every() runs at most once a second');
        if (leased && ms < leasedEveryMinMs) {
          throw new Error(`desktop-kit/service: a leased service's every() runs at most once every ${leasedEveryMinMs / 1000} s (each run is claimed through the lease)`);
        }
        const jobName = nameJob(options?.name, `every-${Math.round(ms)}`);
        let busy = false;
        if (!leased) {
          const run = async () => {
            // the tray menu's Pause timed jobs, or the app quit, skips the app's runs until it is unchecked or opened
            if (busy || signal.aborted || tray.held(def.app)) return;
            busy = true;
            try { await job(signal); } catch (err) { slog.error('a timed job failed', err); } finally { busy = false; }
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
          busy = true;
          try {
            const runSlot = new Date(Math.floor(t / ms) * ms).toISOString().replace(/:/g, '');
            if ((await claim(runJob, runSlot, warned)) !== true) return;
            let ok = false;
            try { await job(signal); ok = true; } catch (err) { slog.error(`${jobName} ${runSlot} failed`, err); }
            await finish(runJob, runSlot, ok);
          } finally {
            busy = false;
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
        const check = async () => {
          if (busy || signal.aborted) return;
          let last: Record<string, string> = {};
          try { last = JSON.parse(fs.readFileSync(dailyFile, 'utf8')) as Record<string, string>; } catch { /* first run */ }
          const day = dueDay(now(), at, last[jobName]);
          // paused or quit from the tray: the day stays unmarked, so it runs on the first check after it ends
          if (!day || tray.held(def.app)) return;
          busy = true;
          try {
            if (leased) {
              if (!lease.state(def.app).holds) return;
              const mine = await claim(runJob, day, warned);
              // the lease could not tell: the day is not marked, the next check tries again
              if (mine === undefined) return;
              if (!mine) {
                slog.info(`${jobName} for ${day} is run by another machine`);
                last[jobName] = day;
                writeFileAtomicSync(dailyFile, JSON.stringify(last));
                return;
              }
            }
            // marked before the run: a run that fails or is cut off waits for the next day (or the next machine), never loops
            last[jobName] = day;
            writeFileAtomicSync(dailyFile, JSON.stringify(last));
            slog.info(`${jobName} for ${day} started`);
            let ok = false;
            try {
              await job(signal);
              ok = true;
              slog.info(`${jobName} for ${day} done`);
            } catch (err) {
              slog.error(`${jobName} failed`, err);
            }
            if (leased) await finish(runJob, day, ok);
          } catch (err) {
            slog.error(`${jobName} failed`, err);
          } finally {
            busy = false;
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
    log.info(`stopped ${slot.name}${next === 'waiting' ? ' (the lease is held elsewhere)' : ''}`);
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
          slot.def = await loadDefinition(name);
          slot.module = settings.services[name]?.module;
        } catch (err) {
          setState(slot, 'failed', publicMessage(err));
          log.error(`${name} could not be loaded`, err);
          continue;
        }
      }
      const def = slot.def;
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
    await reconcile();
    log.info('settings reloaded');
  });

  const viewLease = (s: LeaseState): HealthLease => ({
    holds: s.holds,
    ...(s.holder ? { holder: { id: s.holder.id, name: s.holder.name } } : {}),
    ...(s.expiresAt !== undefined ? { expiresAt: new Date(s.expiresAt).toISOString() } : {}),
    ...(s.role ? { role: s.role } : {}),
  });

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
      return out;
    });
    const h: Health = {
      ok: true,
      service: 'desktop-kit-service',
      version,
      machine: { id: machine.id, name: machine.name },
      startedAt: startedAt.toISOString(),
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
    sendJson(res, 404, { error: 'Not found' });
  };

  const serviceRoute = (req: http.IncomingMessage, res: http.ServerResponse, name: string, rest: string, url: URL, cors: Record<string, string>) => {
    const slot = slots.get(name);
    if (!slot) { sendJson(res, 404, { error: 'No such service' }, cors); return; }
    if (slot.state !== 'running') { sendJson(res, 503, { error: 'Service not running', state: slot.state }, cors); return; }
    const handler = slot.running?.http;
    if (!handler) { sendJson(res, 404, { error: 'Not found' }, cors); return; }
    for (const [k, v] of Object.entries(cors)) res.setHeader(k, v);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    req.url = `${rest || '/'}${url.search}`;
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
    if (!NAME.test(app) || !tray.enabled(app)) { sendJson(res, 404, { error: 'No tray for this app' }, cors); return; }
    if (events) {
      if (req.method !== 'GET') { sendJson(res, 405, { error: 'Method not allowed' }, { ...cors, Allow: 'GET' }); return; }
      tray.connect(app, req, res, cors);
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
    const r = tray.report(app, body, origin);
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
  await enqueue(reconcile);
  log.info(`listening on http://${LOOPBACK}:${port} as ${machine.name}, lease ${lease.mode}`);

  return {
    home,
    get port() { return port; },
    get url() { return `http://${LOOPBACK}:${port}`; },
    server,
    health,
    stateOf: (name) => slots.get(name)?.state,
    reload,
    stop,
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
