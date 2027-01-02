import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { autostartFile, autostartOff, autostartOn, hostAutostart, serviceBin } from './autostart';
import { LOOPBACK } from './bind';
import { definitionOf } from './define';
import { CONTROL_HEADER, readControl, startServiceHost, type Health, type ServiceHostOptions } from './host';
import { assertKeyFileOutsideRepository, parseServiceAccountKey } from './firestore-rest';
import { fileLogger } from './log';
import {
  addOrigin, assertName, DATABASE_ID, isFirestoreLease, type LeaseSetting, loadSettings, PROJECT_ID, registerService, removeLeaseApp,
  removeOrigin, serviceHome, setFirestoreLease, setLeaseApp, setLeasePreferred, setServiceOn, unregisterService, updateSettings,
  removeTrayApp, setTrayApp, setTrayOn, setTrayPwaKit,
} from './profile';
import { TRAY_STATE_FILE, clearExitedInFile, readTrayState, trayCount } from './tray';
import { describeCode, stampKit, type CodeStamp } from './update';

// desktop-kit-service: the service's command line (bin/desktop-kit-service.mjs runs it with node). `run` is the
// service itself in the foreground; `start` runs it in the background, without a window, and waits for its health
// route; the others change the settings in the profile and tell a running service to read them again.

export interface CliOptions {
  /** The bin script, for `start` and `autostart` (default: bin/desktop-kit-service.mjs beside the built dist). */
  bin?: string;
  env?: NodeJS.ProcessEnv;
  out?: (line: string) => void;
  err?: (line: string) => void;
  /** The kit's folder, for the code stamps (default: the folder above the built dist). */
  kitRoot?: string;
  /** How a successor service is started when the service restarts itself (tests; default node's spawn). */
  spawn?: SpawnService;
  /** How long a restarting service waits for its successor to answer before it goes on itself (default 20 s). */
  successorWaitMs?: number;
  /** Options handed to the service `run` starts (tests: a port, no tray, short update times). */
  host?: Partial<ServiceHostOptions>;
}

/** What starting a successor needs of a child process. */
export type SpawnService = (command: string, args: string[], options: SpawnOptions) => Pick<ChildProcess, 'once' | 'unref' | 'kill'>;

const USAGE = `desktop-kit-service <command>

  run                      the service in this window (Ctrl+C stops it)
  start                    the service in the background; waits until it answers
  stop                     stops the running service
  status                   which machine, the lease, and each service's state
  reload                   tells the running service to read its settings again
  restart                  restarts the running service (after the jobs that run) to load updated code

  services list
  services add <module> [--on]   registers an app's service (its module's absolute path); off unless --on
  services on <name>             switches it on on this machine
  services off <name>            switches it off on this machine
  services remove <name>

  origins list
  origins add <https://app.example>     an app's own site that may call the service
  origins remove <origin>

  lease                    shows the lease setting
  lease none | solo        none: no leased service runs here; solo: this machine always holds every lease
  lease firestore          the shared lease: one machine at a time (the mini PC and this PC)
  lease app add <app> [<key.json>] [--project <id>] [--database <id>]
                           an app's Firebase project and its service account key (copied into the profile)
  lease app remove <app>
  lease preferred on | off this machine is the preferred holder (the mini PC)
  lease module <file>      a lease module of your own

  tray [status]            the tray switch, its apps and their counts
  tray on | off            the tray on this machine (off on the mini PC)
  tray app <app> <chrome app id> [--name <name>] [--icon <file.ico|png>] [--color #rrggbb]
                           an icon for the app while the service runs; a click opens the installed app
  tray app-remove <app>
  tray unexit <app>        an exited app runs again (its icon, timed jobs and services), without opening a window of it
  tray pwa-kit <folder> | none   a built pwa-kit's folder, when desktop-kit cannot import pwa-kit

  autostart on | off | status   the Startup shortcut that runs "start" at sign-in (Windows)
  log [lines]              the end of the log file
  where                    the settings folder
`;

const kitRoot = (): string => path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const defaultBin = serviceBin;

function kitVersion(root: string): string {
  try { return (JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { version?: string }).version ?? '0.0.0'; } catch { return '0.0.0'; }
}

interface Reply { status: number; body: unknown }

/** One request to the running service on 127.0.0.1. Null when nothing answers. */
function call(port: number, method: string, route: string, token?: string, timeoutMs = 5000): Promise<Reply | null> {
  return new Promise((resolve) => {
    const req = http.request({ host: LOOPBACK, port, method, path: route, headers: token ? { [CONTROL_HEADER]: token } : {}, timeout: timeoutMs }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => { text += c; });
      res.on('end', () => {
        let body: unknown = text;
        try { body = JSON.parse(text); } catch { /* not JSON */ }
        resolve({ status: res.statusCode ?? 0, body });
      });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
    req.end();
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A service started in the background (what `start` does, and a restarting service for its successor). */
function spawnService(bin: string, env: NodeJS.ProcessEnv, spawnIt: SpawnService): { exited: () => number | null; kill: () => void } {
  const child = spawnIt(process.execPath, [bin, 'run', '--quiet'], {
    cwd: path.dirname(path.dirname(bin)), detached: true, stdio: 'ignore', windowsHide: true, env,
  });
  let exitedEarly: number | null = null;
  child.once('exit', (code) => { exitedEarly = code ?? 1; });
  child.unref();
  return { exited: () => exitedEarly, kill: () => { try { child.kill(); } catch { /* gone */ } } };
}

/** The running service's health, from the port in control.json (else the settings' port). */
async function healthOf(home: string): Promise<{ port: number; health: Health } | null> {
  const control = readControl(home);
  let port = control?.port;
  if (port === undefined) {
    try { port = loadSettings(home).port; } catch { return null; }
  }
  const r = await call(port, 'GET', '/health');
  if (!r || r.status !== 200 || (r.body as Health)?.service !== 'desktop-kit-service') return null;
  return { port, health: r.body as Health };
}

function describeHealth(h: Health, port: number): string[] {
  const lines = [
    `desktop-kit service ${h.version} on ${h.machine.name} (machine ${h.machine.id}), since ${h.startedAt}`,
    `listening on http://${LOOPBACK}:${port}`,
    `lease: ${h.lease.mode}${h.lease.preferred ? ' (this machine is the preferred holder)' : ''}`,
    // a service from before the code stamps tells nothing of its code: it is the one that needs the restart
    h.code ? `code: ${describeCode(h.code.host)}` : 'code: not reported (an older service: "stop", then "start", loads the current code)',
  ];
  const u = h.code?.update;
  if (u) {
    const how = u.restart === 'ready' ? 'run "restart" (or use the tray) to load it'
      : u.restart === 'waiting' ? `restarting when the ${u.jobs} running job${u.jobs === 1 ? '' : 's'} finish${u.jobs === 1 ? 'es' : ''}`
        : u.restart === 'restarting' ? 'restarting now'
          : 'this service runs in a window: stop it and run it again';
    lines.push(`update: newer code on disk (${u.what.join(', ')}) since ${u.since}; ${how}`);
  }
  for (const [app, l] of Object.entries(h.lease.apps)) {
    const who = l.holds ? 'held by this machine' : l.holder ? `held by ${l.holder.name}` : 'not held';
    lines.push(`  ${app}: ${who}${l.expiresAt ? ` until ${l.expiresAt}` : ''}${l.role ? ` [${l.role}]` : ''}`);
  }
  lines.push(h.services.length ? 'services:' : 'services: none registered');
  for (const s of h.services) {
    lines.push(`  ${s.name.padEnd(24)} ${(s.kind ?? '?').padEnd(7)} ${(s.app ?? '?').padEnd(18)} ${s.state.padEnd(8)} since ${s.since}${s.error ? `  (${s.error})` : ''}${s.note ? `  note: ${s.note}` : ''}`);
    if (s.loaded) lines.push(`  ${''.padEnd(24)} loaded: ${describeCode(s.loaded)}`);
  }
  return lines;
}

/** Tells a running service to read its settings again; false when none runs. */
async function reloadRunning(home: string): Promise<boolean> {
  const control = readControl(home);
  if (!control) return false;
  const r = await call(control.port, 'POST', '/control/reload', control.token, 30_000);
  return r?.status === 200;
}

/** How long a service that could not restart goes without trying again. */
const HOLD_AFTER_FAILED_MS = 30 * 60_000;

/** Waits for a service to answer its health route; false when `gone` says the one that was to answer is gone, or the time ran out. */
async function waitForService(home: string, waitMs: number, gone: () => boolean): Promise<boolean> {
  const until = Date.now() + waitMs;
  const step = Math.max(20, Math.min(250, Math.floor(waitMs / 10)));
  while (Date.now() < until) {
    await sleep(step);
    if (await healthOf(home)) return true;
    if (gone()) return false;
  }
  return false;
}

/** Starts a host; one started again after a failed restart is tried a few times, since the port may still be let go of. */
async function startWithRetry<T>(again: boolean, start: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await start(); } catch (e) {
      if (!again || i >= 8) throw e;
      await sleep(500);
    }
  }
}

const pidAlive = (pid: number): boolean => {
  try { process.kill(pid, 0); return true; } catch (err) { return (err as NodeJS.ErrnoException).code === 'EPERM'; }
};

/** Runs one command; resolves with the exit code. */
export async function main(argv: string[], o: CliOptions = {}): Promise<number> {
  const env = o.env ?? process.env;
  const out = o.out ?? ((l: string) => console.log(l));
  const err = o.err ?? ((l: string) => console.error(l));
  const home = serviceHome(env);
  const bin = o.bin ?? defaultBin();
  const [cmd, sub, ...rest] = argv;

  try {
    switch (cmd) {
      case 'run': {
        const quiet = argv.includes('--quiet');
        const log = fileLogger(path.join(home, 'logs', 'service.log'), { echo: quiet ? undefined : out });
        const root = o.kitRoot ?? kitRoot();
        // what this process loaded, stamped once: a host started again in this process still runs this code
        const version = kitVersion(root);
        let loadedKit: CodeStamp | undefined;
        try { loadedKit = stampKit(root); } catch { /* not built just now: the kit is not watched */ }
        let holdUpdatesUntil: number | undefined;
        for (let round = 0; ; round++) {
          let resolveExit!: (code: number | 'restart') => void;
          const exited = new Promise<number | 'restart'>((r) => { resolveExit = r; });
          const host = await startWithRetry(round > 0, () => startServiceHost({
            home, log, version, kitRoot: root, ...(loadedKit ? { loadedKit } : {}), ...(holdUpdatesUntil ? { holdUpdatesUntil } : {}),
            onStopped: () => resolveExit(0), autostart: hostAutostart(bin, env),
            // only a service in the background restarts itself: one in a window is the user's to stop and run again
            ...(quiet ? { onRestart: () => resolveExit('restart') } : {}),
            ...(o.host ?? {}),
          }));
          const onSignal = () => { host.stop().then(() => resolveExit(0), () => resolveExit(1)); };
          process.once('SIGINT', onSignal);
          process.once('SIGTERM', onSignal);
          process.once('SIGBREAK', onSignal);
          const result = await exited;
          process.off('SIGINT', onSignal);
          process.off('SIGTERM', onSignal);
          process.off('SIGBREAK', onSignal);
          if (result !== 'restart') return result;
          // everything has stopped and the port is free: the successor runs the code on disk
          if (!fs.existsSync(bin)) { log.error(`the restart cannot start ${bin}: it is missing; this service goes on with the code it has`); holdUpdatesUntil = Date.now() + HOLD_AFTER_FAILED_MS; continue; }
          const successor = spawnService(bin, env, o.spawn ?? spawn);
          if (await waitForService(home, o.successorWaitMs ?? 20_000, () => successor.exited() !== null)) {
            log.info('the restarted service answers; this process ends');
            return 0;
          }
          successor.kill();
          holdUpdatesUntil = Date.now() + HOLD_AFTER_FAILED_MS;
          log.error(`the restarted service did not come up (${successor.exited() === null ? 'no answer' : `it ended with ${successor.exited()}`}); this service goes on with the code it has, and tries no restart for 30 minutes`);
        }
      }

      case 'start': {
        const running = await healthOf(home);
        if (running) { out(`already running on ${running.health.machine.name}, port ${running.port}`); return 0; }
        if (!fs.existsSync(bin)) { err(`desktop-kit-service: ${bin} is missing`); return 1; }
        const child = spawnService(bin, env, o.spawn ?? spawn);
        for (let i = 0; i < 60; i++) {
          await sleep(250);
          const h = await healthOf(home);
          if (h) { for (const l of describeHealth(h.health, h.port)) out(l); return 0; }
          if (child.exited() !== null) break;
        }
        err(`desktop-kit-service: the service did not come up; the end of ${path.join(home, 'logs', 'service.log')}:`);
        for (const l of tail(path.join(home, 'logs', 'service.log'), 15)) err(`  ${l}`);
        return 1;
      }

      case 'stop': {
        const control = readControl(home);
        if (!control) { out('not running'); return 0; }
        await call(control.port, 'POST', '/control/stop', control.token);
        for (let i = 0; i < 60; i++) {
          if (!(await healthOf(home))) { out('stopped'); return 0; }
          await sleep(250);
        }
        // still answering after 15 s: the process that wrote control.json is the one answering, so it is ended
        if (pidAlive(control.pid)) { process.kill(control.pid); out(`stopped (process ${control.pid} ended)`); return 0; }
        err('desktop-kit-service: the service still answers');
        return 1;
      }

      case 'status': {
        const h = await healthOf(home);
        if (!h) { out('not running'); return 3; }
        for (const l of describeHealth(h.health, h.port)) out(l);
        return 0;
      }

      case 'reload': {
        if (!(await reloadRunning(home))) { out('not running'); return 3; }
        out('reloaded');
        return 0;
      }

      case 'restart': {
        const control = readControl(home);
        const before = control ? await healthOf(home) : null;
        if (!control || !before) { out('not running'); return 3; }
        const r = await call(control.port, 'POST', '/control/restart', control.token, 10_000);
        if (r?.status === 404 || r?.status === 409) {
          err(r.status === 404
            ? 'desktop-kit-service: this service is from before restart existed: run "stop", then "start"'
            : 'desktop-kit-service: this service runs in a window and cannot restart itself: stop it and run it again');
          return 1;
        }
        if (r?.status !== 200) { err('desktop-kit-service: the service did not take the restart'); return 1; }
        const body = r.body as { restart?: string; jobs?: number };
        if (body.restart === 'waiting') {
          out(`restart asked: ${body.jobs ?? 0} job${body.jobs === 1 ? '' : 's'} still running, the service restarts when they finish (no new job starts meanwhile)`);
          return 0;
        }
        for (let i = 0; i < 120; i++) {
          await sleep(250);
          const h = await healthOf(home);
          if (h && h.health.startedAt !== before.health.startedAt) { out('restarted'); for (const l of describeHealth(h.health, h.port)) out(l); return 0; }
        }
        err(`desktop-kit-service: the service did not come back within 30 s; the end of ${path.join(home, 'logs', 'service.log')}:`);
        for (const l of tail(path.join(home, 'logs', 'service.log'), 15)) err(`  ${l}`);
        return 1;
      }

      case 'services': return await servicesCommand(home, sub, rest, out, err);
      case 'origins': return await originsCommand(home, sub, rest, out, err);
      case 'tray': return await trayCommand(home, sub, rest, out, err);

      case 'lease': return await leaseCommand(home, sub, rest, out, err);

      case 'autostart': {
        if (sub === 'on') { const s = autostartOn(bin, env); out(`autostart on: ${s.file} runs ${s.target} ${s.args}`); return 0; }
        if (sub === 'off') { out(autostartOff(env) ? 'autostart off' : 'autostart was off'); return 0; }
        if (sub === 'status' || !sub) { const f = autostartFile(env); out(f ? `autostart on: ${f}` : 'autostart off'); return 0; }
        err(USAGE);
        return 2;
      }

      case 'log': {
        const n = Number(sub ?? 40);
        for (const l of tail(path.join(home, 'logs', 'service.log'), Number.isFinite(n) && n > 0 ? n : 40)) out(l);
        return 0;
      }

      case 'where': out(home); return 0;

      case undefined: case 'help': case '--help': case '-h': out(USAGE); return 0;

      default: err(USAGE); return 2;
    }
  } catch (e) {
    err(`desktop-kit-service: ${(e as Error).message}`);
    return 1;
  }
}

async function servicesCommand(home: string, sub: string | undefined, rest: string[], out: (l: string) => void, err: (l: string) => void): Promise<number> {
  const after = async (what: string) => out(`${what}${(await reloadRunning(home)) ? ' (the running service follows it now)' : ''}`);
  switch (sub) {
    case undefined: case 'list': {
      const s = loadSettings(home);
      const running = await healthOf(home);
      const names = Object.keys(s.services).sort();
      if (!names.length) out('no service registered on this machine');
      for (const name of names) {
        const e = s.services[name];
        const state = running?.health.services.find((x) => x.name === name)?.state ?? 'not running';
        // where it came from: the manifest of an app (the service registered it, or took it over), or by hand
        const from = e.manifest ? `manifest:${e.manifest}` : 'by hand';
        const notes = [
          ...(e.gone ? ['gone from its manifest'] : []),
          ...(e.offByHand && !e.on ? ['off by hand: a manifest sync keeps it off'] : []),
        ];
        out(`${name.padEnd(24)} ${(e.on ? 'on' : 'off').padEnd(4)} ${(e.kind ?? '?').padEnd(7)} ${(e.app ?? '?').padEnd(18)} ${state.padEnd(12)} ${from.padEnd(22)} ${e.module ?? '(in process)'}${notes.length ? `  (${notes.join('; ')})` : ''}`);
      }
      // listed by a manifest, not registered: its file is not built yet (or does not load)
      for (const p of s.pending ?? []) {
        const steps = p.build?.map((b) => b.join(' ')).join(' && ');
        out(`${p.module.padEnd(24)} ${'-'.padEnd(4)} ${'?'.padEnd(7)} ${p.app.padEnd(18)} ${'pending'.padEnd(12)} ${`manifest:${p.app}`.padEnd(22)} ${p.why === 'missing' ? `not built yet${steps ? `: run "${steps}" in ${p.folder}` : ''}` : `does not load (${p.error ?? 'error'})`}`);
      }
      return 0;
    }
    case 'add': {
      const file = rest.find((a) => !a.startsWith('--'));
      if (!file) { err('services add <module> [--on]'); return 2; }
      const abs = path.resolve(file);
      if (!fs.existsSync(abs)) { err(`desktop-kit-service: ${abs} is not there`); return 1; }
      // imported to read its name, app and kind; its start() is not called
      const def = definitionOf(await import(pathToFileURL(abs).href));
      registerService(home, def.name, { module: abs, app: def.app, kind: def.kind, ...(rest.includes('--on') ? { on: true } : {}) });
      const on = loadSettings(home).services[def.name]?.on === true;
      await after(`registered ${def.name} (${def.kind}, ${def.app}), ${on ? 'on' : 'off'} on this machine`);
      return 0;
    }
    case 'on': case 'off': {
      const name = rest[0];
      if (!name) { err(`services ${sub} <name>`); return 2; }
      setServiceOn(home, name, sub === 'on');
      await after(`${name} is ${sub} on this machine`);
      return 0;
    }
    case 'remove': {
      const name = rest[0];
      if (!name) { err('services remove <name>'); return 2; }
      const listedBy = loadSettings(home).services[name]?.manifest;
      if (!unregisterService(home, name)) { out(`${name} was not registered`); return 0; }
      // a sync registers what the manifest lists again: off is the switch that stays
      await after(`removed ${name}${listedBy ? ` (the manifest of ${listedBy} lists it, so the service registers it again; "services off ${name}" keeps it off)` : ''}`);
      return 0;
    }
    default: err(USAGE); return 2;
  }
}

async function originsCommand(home: string, sub: string | undefined, rest: string[], out: (l: string) => void, err: (l: string) => void): Promise<number> {
  switch (sub) {
    case undefined: case 'list': {
      const s = loadSettings(home);
      if (!s.origins.length) { out(`no origins (pages on http://${LOOPBACK} only)`); return 0; }
      // where each came from: the manifest of an app (a sync allowed it), or by hand
      const width = Math.max(...s.origins.map((o) => o.length));
      for (const o of s.origins) {
        const from = s.originsFrom?.[o];
        out(`${o.padEnd(width)}  ${from ? `manifest:${from}` : 'by hand'}`);
      }
      return 0;
    }
    case 'add': case 'remove': {
      const origin = rest[0];
      if (!origin) { err(`origins ${sub} <origin>`); return 2; }
      const what = sub === 'add' ? `added ${addOrigin(home, origin)}` : removeOrigin(home, origin) ? `removed ${origin}` : `${origin} was not in the list`;
      out(`${what}${(await reloadRunning(home)) ? ' (the running service follows it now)' : ''}`);
      return 0;
    }
    default: err(USAGE); return 2;
  }
}

async function trayCommand(home: string, sub: string | undefined, rest: string[], out: (l: string) => void, err: (l: string) => void): Promise<number> {
  const after = async (what: string) => out(`${what}${(await reloadRunning(home)) ? ' (the running service follows it now)' : ''}`);
  switch (sub) {
    case undefined: case 'status': {
      const s = loadSettings(home);
      const t = s.tray ?? { on: true, apps: {} };
      const counts = readTrayState(home);
      const apps = Object.keys(t.apps).sort();
      out(`tray: ${t.on ? 'on' : 'off'}${apps.length ? '' : ' (no app named, so no icon)'}${process.platform === 'win32' ? '' : ` (it draws on Windows only, not ${process.platform})`}`);
      if (t.pwaKit) out(`pwa-kit: ${t.pwaKit}`);
      for (const app of apps) {
        const a = t.apps[app];
        const c = counts[app];
        // an exited app has no icon and no services until a window of it opens (DK.TRAY.EXIT)
        // an app comes back from Exit only by a page's stream connecting, so Exit is offered once a page has linked (DK.TRAY.EXIT.UNLINKED)
        const state = c?.exited
          ? c.linked
            ? 'exited (no icon, no timed jobs, until a window of it opens)'
            : `exited, but no page of it has ever linked: it runs again when the service starts, or now with "tray unexit ${app}"`
          : c
          ? `${trayCount(c)} new, ${c.pending} changes waiting${c.paused ? ', timed jobs paused' : ''}${c.status ? ` ("${c.status}")` : ''}${c.linked ? '' : ' (no Exit until a page of it opens its stream)'}`
          : 'nothing reported yet (no Exit until a page of it opens its stream)';
        out(`  ${app.padEnd(18)} ${a.appId}  ${a.name ?? app}  ${state}`);
      }
      return 0;
    }
    case 'on': case 'off': {
      setTrayOn(home, sub === 'on');
      await after(`the tray is ${sub} on this machine`);
      return 0;
    }
    case 'app': {
      const [app, appId] = rest;
      if (!app || !appId || app.startsWith('--') || appId.startsWith('--')) { err('tray app <app> <chrome app id> [--name <name>] [--icon <file.ico|png>] [--color #rrggbb]'); return 2; }
      const name = flag(rest, '--name');
      const icon = flag(rest, '--icon');
      const color = flag(rest, '--color');
      setTrayApp(home, app, { appId, ...(name ? { name } : {}), ...(icon ? { icon: path.resolve(icon) } : {}), ...(color ? { color } : {}) });
      await after(`the tray shows ${app} (${appId})`);
      return 0;
    }
    case 'app-remove': {
      const app = rest[0];
      if (!app) { err('tray app-remove <app>'); return 2; }
      if (!removeTrayApp(home, app)) { out(`${app} had no tray icon`); return 0; }
      await after(`removed ${app} from the tray`);
      return 0;
    }
    case 'unexit': {
      // DK.TRAY.EXIT.UNLINKED: a running service owns tray.json, so it is asked; a stopped one is read from the file
      const app = rest[0];
      if (!app || app.startsWith('--')) { err('tray unexit <app>'); return 2; }
      const named = loadSettings(home).tray?.apps ?? {};
      if (!Object.prototype.hasOwnProperty.call(named, app)) { err(`desktop-kit-service: ${app} is not on the tray (tray status lists the apps)`); return 1; }
      const control = readControl(home);
      const r = control ? await call(control.port, 'POST', `/control/tray-unexit?app=${encodeURIComponent(app)}`, control.token) : null;
      if (r?.status === 200) {
        out((r.body as { unexited?: boolean }).unexited === true ? `${app} runs again: its icon, timed jobs and services are back` : `${app} had not exited`);
        return 0;
      }
      if (r) {
        err(r.status === 404 && (r.body as { error?: string }).error === 'Not found'
          ? 'desktop-kit-service: this service is from before "tray unexit": run "restart" (an app that never linked runs again when it starts)'
          : `desktop-kit-service: the service did not take it (${(r.body as { error?: string }).error ?? r.status})`);
        return 1;
      }
      try {
        out(clearExitedInFile(home, app) ? `${app} is not exited any more; it runs when the service starts` : `${app} had not exited`);
      } catch (e) {
        // an unreadable or unwritable tray.json leaves the app exited: say so, never "had not exited"
        err(`desktop-kit-service: could not end the exit of ${app} in ${path.join(home, TRAY_STATE_FILE)}, ${app} is still exited (${e instanceof Error ? e.message : String(e)})`);
        return 1;
      }
      return 0;
    }
    case 'pwa-kit': {
      const folder = rest[0];
      if (!folder) { err('tray pwa-kit <folder> | none'); return 2; }
      if (folder === 'none') { setTrayPwaKit(home, undefined); await after('the tray imports pwa-kit as a package'); return 0; }
      const abs = path.resolve(folder);
      if (!fs.existsSync(path.join(abs, 'dist', 'browser', 'index.js'))) { err(`desktop-kit-service: ${abs} holds no built pwa-kit (dist/browser/index.js); run its build first`); return 1; }
      setTrayPwaKit(home, abs);
      await after(`the tray opens apps through ${abs}`);
      return 0;
    }
    default: err(USAGE); return 2;
  }
}

/** The lease setting in words (for the shared lease: the apps' projects and key files, never a key's contents). */
function describeLease(lease: LeaseSetting): string[] {
  if (lease === 'none') return ['lease: none (no leased service runs on this machine)'];
  if (lease === 'solo') return ['lease: solo (this machine always holds every app\'s lease)'];
  if (!isFirestoreLease(lease)) return [`lease: the module ${lease.module}`];
  const f = lease.firestore;
  const apps = Object.keys(f.apps).sort();
  return [
    `lease: shared (Firestore), this machine ${f.preferred ? 'is the preferred holder' : 'is not the preferred holder'}`,
    ...(apps.length ? apps.map((a) => {
      const e = f.apps[a];
      return `  ${a.padEnd(18)} project ${e.projectId}${e.databaseId ? `, database ${e.databaseId}` : ''}, key ${e.keyFile}`;
    }) : ['  no app yet: add one with "lease app add <app> <key.json>"']),
  ];
}

/** Where `lease app add` keeps an app's key: in the profile, beside the settings. */
export const leaseKeyFile = (home: string, app: string): string => path.join(home, 'lease', 'keys', `${app}.json`);

/** The value after a flag (`--project <id>`), or undefined. */
function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

/** The arguments that are neither flags nor a flag's value. */
function positional(args: string[], flags: string[]): string[] {
  const outArgs: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (flags.includes(args[i])) { i++; continue; }
    if (!args[i].startsWith('--')) outArgs.push(args[i]);
  }
  return outArgs;
}

async function leaseCommand(home: string, sub: string | undefined, rest: string[], out: (l: string) => void, err: (l: string) => void): Promise<number> {
  const after = async (lines: string[]) => {
    const followed = await reloadRunning(home);
    lines.forEach((l, i) => out(i === 0 && followed ? `${l} (the running service follows it now)` : l));
  };
  switch (sub) {
    case undefined: for (const l of describeLease(loadSettings(home).lease)) out(l); return 0;
    case 'none': case 'solo': {
      const lease = sub;
      updateSettings(home, (s) => { s.lease = lease; });
      await after(describeLease(lease));
      return 0;
    }
    case 'module': {
      if (!rest[0]) { err('lease module <file>'); return 2; }
      const lease = { module: path.resolve(rest[0]) };
      updateSettings(home, (s) => { s.lease = lease; });
      await after(describeLease(lease));
      return 0;
    }
    case 'firestore': {
      await after(describeLease(setFirestoreLease(home).lease));
      return 0;
    }
    case 'preferred': {
      const v = rest[0];
      if (v !== 'on' && v !== 'off') { err('lease preferred on | off'); return 2; }
      await after(describeLease(setLeasePreferred(home, v === 'on').lease));
      return 0;
    }
    case 'app': return await leaseAppCommand(home, rest, out, err, after);
    default: err(USAGE); return 2;
  }
}

async function leaseAppCommand(
  home: string, args: string[], out: (l: string) => void, err: (l: string) => void, after: (lines: string[]) => Promise<void>,
): Promise<number> {
  const [verb, ...rest] = args;
  if (verb === 'remove') {
    const app = rest[0];
    if (!app) { err('lease app remove <app>'); return 2; }
    const was = removeLeaseApp(home, app);
    if (!was) { out(`${app} had no shared lease set on this machine`); return 0; }
    const lines = [`${app} is out of the shared lease on this machine (its leased services no longer run here)`];
    const own = leaseKeyFile(home, app);
    if (path.resolve(was.keyFile) === path.resolve(own) && fs.existsSync(own)) {
      fs.rmSync(own, { force: true });
      lines.push(`deleted its key copy ${own}`);
    }
    await after(lines);
    return 0;
  }
  if (verb !== 'add') { err('lease app add <app> [<key.json>] [--project <id>] [--database <id>]\nlease app remove <app>'); return 2; }
  const [app, source] = positional(rest, ['--project', '--database']);
  if (!app) { err('lease app add <app> [<key.json>] [--project <id>] [--database <id>]'); return 2; }
  assertName(app, 'app');
  const dest = leaseKeyFile(home, app);
  let text: string;
  if (source) {
    const from = path.resolve(source);
    try { text = fs.readFileSync(from, 'utf8'); } catch (e) {
      err(`desktop-kit-service: ${from} could not be read (${(e as NodeJS.ErrnoException).code ?? 'error'})`);
      return 1;
    }
  } else if (fs.existsSync(dest)) {
    text = fs.readFileSync(dest, 'utf8');
  } else {
    err(`desktop-kit-service: give the service account's key file: lease app add ${app} <key.json>`);
    return 2;
  }
  const key = parseServiceAccountKey(text);
  const projectId = flag(rest, '--project') ?? key.project_id;
  if (!projectId || !PROJECT_ID.test(projectId)) {
    err(`desktop-kit-service: ${projectId ? `${JSON.stringify(projectId)} is not a Google Cloud project id` : 'the key names no project; give it with --project <id>'}`);
    return 2;
  }
  const databaseId = flag(rest, '--database');
  if (databaseId !== undefined && !DATABASE_ID.test(databaseId)) {
    err(`desktop-kit-service: ${JSON.stringify(databaseId)} is not a Firestore database id`);
    return 2;
  }
  assertKeyFileOutsideRepository(dest);
  const copied = source !== undefined && path.resolve(source) !== dest;
  if (copied) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, text, { mode: 0o600 });
    try { fs.chmodSync(dest, 0o600); } catch { /* Windows keeps the profile's own ACL */ }
  }
  const s = setLeaseApp(home, app, { projectId, keyFile: dest, ...(databaseId ? { databaseId } : {}) });
  await after([
    `${app} uses the shared lease in the project ${projectId}${databaseId ? `, database ${databaseId}` : ''}, signed in as ${key.client_email}`,
    `the key is kept at ${dest}`,
    ...(source !== undefined && copied ? [`delete the downloaded key file now (${path.resolve(source)}): the copy in the profile is the one in use`] : []),
    ...(isFirestoreLease(s.lease) && !s.lease.firestore.preferred ? ['this machine is not the preferred holder; on the mini PC run "lease preferred on"'] : []),
  ]);
  return 0;
}

/** The last lines of a file (empty when there is none). */
function tail(file: string, lines: number): string[] {
  try {
    const text = fs.readFileSync(file, 'utf8');
    return text.split(/\r?\n/).filter(Boolean).slice(-lines);
  } catch {
    return [];
  }
}
