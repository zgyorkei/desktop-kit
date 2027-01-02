import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  addOrigin, loadSettings, memoryLogger, parseSettings, registerService, removeOrigin, roleOfLease, saveSettings, setServiceOn,
  startServiceHost, updateSettings,
  type ServiceHost, type ServiceHostOptions, type ServiceSettings,
} from '../src/service/index.ts';
import { main } from '../src/service/cli.ts';

// DK.SERVICE.MANIFEST-SYNC: the service registers the modules of every installed app from its desktop-kit.app.json.

const APP = 'demo-app';
const SITE = 'https://good.example.com';

const dirs: string[] = [];
const hosts: ServiceHost[] = [];
const tempDir = (prefix = 'dk-msync-'): string => {
  const d = mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(d);
  return d;
};

afterEach(async () => {
  for (const h of hosts.splice(0)) await h.stop();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(cond: () => boolean, what: string, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await wait(15);
  }
}

/** The host with the manifest sync quiet unless the test asks for a watch or a poll. */
async function startHost(home: string, o: Partial<ServiceHostOptions> = {}) {
  const log = memoryLogger();
  const host = await startServiceHost({
    home, port: 0, log, version: '9.9.9', execArgv: [], nodeOptions: '', dailyCheckMs: 40,
    manifestSync: { watch: false, pollMs: 0 },
    ...o,
  });
  hosts.push(host);
  return { host, log };
}

/** A service module in an app folder: it leaves a marker when it is started. */
function writeModule(appDir: string, rel: string, name: string, kind: 'local' | 'leased' = 'local', app = APP) {
  const file = path.join(appDir, ...rel.split('/'));
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, [
    "import { writeFileSync } from 'node:fs';",
    `export default { name: ${JSON.stringify(name)}, app: ${JSON.stringify(app)}, kind: ${JSON.stringify(kind)},`,
    `  start() { writeFileSync(new URL('./started-${name}.txt', import.meta.url), 'yes'); return {}; } };`,
  ].join('\n'));
  return { file, started: path.join(path.dirname(file), `started-${name}.txt`) };
}

interface ServiceSpec { module: string; roles?: string[]; build?: string[][] }

/** The app's desktop-kit.app.json (the fields the setup program needs, names only). */
function writeManifest(appDir: string, o: { app?: string; services?: ServiceSpec[]; origins?: unknown[]; schema?: number } = {}): string {
  mkdirSync(appDir, { recursive: true });
  const file = path.join(appDir, 'desktop-kit.app.json');
  writeFileSync(file, JSON.stringify({
    schema: o.schema ?? 1, app: o.app ?? APP, name: 'Demo', repo: 'https://github.com/zgyorkei/demo.git',
    services: o.services ?? [], origins: o.origins ?? [],
  }, null, 2));
  return file;
}

/** setup.json: the apps this machine was set up with, and its role. */
function writeSetup(home: string, o: { role?: string; apps?: Record<string, string>; appsFolder?: string; kitFolder?: string } = {}): void {
  writeFileSync(path.join(home, 'setup.json'), JSON.stringify({
    schema: 1,
    ...(o.role ? { role: o.role } : {}),
    apps: Object.fromEntries(Object.entries(o.apps ?? {}).map(([id, folder]) => [id, { folder }])),
    ...(o.appsFolder ? { appsFolder: o.appsFolder } : {}),
    ...(o.kitFolder ? { kit: { folder: o.kitFolder } } : {}),
  }, null, 2));
}

/** A home and an app folder with one module, listed by its manifest, and the setup naming the app. */
function oneApp(modules: Array<{ rel: string; name: string; kind?: 'local' | 'leased'; spec?: Partial<ServiceSpec> }> = [{ rel: 'service/demo-a.mjs', name: 'demo-a' }]) {
  const home = tempDir();
  const app = path.join(tempDir('dk-app-'), APP);
  const made = modules.map((m) => ({ ...m, ...writeModule(app, m.rel, m.name, m.kind) }));
  writeManifest(app, { services: modules.map((m) => ({ module: m.rel, ...m.spec })) });
  writeSetup(home, { role: 'pc', apps: { [APP]: app } });
  return { home, app, made };
}

const warnings = (lines: string[]) => lines.filter((l) => l.startsWith('WARN'));
const about = (lines: string[], text: string) => lines.filter((l) => l.includes(text));

describe('manifest sync: a module a manifest lists is registered by itself', () => {
  it('registers it at start, switched on, runs it, and a second look changes nothing', async () => {
    const { home, made } = oneApp();
    const { host, log } = await startHost(home);
    expect(loadSettings(home).services['demo-a']).toMatchObject({ module: made[0].file, app: APP, kind: 'local', on: true, manifest: APP });
    expect(host.stateOf('demo-a')).toBe('running');
    expect(existsSync(made[0].started)).toBe(true);
    expect(about(log.lines, 'registered demo-a')).toHaveLength(1);
    expect(about(log.lines, 'registered demo-a')[0]).toContain('from the manifest of demo-app');

    const before = readFileSync(path.join(home, 'service.json'), 'utf8');
    await host.reload();
    await host.reload();
    expect(readFileSync(path.join(home, 'service.json'), 'utf8')).toBe(before);
    expect(about(log.lines, 'registered demo-a')).toHaveLength(1);
  });

  it('picks up a module the manifest gains while the service runs, on a reload', async () => {
    const { home, app } = oneApp();
    const { host, log } = await startHost(home);
    const b = writeModule(app, 'service/demo-b.mjs', 'demo-b');
    writeManifest(app, { services: [{ module: 'service/demo-a.mjs' }, { module: 'service/demo-b.mjs' }] });
    await host.reload();
    expect(loadSettings(home).services['demo-b']).toMatchObject({ on: true, manifest: APP });
    expect(host.stateOf('demo-b')).toBe('running');
    expect(existsSync(b.started)).toBe(true);
    expect(about(log.lines, 'registered demo-b')).toHaveLength(1);
  });

  it('registers a leased module and leaves the lease rules to the host: no lease, no run', async () => {
    const { home, made } = oneApp([{ rel: 'service/demo-l.mjs', name: 'demo-l', kind: 'leased' }]);
    const { host } = await startHost(home);
    expect(loadSettings(home).services['demo-l']).toMatchObject({ kind: 'leased', on: true, manifest: APP });
    expect(host.stateOf('demo-l')).not.toBe('running');
    expect(existsSync(made[0].started)).toBe(false);
  });

  it('takes a module registered by hand as it is: off stays off (and is recorded as off by hand), on stays on', async () => {
    const { home, app, made } = oneApp([{ rel: 'service/demo-a.mjs', name: 'demo-a' }, { rel: 'service/demo-b.mjs', name: 'demo-b' }]);
    registerService(home, 'demo-a', { module: made[0].file, app: APP, kind: 'local' }); // off, by hand
    registerService(home, 'demo-b', { module: made[1].file, app: APP, kind: 'local', on: true });
    const { host, log } = await startHost(home);
    expect(loadSettings(home).services['demo-a']).toMatchObject({ on: false, manifest: APP, offByHand: true });
    expect(loadSettings(home).services['demo-b']).toMatchObject({ on: true, manifest: APP });
    expect(loadSettings(home).services['demo-b'].offByHand).toBeUndefined();
    expect(host.stateOf('demo-a')).not.toBe('running');
    expect(host.stateOf('demo-b')).toBe('running');
    expect(about(log.lines, 'took over demo-a')).toHaveLength(1);
    expect(existsSync(path.join(app, 'service', 'started-demo-a.txt'))).toBe(false);
  });
});

describe('manifest sync: a module gone from its manifest', () => {
  it('is switched off and shown as gone, not deleted, and comes back on when it is listed again', async () => {
    const { home, app } = oneApp([{ rel: 'service/demo-a.mjs', name: 'demo-a' }, { rel: 'service/demo-b.mjs', name: 'demo-b' }]);
    const { host, log } = await startHost(home);
    expect(host.stateOf('demo-b')).toBe('running');

    writeManifest(app, { services: [{ module: 'service/demo-a.mjs' }] });
    await host.reload();
    expect(loadSettings(home).services['demo-b']).toMatchObject({ on: false, gone: true, manifest: APP, module: path.join(app, 'service', 'demo-b.mjs') });
    expect(host.stateOf('demo-b')).not.toBe('running');
    expect(host.stateOf('demo-a')).toBe('running');
    expect(about(log.lines, 'demo-b is gone from the manifest of demo-app')).toHaveLength(1);
    expect(existsSync(path.join(app, 'service', 'demo-b.mjs'))).toBe(true);

    await host.reload();
    expect(about(log.lines, 'demo-b is gone')).toHaveLength(1);

    writeManifest(app, { services: [{ module: 'service/demo-a.mjs' }, { module: 'service/demo-b.mjs' }] });
    await host.reload();
    const back = loadSettings(home).services['demo-b'];
    expect(back).toMatchObject({ on: true, manifest: APP });
    expect(back.gone).toBeUndefined();
    expect(host.stateOf('demo-b')).toBe('running');
    expect(about(log.lines, 'demo-b is in the manifest of demo-app again: switched on')).toHaveLength(1);
  });

  it('comes back still off when it was switched off by hand before it went', async () => {
    const { home, app } = oneApp([{ rel: 'service/demo-a.mjs', name: 'demo-a' }, { rel: 'service/demo-b.mjs', name: 'demo-b' }]);
    const { host, log } = await startHost(home);
    setServiceOn(home, 'demo-b', false);
    writeManifest(app, { services: [{ module: 'service/demo-a.mjs' }] });
    await host.reload();
    expect(loadSettings(home).services['demo-b']).toMatchObject({ on: false, gone: true, offByHand: true });
    writeManifest(app, { services: [{ module: 'service/demo-a.mjs' }, { module: 'service/demo-b.mjs' }] });
    await host.reload();
    expect(loadSettings(home).services['demo-b']).toMatchObject({ on: false, offByHand: true });
    expect(loadSettings(home).services['demo-b'].gone).toBeUndefined();
    expect(host.stateOf('demo-b')).not.toBe('running');
    expect(about(log.lines, 'stays off (switched off by hand)')).toHaveLength(1);
  });
});

describe('manifest sync: the switch of this machine wins', () => {
  it('keeps a module switched off by hand off through every sync and a restart, until it is switched on by hand', async () => {
    const { home } = oneApp();
    const first = await startHost(home);
    expect(first.host.stateOf('demo-a')).toBe('running');
    setServiceOn(home, 'demo-a', false);
    await first.host.reload();
    await first.host.reload();
    expect(loadSettings(home).services['demo-a']).toMatchObject({ on: false, offByHand: true, manifest: APP });
    expect(first.host.stateOf('demo-a')).not.toBe('running');
    expect(about(first.log.lines, 'switched on')).toHaveLength(1); // only the first registration said it

    await first.host.stop();
    const second = await startHost(home);
    expect(loadSettings(home).services['demo-a']).toMatchObject({ on: false, offByHand: true });
    expect(second.host.stateOf('demo-a')).not.toBe('running');

    setServiceOn(home, 'demo-a', true);
    await second.host.reload();
    expect(loadSettings(home).services['demo-a']).toMatchObject({ on: true });
    expect(loadSettings(home).services['demo-a'].offByHand).toBeUndefined();
    expect(second.host.stateOf('demo-a')).toBe('running');
  });

  it('registers a module again that was removed by hand (the switch to keep it away is `services off`)', async () => {
    const { home } = oneApp();
    const { host, log } = await startHost(home);
    updateSettings(home, (s) => { delete s.services['demo-a']; });
    await host.reload();
    expect(loadSettings(home).services['demo-a']).toMatchObject({ on: true, manifest: APP });
    expect(about(log.lines, 'registered demo-a')).toHaveLength(2);
  });
});

describe('manifest sync: a module whose file is not there yet', () => {
  it('is listed as pending with the app build command and fails nothing else; built later, it registers', async () => {
    const { home, app } = oneApp();
    const build = [['npm', 'run', 'build:service']];
    writeManifest(app, { services: [{ module: 'service/demo-a.mjs' }, { module: 'service/dist/demo-c.mjs', build }] });
    const { host, log } = await startHost(home);

    const s = loadSettings(home);
    expect(s.services['demo-c']).toBeUndefined();
    expect(host.stateOf('demo-a')).toBe('running');
    expect(s.pending).toEqual([{ app: APP, folder: app, module: 'service/dist/demo-c.mjs', why: 'missing', build }]);
    expect(about(warnings(log.lines), 'npm run build:service')).toHaveLength(1);
    await host.reload();
    expect(about(warnings(log.lines), 'npm run build:service')).toHaveLength(1); // the same complaint is not said again

    const c = writeModule(app, 'service/dist/demo-c.mjs', 'demo-c');
    await host.reload();
    expect(loadSettings(home).pending).toBeUndefined();
    expect(loadSettings(home).services['demo-c']).toMatchObject({ on: true, manifest: APP });
    expect(host.stateOf('demo-c')).toBe('running');
    expect(existsSync(c.started)).toBe(true);
  });

  it('is shown by `services list` with the build command', async () => {
    const { home, app } = oneApp();
    writeManifest(app, { services: [{ module: 'service/demo-a.mjs' }, { module: 'service/dist/demo-c.mjs', build: [['npm', 'run', 'build:service']] }] });
    await startHost(home);
    const lines: string[] = [];
    const out = (l: string) => { lines.push(l); };
    expect(await main(['services', 'list'], { env: { ...process.env, DESKTOP_KIT_SERVICE_HOME: home }, out, err: out })).toBe(0);
    const c = lines.find((l) => l.startsWith('service/dist/demo-c.mjs'));
    expect(c).toBeDefined();
    expect(c).toContain('pending');
    expect(c).toContain('manifest:demo-app');
    expect(c).toContain('npm run build:service');
    expect(c).toContain(app);
    expect(lines.find((l) => l.startsWith('demo-a'))).toContain('running');
  });

  it('keeps a module that does not load as pending with the reason, the others fine, and registers it once it loads', async () => {
    const { home, app } = oneApp();
    writeManifest(app, { services: [{ module: 'service/demo-a.mjs' }, { module: 'service/demo-x.mjs' }] });
    const x = path.join(app, 'service', 'demo-x.mjs');
    writeFileSync(x, "throw new Error('boom at import');\n");
    const { host } = await startHost(home);
    expect(host.stateOf('demo-a')).toBe('running');
    const pending = loadSettings(home).pending ?? [];
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ app: APP, module: 'service/demo-x.mjs', why: 'error' });
    expect(pending[0].error).toContain('boom at import');

    writeModule(app, 'service/demo-x.mjs', 'demo-x');
    const later = new Date(Date.now() + 5000);
    utimesSync(x, later, later);
    await host.reload();
    expect(loadSettings(home).pending).toBeUndefined();
    expect(host.stateOf('demo-x')).toBe('running');
  });
});

describe('manifest sync: origins', () => {
  it('allows the good ones under the checks `origins add` makes and refuses the bad ones one by one', async () => {
    const { home, app } = oneApp();
    const bad = ['https://example.com:443', 'http://evil.example', '*', 'null', 'https://wild*.example.com', 'https://example.org/path', 42];
    writeManifest(app, { services: [{ module: 'service/demo-a.mjs' }], origins: [...bad.slice(0, 3), SITE, ...bad.slice(3), 'https://{site}.example'] });
    const { host, log } = await startHost(home);
    expect(loadSettings(home).origins).toEqual([SITE]);
    expect(loadSettings(home).originsFrom).toEqual({ [SITE]: APP });
    expect(host.stateOf('demo-a')).toBe('running'); // the bad origins did not stop the app
    const w = warnings(log.lines).join('\n');
    for (const o of bad.slice(0, 6)) expect(w).toContain(`refused the origin ${JSON.stringify(o)}`);
    expect(w).toContain('is not text: refused');
    expect(w).not.toContain('{site}'); // a placeholder is the setup's to fill in, not a refusal
    expect(about(log.lines, `allowed the origin ${SITE} from the manifest of demo-app`)).toHaveLength(1);
  });

  it('leaves the origins set by hand alone, and does not allow one for a folder that is not an installed app', async () => {
    const { home, app } = oneApp();
    writeManifest(app, { services: [{ module: 'service/demo-a.mjs' }], origins: [SITE] });
    const stray = path.join(path.dirname(app), 'stray-app');
    writeManifest(stray, { app: 'stray-app', origins: ['https://stray.example.com'] });
    addOrigin(home, 'https://by-hand.example.com');
    const { host } = await startHost(home);
    expect(loadSettings(home).origins).toEqual(['https://by-hand.example.com', SITE]);
    expect(loadSettings(home).originsFrom).toEqual({ [SITE]: APP });

    // the manifest drops its origin: only the one a sync added goes
    writeManifest(app, { services: [{ module: 'service/demo-a.mjs' }], origins: [] });
    await host.reload();
    expect(loadSettings(home).origins).toEqual(['https://by-hand.example.com']);
    expect(loadSettings(home).originsFrom).toBeUndefined();
  });

  it('never allows an origin again that was removed by hand, until it is added by hand', async () => {
    const { home, app } = oneApp();
    writeManifest(app, { services: [{ module: 'service/demo-a.mjs' }], origins: [SITE] });
    const { host } = await startHost(home);
    expect(loadSettings(home).origins).toEqual([SITE]);

    expect(removeOrigin(home, SITE)).toBe(true);
    expect(loadSettings(home).originsOff).toEqual([SITE]);
    await host.reload();
    await host.reload();
    expect(loadSettings(home).origins).toEqual([]);

    addOrigin(home, SITE);
    expect(loadSettings(home).originsOff).toBeUndefined();
    await host.reload();
    expect(loadSettings(home).origins).toEqual([SITE]);
    expect(loadSettings(home).originsFrom).toBeUndefined(); // by hand now: the manifest does not own it

    writeManifest(app, { services: [{ module: 'service/demo-a.mjs' }], origins: [] });
    await host.reload();
    expect(loadSettings(home).origins).toEqual([SITE]);
  });

  it('shows where each origin came from in `origins list`', async () => {
    const { home, app } = oneApp();
    writeManifest(app, { services: [{ module: 'service/demo-a.mjs' }], origins: [SITE] });
    addOrigin(home, 'https://by-hand.example.com');
    await startHost(home);
    const lines: string[] = [];
    const out = (l: string) => { lines.push(l); };
    expect(await main(['origins', 'list'], { env: { ...process.env, DESKTOP_KIT_SERVICE_HOME: home }, out, err: out })).toBe(0);
    expect(lines.find((l) => l.startsWith(SITE))).toMatch(/manifest:demo-app$/);
    expect(lines.find((l) => l.startsWith('https://by-hand.example.com'))).toMatch(/by hand$/);
  });
});

describe('manifest sync: which apps count', () => {
  it('ignores a folder that is not an installed app, even beside an installed one, and a manifest under another name', async () => {
    const { home, app } = oneApp();
    const stray = path.join(path.dirname(app), 'stray-app');
    writeModule(stray, 'service/stray.mjs', 'stray', 'local', 'stray-app');
    writeManifest(stray, { app: 'stray-app', services: [{ module: 'service/stray.mjs' }], origins: ['https://stray.example.com'] });
    // setup.json calls this folder "other-app" but its manifest is of demo-app's twin: ignored
    const liar = path.join(path.dirname(app), 'liar');
    writeModule(liar, 'service/liar.mjs', 'liar', 'local', 'liar');
    writeManifest(liar, { app: 'liar-app', services: [{ module: 'service/liar.mjs' }] });
    writeSetup(home, { role: 'pc', apps: { [APP]: app, 'other-app': liar, relative: 'stray-app' } });
    const { host, log } = await startHost(home);
    const s = loadSettings(home);
    expect(Object.keys(s.services)).toEqual(['demo-a']);
    expect(s.origins).toEqual([]);
    expect(host.stateOf('stray')).toBeUndefined();
    expect(host.stateOf('liar')).toBeUndefined();
    expect(about(log.lines, 'installed apps with a manifest: demo-app')).toHaveLength(1);
    expect(warnings(log.lines).join('\n')).toContain('is of the app liar-app, the setup calls that folder other-app: it is ignored');
  });

  it('finds the apps in the apps folder through the catalog, and not a folder beside them that the catalog does not list', async () => {
    const home = tempDir();
    const kit = tempDir('dk-kit-');
    mkdirSync(path.join(kit, 'catalog'), { recursive: true });
    writeFileSync(path.join(kit, 'catalog', 'apps.json'), JSON.stringify({
      schema: 1, apps: [{ id: APP, name: 'Demo', repo: 'https://github.com/zgyorkei/demo.git', folder: 'demo-checkout' }],
    }));
    const apps = tempDir('dk-apps-');
    const made = writeModule(path.join(apps, 'demo-checkout'), 'service/demo-a.mjs', 'demo-a');
    writeManifest(path.join(apps, 'demo-checkout'), { services: [{ module: 'service/demo-a.mjs' }] });
    writeModule(path.join(apps, 'unlisted'), 'service/unlisted.mjs', 'unlisted', 'local', 'unlisted');
    writeManifest(path.join(apps, 'unlisted'), { app: 'unlisted', services: [{ module: 'service/unlisted.mjs' }] });
    writeSetup(home, { role: 'pc', appsFolder: apps, kitFolder: kit });
    const { host } = await startHost(home);
    expect(Object.keys(loadSettings(home).services)).toEqual(['demo-a']);
    expect(host.stateOf('demo-a')).toBe('running');
    expect(existsSync(made.started)).toBe(true);
  });

  it('finds the app of a module registered by hand (this PC was set up partly by hand), and only that app', async () => {
    const home = tempDir();
    const parent = tempDir('dk-apps-');
    const app = path.join(parent, APP);
    const a = writeModule(app, 'service/demo-a.mjs', 'demo-a');
    writeModule(app, 'service/demo-b.mjs', 'demo-b');
    writeManifest(app, { services: [{ module: 'service/demo-a.mjs' }, { module: 'service/demo-b.mjs' }], origins: [SITE] });
    writeModule(path.join(parent, 'neighbour'), 'service/n.mjs', 'neighbour', 'local', 'neighbour');
    writeManifest(path.join(parent, 'neighbour'), { app: 'neighbour', services: [{ module: 'service/n.mjs' }] });
    registerService(home, 'demo-a', { module: a.file, app: APP, kind: 'local', on: true });
    const { host } = await startHost(home);
    expect(Object.keys(loadSettings(home).services).sort()).toEqual(['demo-a', 'demo-b']);
    expect(loadSettings(home).services['demo-b']).toMatchObject({ on: true, manifest: APP });
    expect(loadSettings(home).origins).toEqual([SITE]);
    expect(host.stateOf('demo-b')).toBe('running');
  });

  it('does nothing without setup.json and without a registered module, and does not scan the disk', async () => {
    const home = tempDir();
    const parent = tempDir('dk-apps-');
    writeModule(path.join(parent, APP), 'service/demo-a.mjs', 'demo-a');
    writeManifest(path.join(parent, APP), { services: [{ module: 'service/demo-a.mjs' }] });
    const { log } = await startHost(home);
    expect(Object.keys(loadSettings(home).services)).toEqual([]);
    expect(about(log.lines, 'no installed app with a manifest found')).toHaveLength(1);
  });
});

describe('manifest sync: the role of this machine', () => {
  const twoRoles = (home: string, app: string) => {
    const a = writeModule(app, 'service/demo-a.mjs', 'demo-a');
    writeModule(app, 'service/demo-mini.mjs', 'demo-mini');
    writeModule(app, 'service/demo-solo.mjs', 'demo-solo');
    writeManifest(app, {
      services: [
        { module: 'service/demo-a.mjs' },
        { module: 'service/demo-mini.mjs', roles: ['mini'] },
        { module: 'service/demo-solo.mjs', roles: ['solo'] },
      ],
    });
    registerService(home, 'demo-a', { module: a.file, app: APP, kind: 'local', on: true });
  };

  it('takes the role from setup.json when it names one', async () => {
    const home = tempDir();
    twoRoles(home, path.join(tempDir('dk-apps-'), APP));
    writeSetup(home, { role: 'mini' });
    await startHost(home);
    expect(Object.keys(loadSettings(home).services).sort()).toEqual(['demo-a', 'demo-mini']);
  });

  it('infers the role from the lease setting when setup.json names none: solo', async () => {
    const home = tempDir();
    twoRoles(home, path.join(tempDir('dk-apps-'), APP));
    updateSettings(home, (s) => { s.lease = 'solo'; });
    const { log } = await startHost(home);
    expect(Object.keys(loadSettings(home).services).sort()).toEqual(['demo-a', 'demo-solo']);
    expect(about(log.lines, '(this machine is solo)')).toHaveLength(1);
  });

  it('infers the role from the lease setting: the preferred holder of the shared lease is the mini PC, any other machine the own PC', () => {
    expect(roleOfLease('solo')).toBe('solo');
    expect(roleOfLease('none')).toBe('pc');
    expect(roleOfLease({ module: 'x.mjs' })).toBe('pc');
    expect(roleOfLease({ firestore: { preferred: true, apps: {} } })).toBe('mini');
    expect(roleOfLease({ firestore: { preferred: false, apps: {} } })).toBe('pc');
  });

  it('takes the role the host is given when neither tells it', async () => {
    const home = tempDir();
    twoRoles(home, path.join(tempDir('dk-apps-'), APP));
    await startHost(home, { manifestSync: { watch: false, pollMs: 0, role: 'mini' } });
    expect(Object.keys(loadSettings(home).services).sort()).toEqual(['demo-a', 'demo-mini']);
  });
});

describe('manifest sync: a manifest that cannot be trusted', () => {
  it('refuses a manifest with key-like text and changes nothing of its app', async () => {
    const { home, app } = oneApp();
    const { host, log } = await startHost(home);
    expect(host.stateOf('demo-a')).toBe('running');
    // the mark of a private key, built from pieces so this file carries none
    const marker = ['-----BEGIN', 'PRIV' + 'ATE', 'KEY-----'].join(' ');
    writeModule(app, 'service/demo-b.mjs', 'demo-b');
    const file = writeManifest(app, { services: [{ module: 'service/demo-a.mjs' }, { module: 'service/demo-b.mjs' }] });
    writeFileSync(file, readFileSync(file, 'utf8').replace('"name": "Demo"', `"name": "Demo", "note": ${JSON.stringify(marker)}`));
    await host.reload();
    const s = loadSettings(home);
    expect(s.services['demo-b']).toBeUndefined();
    expect(s.services['demo-a']).toMatchObject({ on: true });
    expect(s.services['demo-a'].gone).toBeUndefined();
    expect(host.stateOf('demo-a')).toBe('running');
    expect(warnings(log.lines).join('\n')).toContain('looks like a key');
    expect(log.lines.join('\n')).not.toContain('BEGIN');
  });

  it('leaves what it registered alone when the manifest is broken JSON or breaks a rule, and follows it once repaired', async () => {
    const { home, app } = oneApp();
    const { host, log } = await startHost(home);
    const file = path.join(app, 'desktop-kit.app.json');

    writeFileSync(file, '{ "schema": 1, "app": ');
    await host.reload();
    expect(loadSettings(home).services['demo-a']).toMatchObject({ on: true, manifest: APP });
    expect(loadSettings(home).services['demo-a'].gone).toBeUndefined();
    expect(host.stateOf('demo-a')).toBe('running');
    expect(warnings(log.lines).join('\n')).toContain('is not valid JSON');

    writeManifest(app, { schema: 2, services: [] });
    await host.reload();
    expect(loadSettings(home).services['demo-a'].gone).toBeUndefined();
    expect(warnings(log.lines).join('\n')).toContain('is not a valid manifest');

    writeModule(app, 'service/demo-b.mjs', 'demo-b');
    writeManifest(app, { services: [{ module: 'service/demo-a.mjs' }, { module: 'service/demo-b.mjs' }] });
    await host.reload();
    expect(loadSettings(home).services['demo-b']).toMatchObject({ on: true });
  });

  it('does not let a module with a bad definition stop the host: it is pending with the reason, the rest runs', async () => {
    const { home, app } = oneApp();
    writeFileSync(path.join(app, 'service', 'demo-bad.mjs'), 'export default { name: 7 };\n');
    writeManifest(app, { services: [{ module: 'service/demo-a.mjs' }, { module: 'service/demo-bad.mjs' }] });
    const { host } = await startHost(home);
    expect(host.stateOf('demo-a')).toBe('running');
    expect(loadSettings(home).pending?.[0]).toMatchObject({ module: 'service/demo-bad.mjs', why: 'error' });
  });
});

describe('manifest sync: a manifest that changes while the service runs', () => {
  const addModule = (app: string) => {
    const b = writeModule(app, 'service/demo-b.mjs', 'demo-b');
    writeManifest(app, { services: [{ module: 'service/demo-a.mjs' }, { module: 'service/demo-b.mjs' }] });
    return b;
  };

  it('is seen by the file watch', async () => {
    const { home, app } = oneApp();
    const { host } = await startHost(home, { manifestSync: { watch: true, pollMs: 0, debounceMs: 20 } });
    expect(loadSettings(home).services['demo-b']).toBeUndefined();
    const b = addModule(app);
    await until(() => loadSettings(home).services['demo-b'] !== undefined && host.stateOf('demo-b') === 'running', 'the watch to register demo-b');
    expect(existsSync(b.started)).toBe(true);
  });

  it('is seen by the slow poll when there is no watch', async () => {
    const { home, app } = oneApp();
    const { host } = await startHost(home, { manifestSync: { watch: false, pollMs: 40 } });
    expect(loadSettings(home).services['demo-b']).toBeUndefined();
    addModule(app);
    await until(() => loadSettings(home).services['demo-b'] !== undefined && host.stateOf('demo-b') === 'running', 'the poll to register demo-b');
  });

  it('is not looked at when the sync is off: the registered modules are all there is', async () => {
    const { home, app } = oneApp();
    const { host } = await startHost(home, { manifestSync: false });
    expect(loadSettings(home).services).toEqual({});
    addModule(app);
    await host.reload();
    expect(loadSettings(home).services).toEqual({});
  });

  it('follows a module built after the start through the poll (a missing file turns up)', async () => {
    const { home, app } = oneApp();
    writeManifest(app, { services: [{ module: 'service/demo-a.mjs' }, { module: 'service/dist/demo-c.mjs', build: [['npm', 'run', 'build']] }] });
    const { host } = await startHost(home, { manifestSync: { watch: false, pollMs: 40 } });
    expect(loadSettings(home).pending).toHaveLength(1);
    writeModule(app, 'service/dist/demo-c.mjs', 'demo-c');
    await until(() => host.stateOf('demo-c') === 'running', 'the poll to register the built module');
    expect(loadSettings(home).pending).toBeUndefined();
  });
});

describe('manifest sync: what the CLI shows and the settings file keeps', () => {
  it('lists where each service came from, what is gone and what is off by hand', async () => {
    const { home, app } = oneApp([{ rel: 'service/demo-a.mjs', name: 'demo-a' }, { rel: 'service/demo-b.mjs', name: 'demo-b' }, { rel: 'service/demo-c.mjs', name: 'demo-c' }]);
    const hand = writeModule(path.join(tempDir('dk-hand-'), 'hand-app'), 'svc.mjs', 'by-hand-svc', 'local', 'hand-app');
    registerService(home, 'by-hand-svc', { module: hand.file, app: 'hand-app', kind: 'local', on: true });
    const { host } = await startHost(home);
    setServiceOn(home, 'demo-c', false);
    writeManifest(app, { services: [{ module: 'service/demo-a.mjs' }, { module: 'service/demo-c.mjs' }] });
    await host.reload();

    const lines: string[] = [];
    const out = (l: string) => { lines.push(l); };
    expect(await main(['services', 'list'], { env: { ...process.env, DESKTOP_KIT_SERVICE_HOME: home }, out, err: out })).toBe(0);
    const row = (name: string) => lines.find((l) => l.startsWith(`${name} `)) ?? '';
    expect(row('demo-a')).toMatch(/\bon\b.*manifest:demo-app/);
    expect(row('by-hand-svc')).toContain('by hand');
    expect(row('by-hand-svc')).not.toContain('manifest:');
    expect(row('demo-b')).toMatch(/\boff\b.*manifest:demo-app/);
    expect(row('demo-b')).toContain('gone from its manifest');
    expect(row('demo-c')).toContain('off by hand');
  });

  it('warns on `services remove` that the manifest registers a module again, and offers `services off`', async () => {
    const { home } = oneApp();
    const { host } = await startHost(home);
    const lines: string[] = [];
    const out = (l: string) => { lines.push(l); };
    const env = { ...process.env, DESKTOP_KIT_SERVICE_HOME: home };
    expect(await main(['services', 'remove', 'demo-a'], { env, out, err: out })).toBe(0);
    expect(lines.join('\n')).toContain('the manifest of demo-app lists it');
    expect(lines.join('\n')).toContain('services off demo-a');
    expect(host.stateOf('demo-a')).toBeDefined();
  });

  it('reads a service.json from before the sync (no manifest, offByHand, gone, originsFrom, originsOff, pending) as registered by hand', () => {
    const file = path.join(tempDir(), 'x.mjs');
    const s = parseSettings({
      machine: { id: '0b1a7c2e-1111-4222-8333-944455556666', name: 'PC' },
      port: 47380,
      origins: [SITE],
      services: { 'lt-prices': { module: file, app: 'lego-tracker', kind: 'leased', on: true } },
      lease: 'none',
    });
    expect(s.services['lt-prices']).toEqual({ module: file, app: 'lego-tracker', kind: 'leased', on: true });
    expect(s.originsFrom).toBeUndefined();
    expect(s.originsOff).toBeUndefined();
    expect(s.pending).toBeUndefined();
  });

  it('round-trips the new fields and drops what is not well formed', () => {
    const home = tempDir();
    const file = path.join(home, 'x.mjs');
    const base = loadSettings(home);
    const settings: ServiceSettings = {
      ...base,
      origins: [SITE],
      originsFrom: { [SITE]: APP },
      originsOff: ['https://off.example.com'],
      services: { 'demo-a': { module: file, app: APP, kind: 'local', on: false, manifest: APP, offByHand: true, gone: true } },
      pending: [{ app: APP, folder: home, module: 'service/dist/c.mjs', why: 'missing', build: [['npm', 'run', 'build']] }],
    };
    saveSettings(home, settings);
    expect(loadSettings(home)).toMatchObject({
      origins: [SITE], originsFrom: { [SITE]: APP }, originsOff: ['https://off.example.com'],
      services: { 'demo-a': { on: false, manifest: APP, offByHand: true, gone: true } },
      pending: [{ app: APP, folder: home, module: 'service/dist/c.mjs', why: 'missing', build: [['npm', 'run', 'build']] }],
    });
    const raw = JSON.parse(readFileSync(path.join(home, 'service.json'), 'utf8')) as Record<string, unknown>;
    raw.originsFrom = { [SITE]: APP, 'https://not-allowed.example.com': APP, 'https://x.example.com': 5 };
    raw.originsOff = ['*', 'https://off.example.com', 7];
    raw.pending = [{ app: 'Bad Name', folder: home, module: 'a.mjs', why: 'missing' }, { app: APP, folder: 'relative', module: 'a.mjs', why: 'missing' }, { app: APP, folder: home, module: 'a.mjs', why: 'other' }];
    const s = parseSettings(raw);
    expect(s.originsFrom).toEqual({ [SITE]: APP });
    expect(s.originsOff).toEqual(['https://off.example.com']);
    expect(s.pending).toBeUndefined();
  });
});
