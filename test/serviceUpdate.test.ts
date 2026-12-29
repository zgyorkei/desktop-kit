import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  codeInfo, commitOf, defineService, describeCode, memoryLogger, registerService, setTrayApp, soloLease, stampKit, stampModule, startServiceHost,
  trayMenu, trayTip, updateSettings, UPDATE_ID, type Health, type LeaseHolder, type ServiceDefinition, type ServiceHost, type ServiceHostOptions, type TrayAppState,
} from '../src/service/index.ts';
import { main, type SpawnService } from '../src/service/cli.ts';

// DK.SERVICE.RELOAD-ON-UPDATE: the code stamps, the host noticing a changed kit or app module, the restart when no job
// runs (a running job ends first, none is held open for long, a held daily day stays unmarked), the tray's entry, the
// restart route and command, and the run loop that starts the successor.

const dirs: string[] = [];
const hosts: ServiceHost[] = [];
const tempDir = (prefix = 'dk-update-'): string => {
  const d = mkdtempSync(path.join(os.tmpdir(), prefix));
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

function gate() {
  let open!: () => void;
  const p = new Promise<void>((r) => { open = r; });
  return { p, open };
}

/** Writes a file and moves its modified time on, so a rewrite always shows in a stamp. */
let tick = 0;
function put(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  const t = new Date(Date.UTC(2026, 11, 20) + (++tick) * 60_000);
  utimesSync(file, t, t);
}

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);

/** A repository folder whose HEAD is a branch at a commit (no git program: the files git keeps). */
function repoAt(sha: string): string {
  const root = tempDir('dk-update-repo-');
  put(path.join(root, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  put(path.join(root, '.git', 'refs', 'heads', 'main'), `${sha}\n`);
  return root;
}

/** A built kit: dist with its CLI, the bin, a package.json. */
function fakeKit(version = '1.0.0'): string {
  const root = repoAt(SHA_A);
  put(path.join(root, 'package.json'), JSON.stringify({ name: 'desktop-kit', version }));
  put(path.join(root, 'dist', 'service', 'cli.js'), '// built 1\n');
  put(path.join(root, 'dist', 'service', 'index.js'), '// built 1\n');
  put(path.join(root, 'bin', 'desktop-kit-service.mjs'), '// bin\n');
  return root;
}

describe('code stamps', () => {
  it('tell the same code from changed code, by file times and sizes, version and commit', () => {
    const kit = fakeKit('1.2.3');
    const a = stampKit(kit);
    expect(a).toMatchObject({ version: '1.2.3', commit: SHA_A });
    expect(a.fileTime).toMatch(/^2026-12-\d\dT/);
    expect(stampKit(kit).key).toBe(a.key);
    put(path.join(kit, 'dist', 'service', 'index.js'), '// built 2, longer\n');
    const b = stampKit(kit);
    expect(b.key).not.toBe(a.key);
    put(path.join(kit, 'package.json'), JSON.stringify({ version: '1.2.4' }));
    const c = stampKit(kit);
    expect(c.key).not.toBe(b.key);
    expect(c.version).toBe('1.2.4');
    put(path.join(kit, '.git', 'refs', 'heads', 'main'), `${SHA_B}\n`);
    const d = stampKit(kit);
    expect(d.key).not.toBe(c.key);
    expect(d.commit).toBe(SHA_B);
    // a file that is not the kit's code changes nothing
    put(path.join(kit, 'dist', 'service', 'index.d.ts'), 'export {}\n');
    put(path.join(kit, 'README.md'), 'text');
    expect(stampKit(kit).key).toBe(d.key);
  });

  it('say the kit is not built while dist/service/cli.js is missing (a build is writing it)', () => {
    const kit = fakeKit();
    rmSync(path.join(kit, 'dist', 'service', 'cli.js'));
    expect(() => stampKit(kit)).toThrow(/not built/);
  });

  it('stamp an app module with the code beside it, its package version and its repository\'s commit', () => {
    const app = repoAt(SHA_A);
    put(path.join(app, 'package.json'), JSON.stringify({ name: 'lego-tracker', version: '4.5.6' }));
    const mod = path.join(app, 'service', 'prices.mjs');
    put(mod, "export { default } from './pricesService.ts';\n");
    put(path.join(app, 'service', 'pricesService.ts'), 'export default {};\n');
    const a = stampModule(mod);
    expect(a).toMatchObject({ version: '4.5.6', commit: SHA_A });
    // the TypeScript the thin loader runs counts, so does the module itself
    put(path.join(app, 'service', 'pricesService.ts'), 'export default { fixed: true };\n');
    const b = stampModule(mod);
    expect(b.key).not.toBe(a.key);
    put(mod, '// changed\n');
    const c = stampModule(mod);
    expect(c.key).not.toBe(b.key);
    // tests, type files, node_modules and notes do not
    put(path.join(app, 'service', 'prices.test.ts'), 'x');
    put(path.join(app, 'service', 'types.d.ts'), 'x');
    put(path.join(app, 'service', 'node_modules', 'x', 'index.js'), 'x');
    put(path.join(app, 'service', 'notes.txt'), 'x');
    expect(stampModule(mod).key).toBe(c.key);
    // a new commit checked out counts, even when no file of the folder changed
    put(path.join(app, '.git', 'refs', 'heads', 'main'), `${SHA_B}\n`);
    expect(stampModule(mod).key).not.toBe(c.key);
    expect(() => stampModule(path.join(app, 'service', 'gone.mjs'))).toThrow();
  });

  it('read the commit from the files: a branch, a detached HEAD, packed refs and a worktree', () => {
    const detached = tempDir('dk-update-repo-');
    put(path.join(detached, '.git', 'HEAD'), `${SHA_B}\n`);
    expect(commitOf(detached)).toBe(SHA_B);

    const packed = tempDir('dk-update-repo-');
    put(path.join(packed, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    put(path.join(packed, '.git', 'packed-refs'), `# pack-refs\n${SHA_A} refs/heads/other\n${SHA_B} refs/heads/main\n`);
    expect(commitOf(path.join(packed, 'sub'))).toBe(SHA_B);

    // a worktree: its .git is a file naming its own folder, whose commondir holds the branches
    const main = tempDir('dk-update-repo-');
    put(path.join(main, '.git', 'refs', 'heads', 'item'), `${SHA_A}\n`);
    put(path.join(main, '.git', 'worktrees', 'wt', 'HEAD'), 'ref: refs/heads/item\n');
    put(path.join(main, '.git', 'worktrees', 'wt', 'commondir'), '../..\n');
    const wt = tempDir('dk-update-wt-');
    put(path.join(wt, '.git'), `gitdir: ${path.join(main, '.git', 'worktrees', 'wt')}\n`);
    expect(commitOf(wt)).toBe(SHA_A);

    expect(commitOf(tempDir('dk-update-nogit-'))).toBeUndefined();
  });

  it('are shown as one line: version, short commit and the newest file time', () => {
    const info = codeInfo({ key: 'k', version: '0.2.1', commit: SHA_A, fileTime: '2026-12-23T11:42:00.000Z' });
    expect(info).toEqual({ version: '0.2.1', commit: 'aaaaaaa', fileTime: '2026-12-23T11:42:00.000Z' });
    expect(describeCode(info)).toBe('0.2.1 (aaaaaaa), files of 2026-12-23T11:42:00Z');
    expect(describeCode({})).toBe('unknown');
  });
});

const state = (o: Partial<TrayAppState> = {}): TrayAppState => ({ page: 0, services: {}, pending: 0, actions: [], paused: false, exited: false, ...o });

describe('the tray with an update waiting', () => {
  it('ends every tooltip with the note, whatever else is cut, and puts "Restart to update" last', () => {
    expect(trayTip('BrickBudget', state({ page: 2 }), undefined, { state: 'ready' })).toBe('BrickBudget: 2 new - update ready');
    expect(trayTip('BrickBudget', state({ page: 2 }), undefined, { state: 'waiting' })).toBe('BrickBudget: 2 new - update waits for jobs');
    expect(trayTip('BrickBudget', state({ page: 2 }), undefined, { state: 'restarting' })).toBe('BrickBudget: 2 new - restarting');
    const long = trayTip('Brick Tracker', state({ status: 'x'.repeat(100), paused: true }), 'checking prices', { state: 'ready' });
    expect(long.length).toBeLessThanOrEqual(63);
    expect(long.endsWith(' - update ready')).toBe(true);
    expect(trayTip('BrickBudget', state({ page: 2 }))).toBe('BrickBudget: 2 new');

    // DK.TRAY.EXIT: for an app whose page has linked, Exit is the last entry; the update entry is the one above it, after a separator
    const menu = trayMenu('BrickBudget', state({ linked: true }), {}, false, { state: 'ready' });
    expect(menu.at(-1)).toEqual({ id: 'exit', text: 'Exit' });
    expect(menu.at(-2)).toEqual({ sep: true });
    expect(menu.at(-3)).toEqual({ id: UPDATE_ID, text: 'Restart to update', bold: true });
    expect(menu.at(-4)).toEqual({ sep: true });
    // a custom menu gets it there as well, and a menu without an update has none
    expect(trayMenu('X', state({ linked: true, menu: ['open', 'quit'] }), {}, false, { state: 'ready' }).at(-3)?.id).toBe(UPDATE_ID);
    expect(trayMenu('X', state({ linked: true })).some((i) => i.id === UPDATE_ID)).toBe(false);
    // waiting and restarting show it, but it cannot be clicked
    expect(trayMenu('X', state({ linked: true }), {}, false, { state: 'waiting' }).at(-3)).toMatchObject({ id: UPDATE_ID, disabled: true });
    expect(trayMenu('X', state({ linked: true }), {}, false, { state: 'restarting' }).at(-3)).toMatchObject({ id: UPDATE_ID, disabled: true });
    // DK.TRAY.EXIT.UNLINKED: an app whose page never linked has no Exit; DK.TRAY.EXIT.GONE: a greyed note stands in its place,
    // so the update entry is the one above it, after a separator
    const bare = trayMenu('BrickBudget', state(), {}, false, { state: 'ready' });
    expect(bare.some((i) => i.id === 'exit')).toBe(false);
    expect(bare.at(-1)).toMatchObject({ id: 'exit-wait', disabled: true });
    expect(bare.at(-2)).toEqual({ sep: true });
    expect(bare.at(-3)).toEqual({ id: UPDATE_ID, text: 'Restart to update', bold: true });
    expect(bare.at(-4)).toEqual({ sep: true });
    expect(trayMenu('X', state(), {}, false, { state: 'waiting' }).at(-3)).toMatchObject({ id: UPDATE_ID, disabled: true });
  });
});

interface AppHost {
  host: ServiceHost;
  home: string;
  log: ReturnType<typeof memoryLogger>;
  restarts: () => number;
  modules: Record<string, string>;
  clock: { at: number };
  /** The state of the stop at each onRestart: the host must have stopped before its successor starts. */
  atRestart: boolean[];
}

const DAY = (h: number, m = 0): number => new Date(2026, 11, 24, h, m).getTime();

/**
 * A host with the services registered from real module files (so their code is stamped), whose definitions the test
 * hands over. updateCheckMs 0: the test looks at the disk itself with host.checkUpdate().
 */
async function startApp(defs: ServiceDefinition[], o: Partial<ServiceHostOptions> & { restartable?: boolean; clock?: number } = {}): Promise<AppHost> {
  const home = tempDir();
  const byFile = new Map<string, ServiceDefinition>();
  const modules: Record<string, string> = {};
  for (const def of defs) {
    const dir = tempDir('dk-update-app-');
    const file = path.join(dir, `${def.name}.mjs`);
    put(file, '// v1\n');
    byFile.set(file, def);
    modules[def.name] = file;
    registerService(home, def.name, { module: file, on: true });
  }
  const clock = { at: o.clock ?? DAY(11) };
  const atRestart: boolean[] = [];
  let count = 0;
  const log = memoryLogger();
  const { restartable, clock: _clock, ...rest } = o;
  void _clock;
  const saved = JSON.parse(readFileSync(path.join(home, 'service.json'), 'utf8')) as { machine: LeaseHolder };
  const host = await startServiceHost({
    home, port: 0, log, version: '9.9.9', execArgv: [], nodeOptions: '', dailyCheckMs: 30,
    lease: soloLease(saved.machine),
    importModule: (file) => Promise.resolve({ default: byFile.get(file) }),
    updateCheckMs: 0, updateSettleMs: 0, now: () => new Date(clock.at), tray: false,
    ...(restartable === false ? {} : { onRestart: () => { count++; atRestart.push(!host.server.listening); } }),
    ...rest,
  });
  hosts.push(host);
  return { host, home, log, restarts: () => count, modules, clock, atRestart };
}

const healthOf = (host: ServiceHost): Health => host.health();

/** A local service whose one daily job (due at midnight, so due as soon as the host looks) waits on a gate. */
function gated(name: string, at = '00:00') {
  const g = gate();
  const seen = { starts: 0, ends: 0, abortedAtEnd: false, signal: undefined as AbortSignal | undefined };
  const def = defineService({
    name, app: 'lego-tracker', kind: 'local',
    start(ctx) {
      ctx.daily(at, async (signal) => {
        seen.starts++;
        seen.signal = signal;
        await g.p;
        seen.abortedAtEnd = signal.aborted;
        seen.ends++;
      }, { name: 'job' });
    },
  });
  return { def, g, seen };
}

const dailyMarks = (home: string, name: string): Record<string, string> => {
  const file = path.join(home, 'data', name, '.daily.json');
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as Record<string, string> : {};
};

describe('the host notices new code', () => {
  it('logs and shows what it loaded: the host\'s code and each module\'s, without a folder of this PC', async () => {
    const kit = fakeKit('0.2.1');
    const a = defineService({ name: 'lt-a', app: 'lego-tracker', kind: 'local', start: () => undefined });
    const app = await startApp([a], { kitRoot: kit, restartable: false });
    const h = healthOf(app.host);
    expect(h.code.host).toMatchObject({ version: '0.2.1', commit: 'aaaaaaa' });
    expect(h.code.update).toBeUndefined();
    expect(h.services[0].loaded).toMatchObject({ fileTime: expect.stringMatching(/^2026-12-/) as unknown });
    expect(app.log.lines.some((l) => /code: host 0\.2\.1 \(aaaaaaa\), files of 2026-12-/.test(l))).toBe(true);
    expect(app.log.lines.some((l) => /loaded lt-a: .*files of 2026-12-/.test(l))).toBe(true);
    expect(JSON.stringify(h)).not.toContain(path.dirname(app.modules['lt-a']));
    expect(JSON.stringify(h)).not.toContain(kit);
  });

  it('sees a changed module, a changed kit and a new commit, and is quiet when nothing changed', async () => {
    const kit = fakeKit();
    const a = defineService({ name: 'lt-a', app: 'lego-tracker', kind: 'local', start: () => undefined });
    const b = defineService({ name: 'lt-b', app: 'lego-tracker', kind: 'local', start: () => undefined });
    const app = await startApp([a, b], { kitRoot: kit, restartable: false });
    app.host.checkUpdate();
    expect(healthOf(app.host).code.update).toBeUndefined();

    const loadedTime = statSync(app.modules['lt-b']).mtime;
    put(app.modules['lt-b'], '// v2, fixed\n');
    app.host.checkUpdate();
    expect(healthOf(app.host).code.update).toMatchObject({ what: ['lt-b'], restart: 'manual', jobs: 0 });
    // the host cannot restart itself: it says so, and nothing restarts
    expect(app.restarts()).toBe(0);

    put(path.join(kit, 'dist', 'service', 'index.js'), '// built 2, longer\n');
    app.host.checkUpdate();
    expect(healthOf(app.host).code.update?.what).toEqual(['desktop-kit', 'lt-b']);
    // what is loaded is still what was loaded: the update shows what the disk holds beyond it
    expect(healthOf(app.host).code.host.version).toBe('1.0.0');

    // back to the loaded code (the same text and file time): no update for it
    put(app.modules['lt-b'], '// v1\n');
    utimesSync(app.modules['lt-b'], loadedTime, loadedTime);
    app.host.checkUpdate();
    expect(healthOf(app.host).code.update?.what).toEqual(['desktop-kit']);
  });

  it('counts a change only once it has stayed the same for the settle time, and again after each further change', async () => {
    const a = defineService({ name: 'lt-a', app: 'lego-tracker', kind: 'local', start: () => undefined });
    const app = await startApp([a], { restartable: false, updateSettleMs: 200 });
    put(app.modules['lt-a'], '// v2\n');
    app.host.checkUpdate();
    expect(healthOf(app.host).code.update).toBeUndefined();
    app.clock.at += 120;
    // a second write (the build is not over): the wait starts again
    put(app.modules['lt-a'], '// v3, more\n');
    app.host.checkUpdate();
    app.clock.at += 120;
    app.host.checkUpdate();
    expect(healthOf(app.host).code.update).toBeUndefined();
    app.clock.at += 150;
    app.host.checkUpdate();
    expect(healthOf(app.host).code.update?.what).toEqual(['lt-a']);
    // once settled it stays, with the day it settled
    expect(healthOf(app.host).code.update?.since).toBe(new Date(app.clock.at).toISOString());
  });

  it('takes a kit that is being rebuilt, or a module file gone for a moment, as no answer', async () => {
    const kit = fakeKit();
    const a = defineService({ name: 'lt-a', app: 'lego-tracker', kind: 'local', start: () => undefined });
    const app = await startApp([a], { kitRoot: kit, restartable: false });
    const cli = path.join(kit, 'dist', 'service', 'cli.js');
    rmSync(cli);
    rmSync(app.modules['lt-a']);
    app.host.checkUpdate();
    expect(healthOf(app.host).code.update).toBeUndefined();
    // both are back, written just now: a change, and it counts
    put(cli, '// built 1\n');
    put(app.modules['lt-a'], '// v1\n');
    app.host.checkUpdate();
    expect(healthOf(app.host).code.update?.what).toEqual(['desktop-kit', 'lt-a']);
  });

  it('checks by itself every updateCheckMs', async () => {
    const a = defineService({ name: 'lt-a', app: 'lego-tracker', kind: 'local', start: () => undefined });
    const app = await startApp([a], { restartable: false, updateCheckMs: 30 });
    put(app.modules['lt-a'], '// v2\n');
    await until(() => healthOf(app.host).code.update !== undefined, 'the check to see the change');
  });
});

describe('the restart', () => {
  it('comes at once when no job runs, after the host has stopped, and only once', async () => {
    const a = defineService({ name: 'lt-a', app: 'lego-tracker', kind: 'local', start: () => ({ stop: () => { stops++; } }) });
    let stops = 0;
    const app = await startApp([a]);
    put(app.modules['lt-a'], '// v2\n');
    app.host.checkUpdate();
    app.host.checkUpdate();
    await until(() => app.restarts() === 1, 'the restart');
    await wait(60);
    expect(app.restarts()).toBe(1);
    expect(stops).toBe(1);
    // the successor starts only once this host's port and control file are let go of
    expect(app.atRestart).toEqual([true]);
    expect(existsSync(path.join(app.home, 'control.json'))).toBe(false);
    expect(app.log.lines.some((l) => /restarting to load lt-a/.test(l))).toBe(true);
  });

  it('waits for a running job, which ends whole, and never starts or marks a second run', async () => {
    const { def, g, seen } = gated('lt-a');
    const app = await startApp([def]);
    await until(() => seen.starts === 1, 'the daily job to start');
    put(app.modules['lt-a'], '// v2\n');
    app.host.checkUpdate();
    expect(healthOf(app.host).code.update).toMatchObject({ what: ['lt-a'], restart: 'ready', jobs: 1 });
    await wait(150);
    expect(app.restarts()).toBe(0);
    expect(seen.signal?.aborted).toBe(false);
    g.open();
    await until(() => app.restarts() === 1, 'the restart after the job');
    expect(seen).toMatchObject({ starts: 1, ends: 1, abortedAtEnd: false });
    // the day was marked once, by the run that finished
    expect(dailyMarks(app.home, 'lt-a')).toEqual({ job: '2026-12-24' });
  });

  it('does not restart by itself when autoRestart is off, or while a failed successor holds it off, but still offers it', async () => {
    const a = defineService({ name: 'lt-a', app: 'lego-tracker', kind: 'local', start: () => undefined });
    const off = await startApp([a], { autoRestart: false });
    put(off.modules['lt-a'], '// v2\n');
    off.host.checkUpdate();
    await wait(100);
    expect(off.restarts()).toBe(0);
    expect(healthOf(off.host).code.update?.restart).toBe('ready');

    const b = defineService({ name: 'lt-b', app: 'lego-tracker', kind: 'local', start: () => undefined });
    const held = await startApp([b], { holdUpdatesUntil: DAY(11) + 3_600_000 });
    put(held.modules['lt-b'], '// v2\n');
    held.host.checkUpdate();
    await wait(100);
    expect(held.restarts()).toBe(0);
    expect(healthOf(held.host).code.update?.what).toEqual(['lt-b']);
  });

  it('holds new jobs only once an update has waited the drain time, and leaves a held day unmarked', async () => {
    const a = gated('lt-a');
    const b = gated('lt-b', '12:00');
    const c = gated('lt-c', '13:00');
    const app = await startApp([a.def, b.def, c.def], { updateDrainMs: 2 * 3_600_000 });
    await until(() => a.seen.starts === 1, 'the first job to start');
    put(app.modules['lt-a'], '// v2\n');
    app.host.checkUpdate();
    expect(healthOf(app.host).code.update?.restart).toBe('ready');

    // 90 minutes on: under the drain time, so the 12:00 job starts although the update waits
    app.clock.at = DAY(12, 30);
    await until(() => b.seen.starts === 1, 'the 12:00 job to start');
    b.g.open();
    await until(() => b.seen.ends === 1, 'the 12:00 job to end');
    expect(app.restarts()).toBe(0);

    // 2 h 30 on: past the drain time, the 13:00 day is not started, not marked, and the restart waits only for the first job
    app.clock.at = DAY(13, 30);
    await wait(150);
    expect(c.seen.starts).toBe(0);
    expect(dailyMarks(app.home, 'lt-c')).toEqual({});
    expect(app.restarts()).toBe(0);
    a.g.open();
    await until(() => app.restarts() === 1, 'the restart after the last running job');
    expect(c.seen.starts).toBe(0);
    expect(dailyMarks(app.home, 'lt-c')).toEqual({});
    expect(dailyMarks(app.home, 'lt-b')).toEqual({ job: '2026-12-24' });
  });

  it('waits for a request a service is answering, and answers 503 to a new one once it restarts', async () => {
    const release = gate();
    const def = defineService({
      name: 'lt-a', app: 'lego-tracker', kind: 'local',
      start: () => ({
        http: async (_req: http.IncomingMessage, res: http.ServerResponse) => {
          await release.p;
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          res.end('done');
        },
      }),
    });
    const app = await startApp([def]);
    const reply = new Promise<{ status: number; text: string }>((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: app.host.port, path: '/services/lt-a/slow', headers: { host: `127.0.0.1:${app.host.port}` } }, (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (c: string) => { text += c; });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text }));
      }).on('error', reject);
    });
    await wait(80);
    put(app.modules['lt-a'], '// v2\n');
    app.host.checkUpdate();
    expect(healthOf(app.host).code.update?.jobs).toBe(1);
    await wait(100);
    expect(app.restarts()).toBe(0);
    release.open();
    expect(await reply).toEqual({ status: 200, text: 'done' });
    await until(() => app.restarts() === 1, 'the restart after the request');
  });

  it('waits for work a service wraps in ctx.work, and for nothing else it started', async () => {
    const g = gate();
    let work: Promise<string> | undefined;
    const def = defineService({
      name: 'lt-a', app: 'lego-tracker', kind: 'local',
      start: (ctx) => { work = ctx.work(async () => { await g.p; return 'scraped'; }); },
    });
    const app = await startApp([def]);
    put(app.modules['lt-a'], '// v2\n');
    app.host.checkUpdate();
    await wait(100);
    expect(app.restarts()).toBe(0);
    g.open();
    expect(await work).toBe('scraped');
    await until(() => app.restarts() === 1, 'the restart after the work');
  });

  it('a leased every() run that is claimed finishes before the restart', async () => {
    const g = gate();
    let starts = 0;
    let ends = 0;
    const def = defineService({
      name: 'lt-a', app: 'lego-tracker', kind: 'leased',
      start: (ctx) => { ctx.every(1000, async () => { starts++; await g.p; ends++; }, { name: 'poll' }); },
    });
    const app = await startApp([def], { leasedEveryMinMs: 1000 });
    await until(() => starts === 1, 'the leased run to start', 4000);
    put(app.modules['lt-a'], '// v2\n');
    app.host.checkUpdate();
    await wait(1200);
    expect(app.restarts()).toBe(0);
    expect(starts).toBe(1);
    g.open();
    await until(() => app.restarts() === 1, 'the restart after the run');
    expect(ends).toBe(1);
  });
});

describe('the tray', () => {
  /** A tray with an app on it; platform linux draws nothing, so nothing is spawned. */
  async function trayApp(restartable = true) {
    const a = defineService({ name: 'lt-a', app: 'brickbudget', kind: 'local', start: () => undefined });
    const app = await startApp([a], { tray: { platform: 'linux' }, restartable });
    setTrayApp(app.home, 'brickbudget', { appId: 'a'.repeat(32), name: 'BrickBudget' });
    await app.host.reload();
    return app;
  }

  it('shows "Restart to update" and the tooltip note when the code on disk is newer, and a click restarts', async () => {
    const g = gate();
    const a = defineService({
      name: 'lt-a', app: 'brickbudget', kind: 'local',
      start: (ctx) => { void ctx.work(() => g.p); },
    });
    const app = await startApp([a], { tray: { platform: 'linux' } });
    setTrayApp(app.home, 'brickbudget', { appId: 'a'.repeat(32), name: 'BrickBudget' });
    await app.host.reload();
    expect(app.host.tray.view('brickbudget')?.menu.some((i) => i.id === UPDATE_ID)).toBe(false);

    put(app.modules['lt-a'], '// v2\n');
    app.host.checkUpdate();
    let view = app.host.tray.view('brickbudget');
    expect(view?.tip.endsWith(' - update ready')).toBe(true);
    // this app's page has never opened its stream, so its menu has no Exit (DK.TRAY.EXIT.UNLINKED) but a greyed note
    // (DK.TRAY.EXIT.GONE), and the entry is the one above it; with Exit the same place (the pure menu spec above)
    expect(view?.menu.some((i) => i.id === 'exit')).toBe(false);
    expect(view?.menu.at(-1)).toMatchObject({ id: 'exit-wait', disabled: true });
    expect(view?.menu.at(-3)).toEqual({ id: UPDATE_ID, text: 'Restart to update', bold: true });

    // a job runs: the click asks for the restart and the entry says it waits
    await app.host.tray.click('brickbudget', UPDATE_ID);
    view = app.host.tray.view('brickbudget');
    expect(view?.tip.endsWith(' - update waits for jobs')).toBe(true);
    expect(view?.menu.at(-3)).toMatchObject({ id: UPDATE_ID, disabled: true });
    expect(app.restarts()).toBe(0);
    g.open();
    await until(() => app.restarts() === 1, 'the restart');
    expect(app.host.tray.view('brickbudget')?.tip.endsWith(' - restarting')).toBe(true);
  });

  it('offers no restart where the host cannot restart itself, and ignores a stale click', async () => {
    const app = await trayApp(false);
    put(app.modules['lt-a'], '// v2\n');
    app.host.checkUpdate();
    expect(app.host.tray.view('brickbudget')?.menu.some((i) => i.id === UPDATE_ID)).toBe(false);
    expect(app.host.tray.canRestart).toBe(false);
    await app.host.tray.click('brickbudget', UPDATE_ID);
    expect(app.restarts()).toBe(0);
  });
});

describe('the restart route and command', () => {
  function post(port: number, route: string, token?: string): Promise<{ status: number; json: Record<string, unknown> }> {
    return new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: route, headers: { host: `127.0.0.1:${port}`, ...(token ? { 'x-desktop-kit-control': token } : {}) } }, (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (c: string) => { text += c; });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, json: JSON.parse(text) as Record<string, unknown> }));
      });
      req.on('error', reject);
      req.end();
    });
  }
  const tokenOf = (home: string): string => (JSON.parse(readFileSync(path.join(home, 'control.json'), 'utf8')) as { token: string }).token;

  it('restarts an idle host on the CLI\'s request, answers first, and refuses without the token', async () => {
    const a = defineService({ name: 'lt-a', app: 'lego-tracker', kind: 'local', start: () => undefined });
    const app = await startApp([a]);
    expect((await post(app.host.port, '/control/restart')).status).toBe(403);
    expect(app.restarts()).toBe(0);
    const r = await post(app.host.port, '/control/restart', tokenOf(app.home));
    expect(r).toEqual({ status: 200, json: { ok: true, restart: 'restarting', jobs: 0 } });
    await until(() => app.restarts() === 1, 'the restart');
  });

  it('with a job running answers "waiting" and holds the next jobs until it has ended', async () => {
    const a = gated('lt-a');
    const b = gated('lt-b', '12:00');
    const app = await startApp([a.def, b.def]);
    await until(() => a.seen.starts === 1, 'the job to start');
    const r = await post(app.host.port, '/control/restart', tokenOf(app.home));
    expect(r.json).toEqual({ ok: true, restart: 'waiting', jobs: 1 });
    expect(healthOf(app.host).code.update).toBeUndefined();
    app.clock.at = DAY(12, 30);
    await wait(150);
    expect(b.seen.starts).toBe(0);
    expect(dailyMarks(app.home, 'lt-b')).toEqual({});
    expect(app.restarts()).toBe(0);
    a.g.open();
    await until(() => app.restarts() === 1, 'the restart');
    expect(a.seen).toMatchObject({ ends: 1, abortedAtEnd: false });
  });

  it('is refused (409) by a host that cannot restart itself', async () => {
    const a = defineService({ name: 'lt-a', app: 'lego-tracker', kind: 'local', start: () => undefined });
    const app = await startApp([a], { restartable: false });
    const r = await post(app.host.port, '/control/restart', tokenOf(app.home));
    expect(r.status).toBe(409);
    expect(app.restarts()).toBe(0);
  });

  it('shows the code, the update and each service\'s loaded code in the CLI status; the restart command reports a wait', async () => {
    const kit = fakeKit('0.2.2');
    const a = gated('lt-a');
    const app = await startApp([a.def], { kitRoot: kit });
    await until(() => a.seen.starts === 1, 'the job to start');
    const env = { ...process.env, DESKTOP_KIT_SERVICE_HOME: app.home };
    const status = async () => { const lines: string[] = []; await main(['status'], { out: (l) => lines.push(l), env }); return lines; };

    let lines = await status();
    expect(lines.some((l) => /^code: 0\.2\.2 \(aaaaaaa\), files of 2026-12-/.test(l))).toBe(true);
    expect(lines.some((l) => /loaded: .*files of 2026-12-/.test(l))).toBe(true);
    expect(lines.some((l) => l.startsWith('update:'))).toBe(false);

    put(path.join(kit, 'dist', 'service', 'index.js'), '// built 2, longer\n');
    app.host.checkUpdate();
    lines = await status();
    expect(lines.find((l) => l.startsWith('update:'))).toMatch(/newer code on disk \(desktop-kit\) since .*run "restart"/);

    const out: string[] = [];
    expect(await main(['restart'], { out: (l) => out.push(l), env })).toBe(0);
    expect(out.join('\n')).toMatch(/restart asked: 1 job still running, the service restarts when they finish/);
    lines = await status();
    expect(lines.find((l) => l.startsWith('update:'))).toMatch(/restarting when the 1 running job finishes/);
    a.g.open();
    await until(() => app.restarts() === 1, 'the restart');
  });

  it('is told by the CLI that a host in a window cannot restart itself, and that none runs', async () => {
    const a = defineService({ name: 'lt-a', app: 'lego-tracker', kind: 'local', start: () => undefined });
    const app = await startApp([a], { restartable: false });
    const env = { ...process.env, DESKTOP_KIT_SERVICE_HOME: app.home };
    const errs: string[] = [];
    expect(await main(['restart'], { err: (l) => errs.push(l), env })).toBe(1);
    expect(errs.join('\n')).toMatch(/runs in a window/);
    await app.host.stop();
    const out: string[] = [];
    expect(await main(['restart'], { out: (l) => out.push(l), env })).toBe(3);
    expect(out).toEqual(['not running']);
  });
});

/** A stand-in for the successor process: a server on the settings' port answering the health route. */
function fakeSuccessor(port: number) {
  const spawned: string[][] = [];
  let server: http.Server | undefined;
  const spawn: SpawnService = (_cmd, args) => {
    spawned.push(args);
    server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, service: 'desktop-kit-service', version: 'next', machine: { id: 'm', name: 'M' }, startedAt: 'now', lease: { mode: 'none', apps: {} }, services: [] }));
      void req;
    });
    server.listen(port, '127.0.0.1');
    return Object.assign(new EventEmitter(), { unref: () => undefined, kill: () => true }) as unknown as ReturnType<SpawnService>;
  };
  return { spawn, spawned, close: () => new Promise<void>((r) => { if (server) server.close(() => r()); else r(); }) };
}

async function freePort(): Promise<number> {
  const s = http.createServer();
  await new Promise<void>((r) => { s.listen(0, '127.0.0.1', r); });
  const { port } = s.address() as { port: number };
  await new Promise((r) => { s.close(r); });
  return port;
}

describe('run --quiet: the service restarts itself', () => {
  async function runner() {
    const home = tempDir();
    const kit = fakeKit();
    const bin = path.join(kit, 'bin', 'desktop-kit-service.mjs');
    const port = await freePort();
    loadHome(home);
    updateSettings(home, (s) => { s.port = port; });
    const env = { ...process.env, DESKTOP_KIT_SERVICE_HOME: home };
    const options = { updateCheckMs: 20, updateSettleMs: 0, tray: false as const, execArgv: [] as string[], nodeOptions: '' };
    return { home, kit, bin, port, env, options };
  }
  const loadHome = (home: string): void => { updateSettings(home, () => undefined); };
  const logText = (home: string): string => (existsSync(path.join(home, 'logs', 'service.log')) ? readFileSync(path.join(home, 'logs', 'service.log'), 'utf8') : '');

  it('starts the successor when the code on disk changed, waits for it to answer and ends', async () => {
    const r = await runner();
    const succ = fakeSuccessor(r.port);
    const done = main(['run', '--quiet'], { env: r.env, bin: r.bin, kitRoot: r.kit, spawn: succ.spawn, successorWaitMs: 5000, host: r.options });
    await until(() => existsSync(path.join(r.home, 'control.json')), 'the service to come up');
    expect(logText(r.home)).toMatch(/code: host 1\.0\.0 \(aaaaaaa\)/);
    put(path.join(r.kit, 'dist', 'service', 'index.js'), '// built 2, longer\n');
    expect(await done).toBe(0);
    expect(succ.spawned).toEqual([[r.bin, 'run', '--quiet']]);
    expect(logText(r.home)).toMatch(/restarting to load desktop-kit/);
    expect(logText(r.home)).toMatch(/the restarted service answers; this process ends/);
    await succ.close();
  });

  it('goes on with the code it has, and tries no second restart soon, when the successor does not come up', async () => {
    const r = await runner();
    let spawns = 0;
    const failing: SpawnService = () => {
      spawns++;
      const child = new EventEmitter();
      setTimeout(() => child.emit('exit', 1), 5);
      return Object.assign(child, { unref: () => undefined, kill: () => true }) as unknown as ReturnType<SpawnService>;
    };
    const done = main(['run', '--quiet'], { env: r.env, bin: r.bin, kitRoot: r.kit, spawn: failing, successorWaitMs: 2000, host: r.options });
    await until(() => existsSync(path.join(r.home, 'control.json')), 'the service to come up');
    const first = readFileSync(path.join(r.home, 'control.json'), 'utf8');
    put(path.join(r.kit, 'dist', 'service', 'index.js'), '// built 2, longer\n');
    await until(() => spawns === 1, 'the successor to be started');
    await until(() => /did not come up/.test(logText(r.home)), 'the failure to be logged');
    // this process starts the service again (a new control.json, a new start time) and does not restart in a loop
    await until(() => existsSync(path.join(r.home, 'control.json')) && readFileSync(path.join(r.home, 'control.json'), 'utf8') !== first, 'the service to come up again');
    await wait(200);
    expect(spawns).toBe(1);
    expect(logText(r.home)).toMatch(/tries no restart for 30 minutes/);
    const out: string[] = [];
    expect(await main(['status'], { env: r.env, out: (l) => out.push(l) })).toBe(0);
    expect(out.find((l) => l.startsWith('update:'))).toMatch(/newer code on disk \(desktop-kit\)/);
    expect(await main(['stop'], { env: r.env, out: () => undefined })).toBe(0);
    expect(await done).toBe(0);
  });

  it('a service in a window (without --quiet) never restarts itself', async () => {
    const r = await runner();
    let spawns = 0;
    const spawn: SpawnService = () => { spawns++; throw new Error('not called'); };
    const done = main(['run'], { env: r.env, bin: r.bin, kitRoot: r.kit, spawn, host: r.options, out: () => undefined });
    await until(() => existsSync(path.join(r.home, 'control.json')), 'the service to come up');
    put(path.join(r.kit, 'dist', 'service', 'index.js'), '// built 2, longer\n');
    await until(() => /newer than the code loaded/.test(logText(r.home)), 'the update to be noticed');
    await wait(100);
    expect(spawns).toBe(0);
    expect(logText(r.home)).toMatch(/restart the service to load it/);
    expect(await main(['stop'], { env: r.env, out: () => undefined })).toBe(0);
    expect(await done).toBe(0);
  });
});
