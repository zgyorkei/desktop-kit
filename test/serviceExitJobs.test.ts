import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TRAY_STATE_FILE, addOrigin, defineService, loadSettings, memoryLogger, readTrayState, setTrayApp, soloLease, startServiceHost, updateSettings,
  type Lease, type ServiceDefinition, type ServiceHost, type TrayChild,
} from '../src/service/index.ts';

// DK.TRAY.EXIT.SM-CHECK: the tray's Exit stops a leased timed job, and the app opening again starts it. SmakMal's reminder job
// (service/sm-reminders.mjs in the smakmal repository: ctx.every, every 15 minutes, leased, it takes the abort signal) is the
// case: the Electron app on Quit stopped its 15 minute timer and cancelled what was running, and the Chrome app acts like it.
// The host, the tray and the lease are the real ones (the tray's PowerShell host and the lease's store are fakes), the clock is
// a fake one (vitest's fake timers: set at T0 and moved by hand, so 15 minutes cost no time), and `fetch` is a stub: the live
// reminder route is never called and no cron secret is used (the environment's values here are made up).

const APP = 'smakmal';
const SVC = 'sm-reminders';
const SITE = 'https://smak.example';
const APP_ID = 'abcdefghijklmnopabcdefghijklmnop';
const REMINDERS_URL = `${SITE}/api/reminders/run`;
const INTERVAL = 15 * 60_000;
/** On a quarter of the hour, so the job's ticks (the clock's 15 minute intervals, plus a second) are easy to place. */
const T0 = Date.UTC(2026, 11, 28, 12, 0, 0);
/** The first tick after T0: the next quarter of the hour and the one second the host adds to it. */
const FIRST_TICK = INTERVAL + 1000;
/** Only the timers and the clock are fake: the sockets of the page's event stream stay real. */
const FAKED = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] as const;

// the real timer, taken before any case fakes it: it is what the cases wait with while the fake clock stands still
const realSetTimeout = globalThis.setTimeout;
const wait = (ms: number) => new Promise<void>((resolve) => { realSetTimeout(resolve, ms); });
async function until(cond: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (cond()) return;
    await wait(10);
  }
  throw new Error(`timed out waiting for ${what}`);
}
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

const here = path.dirname(fileURLToPath(import.meta.url));
const REAL_MODULE = path.resolve(here, '..', '..', 'smakmal', 'service', 'sm-reminders.mjs');
const real: ServiceDefinition | undefined = existsSync(REAL_MODULE)
  ? ((await import(pathToFileURL(REAL_MODULE).href)) as { default: ServiceDefinition }).default
  : undefined;

/** A job of the same shape as SmakMal's, for a checkout that has no smakmal folder next to it: a leased every() of 15 minutes that POSTs with the stop signal. */
const standIn = (): ServiceDefinition => defineService({
  name: SVC, app: APP, kind: 'leased',
  start: (ctx) => {
    ctx.every(INTERVAL, async (signal) => {
      try { await fetch(REMINDERS_URL, { method: 'POST', signal }); } catch { /* a stop is no failure */ }
    }, { name: 'send' });
  },
});

const dirs: string[] = [];
const hosts: ServiceHost[] = [];
const pages: Array<{ close: () => void }> = [];
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of ['SMAKMAL_URL', 'SMAKMAL_CRON_SECRET']) saved[k] = process.env[k];
  process.env.SMAKMAL_URL = SITE;
  process.env.SMAKMAL_CRON_SECRET = 'made-up-secret-for-the-test-only';
  vi.useFakeTimers({ now: T0, toFake: [...FAKED] });
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  for (const p of pages.splice(0)) p.close();
  for (const h of hosts.splice(0)) await h.stop();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** The tray's PowerShell host: what the service writes to it, and the lines the cases make it "print". */
class FakeHost implements TrayChild {
  written: string[] = [];
  private lines: Array<(l: string) => void> = [];
  private exits: Array<(code: number | null) => void> = [];
  private done = false;
  write(line: string): void { this.written.push(line); }
  end(): void { queueMicrotask(() => { this.exit(0); }); }
  kill(): void { this.exit(null); }
  onLine(cb: (l: string) => void): void { this.lines.push(cb); }
  onExit(cb: (code: number | null) => void): void { if (this.done) cb(0); else this.exits.push(cb); }
  say(line: string): void { for (const cb of this.lines) cb(line); }
  exit(code: number | null): void {
    if (this.done) return;
    this.done = true;
    for (const cb of this.exits) cb(code);
  }
  boot(): void { this.say('ready'); this.say('{"up":true}'); }
  /** A click on the icon's menu, as the host reports it. */
  click(id: string): void { this.say(JSON.stringify({ app: APP, click: id })); }
  closes(): number { return this.written.filter((l) => l.includes('"close"')).length; }
}

/** What the lease was asked: the runs claimed and finished, and whether the app's lease was let go. */
function spyLease(machine: { id: string; name: string }) {
  const spy = { claims: [] as string[], finishes: [] as Array<{ slot: string; ok: boolean }>, released: [] as string[], wants: 0, gate: undefined as Promise<boolean> | undefined };
  const lease: Lease = {
    ...soloLease(machine),
    want: () => { spy.wants++; },
    release: (app) => { spy.released.push(app); return Promise.resolve(); },
    claimRun: (_app, _job, slot) => { spy.claims.push(slot); return spy.gate ?? Promise.resolve(true); },
    finishRun: (_app, _job, slot, ok) => { spy.finishes.push({ slot, ok }); return Promise.resolve(); },
  };
  return { lease, spy };
}

/** What the stubbed fetch saw. A call is `settled` once the job's own `await` of it has ended. */
interface Call { url: string; method: string | undefined; signal: AbortSignal | undefined; settled: boolean }

/**
 * The website's reminder sender as a stub: `answers` 200 at once, or `hangs` until the stop signal aborts it (as a real
 * fetch does: it rejects with an AbortError).
 */
function stubFetch(mode: 'answers' | 'hangs' = 'answers') {
  const calls: Call[] = [];
  const state = { mode };
  vi.stubGlobal('fetch', (input: unknown, init?: RequestInit) => {
    const call: Call = { url: String(input), method: init?.method, signal: init?.signal ?? undefined, settled: false };
    calls.push(call);
    if (state.mode === 'answers') { call.settled = true; return Promise.resolve(new Response('{}', { status: 200 })); }
    return new Promise<Response>((_resolve, reject) => {
      const stop = () => { call.settled = true; reject(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })); };
      if (call.signal?.aborted) stop(); else call.signal?.addEventListener('abort', stop, { once: true });
    });
  });
  return { calls, state };
}

/** The page's event stream, as the app's window opens it (what brings an exited app back). */
function openWindow(port: number): Promise<{ text: () => string; close: () => void }> {
  return new Promise((resolve, reject) => {
    let text = '';
    const req = http.get({ host: '127.0.0.1', port, path: `/tray/${APP}/events`, headers: { host: `127.0.0.1:${port}`, origin: SITE } }, (res) => {
      res.setEncoding('utf8');
      res.on('data', (c: string) => { text += c; });
      res.on('error', () => undefined);
      const page = { text: () => text, close: () => { req.destroy(); } };
      pages.push(page);
      resolve(page);
    });
    req.on('error', (e) => { if (!text) reject(e); });
  });
}

interface Started { host: ServiceHost; h: FakeHost; home: string; port: number; log: ReturnType<typeof memoryLogger>; spy: ReturnType<typeof spyLease>['spy']; logFile: string }

/**
 * The service host with the app on the tray (its page has linked, as Exit needs) and the reminder service on, under a
 * lease this machine holds. `exited`: the tray's file says the app had exited before this start.
 */
async function startApp(definitions: ServiceDefinition[], o: { exited?: boolean; stopTimeoutMs?: number } = {}): Promise<Started> {
  const home = mkdtempSync(path.join(os.tmpdir(), 'dk-exit-jobs-'));
  dirs.push(home);
  setTrayApp(home, APP, { appId: APP_ID, name: 'SmakMal' });
  addOrigin(home, SITE);
  writeFileSync(path.join(home, TRAY_STATE_FILE), JSON.stringify({ apps: { [APP]: { linked: true, ...(o.exited ? { exited: true } : {}) } } }));
  updateSettings(home, (s) => { for (const d of definitions) s.services[d.name] = { on: true }; });
  const { lease, spy } = spyLease(loadSettings(home).machine);
  const spawned: FakeHost[] = [];
  const log = memoryLogger();
  const host = await startServiceHost({
    home, port: 0, log, version: '9.9.9', execArgv: [], nodeOptions: '', updateCheckMs: 0, lease, definitions,
    ...(o.stopTimeoutMs !== undefined ? { stopTimeoutMs: o.stopTimeoutMs } : {}),
    tray: { spawn: () => { const f = new FakeHost(); spawned.push(f); return f; }, openApp: () => ({}), platform: 'win32', restartDelayMs: 10, closeDelayMs: 30, closeRetryMs: 30 },
  });
  hosts.push(host);
  const h = spawned[0]!;
  h.boot();
  return { host, h, home, port: host.port, log, spy, logFile: path.join(home, 'data', SVC, 'reminders.log') };
}

const exited = (x: Started) => until(() => x.host.tray.exited(APP) && x.host.stateOf(SVC) === 'exited', 'the app to exit and its service to stop');

/** Moves the fake clock to one millisecond before the next tick of the 15 minute clock, then onto it. Returns the tick's time. */
async function toNextTick(): Promise<number> {
  const next = (Math.floor(Date.now() / INTERVAL) + 1) * INTERVAL + 1000;
  await advance(next - Date.now() - 1);
  return next;
}

const variants: Array<[string, (() => ServiceDefinition) | undefined]> = [
  ['a leased every() job of the same shape as SmakMal\'s reminders', standIn],
  ['the real service/sm-reminders.mjs of SmakMal', real ? () => real : undefined],
];

for (const [label, make] of variants) {
  describe.skipIf(!make)(`Exit and the reminder job: ${label}`, () => {
    it('calls the sender on its tick; after Exit no call is made, though ticks are due; after a window opens it runs on its next tick', async () => {
      const f = stubFetch();
      const x = await startApp([make!()]);
      await until(() => x.host.stateOf(SVC) === 'running', 'the service to start');
      // the first tick is a quarter of the hour on, and nothing is called at start
      await advance(FIRST_TICK - 1);
      expect(f.calls).toHaveLength(0);
      await advance(1);
      expect(f.calls).toHaveLength(1);
      expect(f.calls[0]).toMatchObject({ url: REMINDERS_URL, method: 'POST' });
      expect(x.spy.claims).toHaveLength(1);

      // the tray's Exit: the app is exited and the job's service stopped; the lease is kept (held, as with Pause, not handed on)
      x.h.click('exit');
      await exited(x);
      expect(x.host.tray.held(APP)).toBe(true);
      expect(x.spy.released).toEqual([]);
      expect(x.spy.wants).toBeGreaterThan(0);
      expect(x.log.lines.join('\n')).toContain(`stopped ${SVC} (its app exited)`);

      // three ticks fall due while it is exited: nothing is claimed and nothing is called
      await advance(3 * INTERVAL);
      expect(f.calls).toHaveLength(1);
      expect(x.spy.claims).toHaveLength(1);
      expect(x.host.stateOf(SVC)).toBe('exited');

      // the app opens again: its event stream connects. No call at once, then one on the next tick, and on the ones after it
      const page = await openWindow(x.port);
      await until(() => x.host.stateOf(SVC) === 'running', 'the service to start again');
      expect(x.host.tray.exited(APP)).toBe(false);
      expect(readTrayState(x.home)[APP]!.exited).toBe(false);
      expect(f.calls).toHaveLength(1);
      await toNextTick();
      expect(f.calls).toHaveLength(1);
      await advance(1);
      expect(f.calls).toHaveLength(2);
      await advance(INTERVAL);
      expect(f.calls).toHaveLength(3);
      expect(x.spy.claims).toHaveLength(3);
      page.close();
    });

    it('holds the tick the moment the app has exited, before the host has got to stop the service', async () => {
      const f = stubFetch();
      // a service of the same app that stops slowly (sorted before the reminders): the host is busy with it when the tick comes
      let release: () => void = () => undefined;
      const slowStop = new Promise<void>((resolve) => { release = resolve; });
      const slow = defineService({ name: 'a-slow', app: APP, kind: 'local', start: () => ({ stop: () => slowStop }) });
      // the host's stop timeout (10 s on the fake clock) is longer than the advance below, or it would give up on the slow service and stop the reminders before the tick
      const x = await startApp([slow, make!()], { stopTimeoutMs: 10 * INTERVAL });
      await until(() => x.host.stateOf(SVC) === 'running' && x.host.stateOf('a-slow') === 'running', 'both services to start');
      x.h.click('exit');
      await until(() => x.host.tray.exited(APP) && x.host.stateOf('a-slow') === 'stopping', 'the exit to reach the slow service');
      expect(x.host.stateOf(SVC)).toBe('running');
      // the tick falls due while the reminders are still running as a service
      await advance(FIRST_TICK + 1);
      expect(x.spy.claims).toEqual([]);
      expect(f.calls).toHaveLength(0);
      release();
      await exited(x);
      await advance(2 * INTERVAL);
      expect(f.calls).toHaveLength(0);
    });

    it('aborts a reminder call in flight when Exit comes, leaves nothing running, and writes no failure for it', async () => {
      const f = stubFetch('hangs');
      const x = await startApp([make!()]);
      await until(() => x.host.stateOf(SVC) === 'running', 'the service to start');
      await advance(FIRST_TICK);
      expect(f.calls).toHaveLength(1);
      expect(f.calls[0]!.signal?.aborted).toBe(false);
      expect(f.calls[0]!.settled).toBe(false);
      expect(x.spy.finishes).toEqual([]);

      x.h.click('exit');
      await exited(x);
      // the call was cut off by the stop signal, and the job came back (the run was ended in the lease, not left open)
      expect(f.calls[0]!.signal?.aborted).toBe(true);
      expect(f.calls[0]!.settled).toBe(true);
      await until(() => x.spy.finishes.length === 1, 'the cut-off run to end');
      // a stop is no failure of the website: no line in the job's own log, no error line in the service's
      expect(existsSync(x.logFile)).toBe(false);
      expect(x.log.lines.filter((l) => l.startsWith('ERROR'))).toEqual([]);

      // and no new call follows, however long the app stays exited
      await advance(4 * INTERVAL);
      expect(f.calls).toHaveLength(1);
    });

    it('makes no call for a run it had claimed when Exit came first: the claim answers after the stop', async () => {
      const f = stubFetch();
      const x = await startApp([make!()]);
      await until(() => x.host.stateOf(SVC) === 'running', 'the service to start');
      // the lease's store is slow: the tick has claimed its run and waits for the answer
      let answer: (mine: boolean) => void = () => undefined;
      x.spy.gate = new Promise<boolean>((resolve) => { answer = resolve; });
      await advance(FIRST_TICK);
      expect(x.spy.claims).toHaveLength(1);
      expect(f.calls).toHaveLength(0);

      x.h.click('exit');
      await exited(x);
      answer(true);
      await until(() => x.spy.finishes.length === 1, 'the claimed run to end');
      // the service was stopped before the run began: the sender is not called, and the run is not recorded as done
      expect(f.calls).toHaveLength(0);
      expect(x.spy.finishes[0]!.ok).toBe(false);
    });

    it('stays stopped across a restart of the service while the app is exited, and runs when a window opens', async () => {
      const f = stubFetch();
      const x = await startApp([make!()], { exited: true });
      await until(() => x.host.stateOf(SVC) === 'exited', 'the service to wait for its app');
      expect(x.host.tray.exited(APP)).toBe(true);
      expect(x.spy.wants).toBeGreaterThan(0);
      expect(x.spy.released).toEqual([]);
      await advance(3 * INTERVAL);
      expect(f.calls).toHaveLength(0);
      expect(x.spy.claims).toEqual([]);

      const page = await openWindow(x.port);
      await until(() => x.host.stateOf(SVC) === 'running', 'the service to start');
      await toNextTick();
      expect(f.calls).toHaveLength(0);
      await advance(1);
      expect(f.calls).toHaveLength(1);
      page.close();
    });

    it('runs again after a second Exit and a second opening, and a click on its icon or a report does not bring it back early', async () => {
      const f = stubFetch();
      const x = await startApp([make!()]);
      await until(() => x.host.stateOf(SVC) === 'running', 'the service to start');
      for (let round = 1; round <= 2; round++) {
        x.h.click('exit');
        await exited(x);
        // a click that was on its way, and a window's close passes: neither starts the job
        x.h.click('open');
        await advance(2 * INTERVAL);
        expect(f.calls).toHaveLength(round - 1);
        expect(x.host.stateOf(SVC)).toBe('exited');
        const page = await openWindow(x.port);
        await until(() => x.host.stateOf(SVC) === 'running', 'the service to start again');
        await toNextTick();
        await advance(1);
        expect(f.calls).toHaveLength(round);
        page.close();
        await until(() => !x.host.tray.status().apps[APP]!.open, 'the page to go');
      }
    });
  });
}
