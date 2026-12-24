import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_PORT, assertLoopbackHost, assertNoInspector, autostartShortcut, checkRequest, defineService, dueDay, isOn,
  listenLoopback, loadSettings, memoryLogger, noLease, normalizeOrigin, parseSettings, publicMessage, redact, registerService,
  saveSettings, serviceHome, setServiceOn, soloLease, startServiceHost, fileLogger, addOrigin, updateSettings,
  type Lease, type LeaseState, type RunningService, type ServiceDefinition, type ServiceHost, type ServiceHostOptions,
} from '../src/service/index.ts';
import { main } from '../src/service/cli.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERCEL = 'https://lego-tracker.vercel.app';

const dirs: string[] = [];
const hosts: ServiceHost[] = [];
const tempDir = (prefix = 'dk-service-'): string => {
  const d = mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(d);
  return d;
};

afterEach(async () => {
  for (const h of hosts.splice(0)) await h.stop();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

interface Reply { status: number; headers: http.IncomingHttpHeaders; text: string; json: unknown }

/** The parts of the health answer these tests read. */
interface Health { app: unknown; lease: { apps: Record<string, unknown> }; services: Array<{ name: string; note?: string }> }
const healthOf = (r: Reply): Health => r.json as Health;

/** A request to 127.0.0.1 with full control of the headers (Host included). */
function request(port: number, o: { method?: string; path?: string; headers?: Record<string, string> } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: o.method ?? 'GET', path: o.path ?? '/', headers: { host: `127.0.0.1:${port}`, ...o.headers } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => { text += c; });
      res.on('end', () => {
        let json: unknown;
        try { json = JSON.parse(text); } catch { json = undefined; }
        resolve({ status: res.statusCode ?? 0, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

async function startHost(home: string, o: Partial<ServiceHostOptions> = {}) {
  const log = memoryLogger();
  const host = await startServiceHost({ home, port: 0, log, version: '9.9.9', execArgv: [], nodeOptions: '', dailyCheckMs: 40, ...o });
  hosts.push(host);
  return { host, log };
}

/** A service that counts its starts and stops and answers its routes with the path it was given. */
function counted(name: string, kind: 'leased' | 'local', app = 'lego-tracker') {
  const calls = { start: 0, stop: 0 };
  const def = defineService({
    name, app, kind,
    start: () => {
      calls.start++;
      return {
        stop: () => { calls.stop++; },
        http: (req: http.IncomingMessage, res: http.ServerResponse) => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ name, url: req.url }));
        },
      };
    },
  });
  return { def, calls };
}

/** A lease the test holds and lets go of by hand. */
function handLease() {
  const holds = new Map<string, boolean>();
  const listeners = new Set<(app: string) => void | Promise<unknown>>();
  const log = { want: [] as string[], release: [] as string[], claims: [] as string[] };
  let claimAnswer = true;
  const lease: Lease = {
    mode: 'test',
    state: (app): LeaseState => (holds.get(app) ? { holds: true, holder: { id: 'm-1', name: 'MINI' }, expiresAt: Date.UTC(2026, 10, 20, 12) } : { holds: false, holder: { id: 'm-2', name: 'OTHER' } }),
    want: (app) => { log.want.push(app); },
    release: (app) => { log.release.push(app); return Promise.resolve(); },
    claimRun: (app, job, slot) => { log.claims.push(`${app} ${job} ${slot}`); return Promise.resolve(claimAnswer); },
    onChange: (l) => { listeners.add(l); return () => listeners.delete(l); },
    close: async () => {},
  };
  const set = (app: string, value: boolean) => {
    holds.set(app, value);
    for (const l of listeners) void l(app);
  };
  return { lease, set, log, answerClaims: (v: boolean) => { claimAnswer = v; } };
}

/** A service module on disk that leaves a marker when it is imported and another when it is started. */
function moduleOnDisk(name: string, kind = 'local', defines = name): { file: string; imported: string; started: string } {
  const dir = tempDir('dk-service-mod-');
  const file = path.join(dir, `${name}.mjs`);
  writeFileSync(file, [
    "import { writeFileSync } from 'node:fs';",
    "writeFileSync(new URL('./imported.txt', import.meta.url), 'yes');",
    `export default { name: ${JSON.stringify(defines)}, app: 'lego-tracker', kind: ${JSON.stringify(kind)},`,
    "  start() { writeFileSync(new URL('./started.txt', import.meta.url), 'yes'); return {}; } };",
  ].join('\n'));
  return { file, imported: path.join(dir, 'imported.txt'), started: path.join(dir, 'started.txt') };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Waits until `cond` holds (the host follows a lease change or a timer on its own). */
async function until(cond: () => boolean, what: string, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await wait(10);
  }
}

/** A port nothing listens on just now. */
async function freePort(): Promise<number> {
  const s = http.createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address() as { port: number };
  await new Promise((r) => s.close(r));
  return port;
}

/** A text and its JSON-escaped form (a Windows folder appears with doubled backslashes in a JSON body). */
const bothForms = (s: string): string[] => [s, JSON.stringify(s).slice(1, -1)];

describe('the switch (a file in the user profile)', () => {
  it('is written fresh the first time: this machine named, nothing registered, nothing on, no lease', () => {
    const home = tempDir();
    const s = loadSettings(home);
    expect(s.machine.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(s.machine.name).toBe(os.hostname());
    expect({ port: s.port, origins: s.origins, services: s.services, lease: s.lease }).toEqual({ port: DEFAULT_PORT, origins: [], services: {}, lease: 'none' });
    expect(existsSync(path.join(home, 'service.json'))).toBe(true);
    // the same machine id on the next read
    expect(loadSettings(home).machine.id).toBe(s.machine.id);
  });

  it('keeps a registered service off until it is switched on, and the switch persists', () => {
    const home = tempDir();
    registerService(home, 'lt-prices', { module: path.join(home, 'x.mjs'), app: 'lego-tracker', kind: 'leased' });
    expect(isOn(loadSettings(home), 'lt-prices')).toBe(false);
    setServiceOn(home, 'lt-prices', true);
    expect(isOn(loadSettings(home), 'lt-prices')).toBe(true);
    // registering it again (a new module path) keeps the switch
    registerService(home, 'lt-prices', { module: path.join(home, 'y.mjs') });
    expect(loadSettings(home).services['lt-prices']).toMatchObject({ on: true, module: path.join(home, 'y.mjs'), kind: 'leased' });
    setServiceOn(home, 'lt-prices', false);
    expect(isOn(loadSettings(home), 'lt-prices')).toBe(false);
    expect(isOn(loadSettings(home), 'never-registered')).toBe(false);
    expect(() => setServiceOn(home, 'never-registered', true)).toThrow(/no service never-registered/);
  });

  it('fails closed: anything but "on": true is off, a relative module stays off, a bad name is dropped', () => {
    const warnings: string[] = [];
    const s = parseSettings({
      machine: { id: 'm', name: 'PC' },
      services: {
        a: { on: 'yes' }, b: { on: 1 }, c: {}, d: { on: true, module: 'relative/x.mjs' }, 'Bad Name': { on: true },
        e: { on: true, module: path.resolve('/abs/e.mjs') },
      },
    }, (m) => warnings.push(m));
    expect(['a', 'b', 'c', 'd'].map((n) => isOn(s, n))).toEqual([false, false, false, false]);
    expect(isOn(s, 'e')).toBe(true);
    expect(s.services['Bad Name']).toBeUndefined();
    expect(warnings.length).toBe(2);
  });

  it('is never kept in a repository', () => {
    expect(() => loadSettings(path.join(repoRoot, 'service-settings'))).toThrow(/inside the repository/);
    expect(existsSync(path.join(repoRoot, 'service-settings'))).toBe(false);
  });

  it('lives in the local (not roaming) profile, or where DESKTOP_KIT_SERVICE_HOME says', () => {
    expect(serviceHome({ DESKTOP_KIT_SERVICE_HOME: path.join(os.tmpdir(), 'x') })).toBe(path.join(os.tmpdir(), 'x'));
    if (process.platform === 'win32') {
      expect(serviceHome({ LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local', APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }))
        .toBe('C:\\Users\\u\\AppData\\Local\\desktop-kit\\service');
    }
  });

  it('drops origins it would not allow from the file, and refuses to add them', () => {
    const home = tempDir();
    const s = loadSettings(home);
    saveSettings(home, { ...s, origins: [VERCEL, '*', 'http://evil.example', `${VERCEL}/`] });
    expect(loadSettings(home).origins).toEqual([VERCEL]);
    expect(() => addOrigin(home, 'null')).toThrow();
  });
});

describe('binding to 127.0.0.1 only', () => {
  it('refuses every other host', () => {
    for (const h of ['0.0.0.0', '::', '::1', 'localhost', '127.0.0.2', '192.168.1.10', '', undefined, null]) {
      expect(() => assertLoopbackHost(h), String(h)).toThrow(/127\.0\.0\.1 only/);
    }
    expect(() => assertLoopbackHost('127.0.0.1')).not.toThrow();
  });

  it('refuses before a socket is opened or a file written', async () => {
    const home = tempDir();
    for (const host of ['0.0.0.0', '::', 'localhost']) {
      await expect(startServiceHost({ home, port: 0, host, log: memoryLogger(), execArgv: [], nodeOptions: '' })).rejects.toThrow(/127\.0\.0\.1 only/);
    }
    expect(existsSync(path.join(home, 'service.json'))).toBe(false);
    expect(existsSync(path.join(home, 'control.json'))).toBe(false);
    const server = http.createServer();
    await expect(listenLoopback(server, 0, '0.0.0.0')).rejects.toThrow(/127\.0\.0\.1 only/);
    expect(server.listening).toBe(false);
  });

  it('refuses a host in the settings file', async () => {
    const home = tempDir();
    writeFileSync(path.join(home, 'service.json'), JSON.stringify({ machine: { id: 'm', name: 'PC' }, host: '0.0.0.0' }));
    await expect(startHost(home)).rejects.toThrow(/refused the host "0.0.0.0"/);
  });

  it('listens on 127.0.0.1', async () => {
    const { host } = await startHost(tempDir());
    const a = host.server.address();
    expect(typeof a === 'object' && a?.address).toBe('127.0.0.1');
    expect(host.url).toBe(`http://127.0.0.1:${host.port}`);
  });

  it('refuses to run with a Node inspector (a debugging port)', async () => {
    expect(() => assertNoInspector(['--inspect=9229'], '')).toThrow(/inspector/);
    expect(() => assertNoInspector([], '--max-old-space-size=4096 --inspect-brk')).toThrow(/inspector/);
    expect(() => assertNoInspector(['--enable-source-maps'], '--max-old-space-size=4096')).not.toThrow();
    await expect(startServiceHost({ home: tempDir(), port: 0, log: memoryLogger(), execArgv: ['--inspect'], nodeOptions: '' })).rejects.toThrow(/inspector/);
  });
});

describe('the origin check', () => {
  it('lets only https origins (and http on loopback) into the list', () => {
    expect(normalizeOrigin(VERCEL)).toBe(VERCEL);
    expect(normalizeOrigin(`${VERCEL}/`)).toBe(VERCEL);
    expect(normalizeOrigin('HTTPS://Lego-Tracker.Vercel.App')).toBe(VERCEL);
    expect(normalizeOrigin('http://localhost:5173')).toBe('http://localhost:5173');
    for (const bad of ['*', 'null', 'http://lego-tracker.vercel.app', `${VERCEL}/path`, `${VERCEL}?q=1`, 'https://u:p@x.vercel.app', 'https://*.vercel.app', 'file:///C:/x', 'not an origin']) {
      expect(() => normalizeOrigin(bad), bad).toThrow();
    }
  });

  it('checks the Host (DNS rebinding) and the Origin, parsed and exact', () => {
    const port = 47380;
    const req = (headers: Record<string, string>) => checkRequest({ headers: { host: `127.0.0.1:${port}`, ...headers } }, port, [VERCEL]);
    expect(req({})).toEqual({ ok: true });
    expect(req({ host: `localhost:${port}` })).toEqual({ ok: true });
    for (const host of [`evil.example:${port}`, '127.0.0.1:1234', '127.0.0.1', `[::1]:${port}`]) expect(req({ host }).ok, host).toBe(false);
    expect(checkRequest({ headers: {} }, port, [VERCEL]).ok).toBe(false);
    expect(req({ origin: VERCEL })).toEqual({ ok: true, origin: VERCEL });
    expect(req({ origin: 'http://127.0.0.1:5173' })).toEqual({ ok: true, origin: 'http://127.0.0.1:5173' });
    for (const origin of ['https://evil.example', 'null', `${VERCEL}.evil.example`, 'https://lego-tracker.vercel.app:8443', 'http://lego-tracker.vercel.app', `${VERCEL}/`, 'http://localhost:5173']) {
      expect(req({ origin }), origin).toEqual({ ok: false, status: 403, reason: 'Origin not allowed' });
    }
    expect(req({ 'sec-fetch-site': 'cross-site' }).ok).toBe(false);
  });

  it('answers a listed origin with its own CORS headers and refuses others with none', async () => {
    const home = tempDir();
    addOrigin(home, VERCEL);
    const { host } = await startHost(home);
    const ok = await request(host.port, { path: '/health', headers: { origin: VERCEL } });
    expect(ok.status).toBe(200);
    expect(ok.headers['access-control-allow-origin']).toBe(VERCEL);
    expect(ok.headers.vary).toBe('Origin');
    expect(ok.headers['access-control-allow-credentials']).toBeUndefined();

    const no = await request(host.port, { path: '/health', headers: { origin: 'https://evil.example' } });
    expect(no.status).toBe(403);
    expect(no.headers['access-control-allow-origin']).toBeUndefined();
    expect(no.text).not.toContain('machine');

    const rebound = await request(host.port, { path: '/health', headers: { host: `evil.example:${host.port}` } });
    expect(rebound.status).toBe(403);
    expect(rebound.text).not.toContain('machine');
  });

  it('answers a listed origin\'s preflight, with Chrome\'s private network consent when asked', async () => {
    const home = tempDir();
    addOrigin(home, VERCEL);
    const { host } = await startHost(home);
    const pre = await request(host.port, {
      method: 'OPTIONS', path: '/health',
      headers: { origin: VERCEL, 'access-control-request-method': 'GET', 'access-control-request-private-network': 'true' },
    });
    expect(pre.status).toBe(204);
    expect(pre.headers['access-control-allow-origin']).toBe(VERCEL);
    expect(pre.headers['access-control-allow-private-network']).toBe('true');
    const denied: Record<string, string>[] = [
      { origin: 'https://evil.example', 'access-control-request-method': 'GET' },
      { origin: VERCEL, 'access-control-request-method': 'DELETE' },
      { origin: VERCEL, 'access-control-request-method': 'POST', 'access-control-request-headers': 'x-desktop-kit-control' },
    ];
    for (const headers of denied) {
      const r = await request(host.port, { method: 'OPTIONS', path: '/health', headers });
      expect(r.status, JSON.stringify(headers)).toBe(403);
      expect(r.headers['access-control-allow-origin']).toBeUndefined();
    }
    const control = await request(host.port, { method: 'OPTIONS', path: '/control/reload', headers: { origin: VERCEL, 'access-control-request-method': 'POST' } });
    expect(control.status).toBe(403);
  });

  it('follows an origin added while it runs, after a reload', async () => {
    const home = tempDir();
    const { host } = await startHost(home);
    expect((await request(host.port, { path: '/health', headers: { origin: VERCEL } })).status).toBe(403);
    addOrigin(home, VERCEL);
    await host.reload();
    expect((await request(host.port, { path: '/health', headers: { origin: VERCEL } })).status).toBe(200);
  });
});

describe('the health route', () => {
  it('is GET (and HEAD) only', async () => {
    const { host } = await startHost(tempDir());
    expect((await request(host.port, { path: '/health' })).status).toBe(200);
    const head = await request(host.port, { method: 'HEAD', path: '/health' });
    expect(head.status).toBe(200);
    expect(head.text).toBe('');
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      const r = await request(host.port, { method, path: '/health' });
      expect(r.status, method).toBe(405);
      expect(r.headers.allow).toBe('GET, HEAD');
    }
  });

  it('says which machine this is and whether it holds the app\'s lease', async () => {
    const home = tempDir();
    const settings = loadSettings(home);
    const { host } = await startHost(home, { lease: soloLease(settings.machine) });
    const r = await request(host.port, { path: '/health?app=lego-tracker' });
    expect(r.json).toMatchObject({
      ok: true, service: 'desktop-kit-service', version: '9.9.9',
      machine: { id: settings.machine.id, name: settings.machine.name },
      lease: { mode: 'solo' },
      app: { name: 'lego-tracker', holdsLease: true, holder: { id: settings.machine.id, name: settings.machine.name } },
    });
    expect(r.headers['cache-control']).toBe('no-store');

    const other = tempDir();
    const { host: none } = await startHost(other, { lease: noLease() });
    const n = await request(none.port, { path: '/health?app=lego-tracker' });
    expect(n.json).toMatchObject({ lease: { mode: 'none' }, app: { name: 'lego-tracker', holdsLease: false } });
    expect((await request(none.port, { path: '/health?app=../x' })).status).toBe(400);
  });

  it('shows another machine as the holder when it holds the lease', async () => {
    const hand = handLease();
    const { host } = await startHost(tempDir(), { lease: hand.lease, definitions: [] });
    const r = await request(host.port, { path: '/health?app=lego-tracker' });
    expect(healthOf(r).app).toEqual({ name: 'lego-tracker', holdsLease: false, holder: { id: 'm-2', name: 'OTHER' } });
  });

  it('holds no secrets: no token, no settings, no module paths, no folders of this PC', async () => {
    const home = tempDir();
    addOrigin(home, VERCEL);
    const mod = moduleOnDisk('lt-broken', 'local', 'someone-else');
    registerService(home, 'lt-broken', { module: mod.file, on: true });
    const { host } = await startHost(home, { lease: soloLease(loadSettings(home).machine) });
    const { token } = JSON.parse(readFileSync(path.join(home, 'control.json'), 'utf8')) as { token: string };
    expect(token.length).toBeGreaterThan(20);
    const r = await request(host.port, { path: '/health', headers: { origin: VERCEL } });
    for (const secret of [token, mod.file, path.dirname(mod.file), home, VERCEL, os.homedir()].flatMap(bothForms)) expect(r.text, secret).not.toContain(secret);
    expect(Object.keys(healthOf(r)).sort()).toEqual(['code', 'lease', 'machine', 'ok', 'service', 'services', 'startedAt', 'version']);
    const broken = healthOf(r).services.find((s) => s.name === 'lt-broken');
    expect(broken).toMatchObject({ state: 'failed', error: expect.stringContaining('someone-else') as unknown });
  });
});

describe('the services', () => {
  it('never starts a disabled service, and never imports its module', async () => {
    const home = tempDir();
    const mod = moduleOnDisk('lt-scrape');
    registerService(home, 'lt-scrape', { module: mod.file, app: 'lego-tracker', kind: 'local' });
    const inline = counted('lt-inline', 'local');
    registerService(home, 'lt-inline', {});
    const imports: string[] = [];
    const { host } = await startHost(home, {
      definitions: [inline.def],
      importModule: async (f) => { imports.push(f); return (await import(pathToFileURL(f).href)) as unknown; },
    });
    expect(imports).toEqual([]);
    expect(existsSync(mod.imported)).toBe(false);
    expect(existsSync(mod.started)).toBe(false);
    expect(inline.calls.start).toBe(0);
    expect(host.stateOf('lt-scrape')).toBe('off');
    expect(host.stateOf('lt-inline')).toBe('off');
    const r = await request(host.port, { path: '/services/lt-inline/ping' });
    expect(r.status).toBe(503);
    expect(r.json).toEqual({ error: 'Service not running', state: 'off' });

    // switched on: imported and started; switched off again: stopped
    setServiceOn(home, 'lt-scrape', true);
    setServiceOn(home, 'lt-inline', true);
    await host.reload();
    expect(imports).toEqual([mod.file]);
    expect(existsSync(mod.started)).toBe(true);
    expect(inline.calls.start).toBe(1);
    expect(host.stateOf('lt-inline')).toBe('running');
    setServiceOn(home, 'lt-inline', false);
    await host.reload();
    expect(inline.calls.stop).toBe(1);
    expect(host.stateOf('lt-inline')).toBe('off');
  });

  it('never starts an in-process definition the settings do not name', async () => {
    const inline = counted('lt-unlisted', 'local');
    const { host } = await startHost(tempDir(), { definitions: [inline.def] });
    expect(inline.calls.start).toBe(0);
    expect(host.stateOf('lt-unlisted')).toBe('off');
  });

  it('runs a leased service only while this machine holds the app\'s lease; a local one never waits for it', async () => {
    const home = tempDir();
    const leased = counted('lt-prices', 'leased');
    const local = counted('lt-claude', 'local', 'claude-route');
    registerService(home, 'lt-prices', { on: true });
    registerService(home, 'lt-claude', { on: true });
    const hand = handLease();
    const { host } = await startHost(home, { lease: hand.lease, definitions: [leased.def, local.def] });
    expect(host.stateOf('lt-prices')).toBe('waiting');
    expect(host.stateOf('lt-claude')).toBe('running');
    expect(hand.log.want).toContain('lego-tracker');
    expect(hand.log.want).not.toContain('claude-route');

    hand.set('lego-tracker', true);
    await until(() => host.stateOf('lt-prices') === 'running', 'the leased service to start');
    expect(leased.calls.start).toBe(1);
    const h = healthOf(await request(host.port, { path: '/health' }));
    expect(h.lease.apps['lego-tracker']).toEqual({ holds: true, holder: { id: 'm-1', name: 'MINI' }, expiresAt: '2026-11-20T12:00:00.000Z' });

    hand.set('lego-tracker', false);
    await until(() => host.stateOf('lt-prices') === 'waiting', 'the leased service to stop');
    expect(leased.calls.stop).toBe(1);
    expect(local.calls.start).toBe(1);
    expect(local.calls.stop).toBe(0);

    // the app's last leased service switched off: its lease is let go
    setServiceOn(home, 'lt-prices', false);
    await host.reload();
    expect(hand.log.release).toEqual(['lego-tracker']);
  });

  it('runs no leased service with no lease set (fail closed), nor when the lease cannot be read', async () => {
    const home = tempDir();
    const leased = counted('lt-prices', 'leased');
    registerService(home, 'lt-prices', { on: true });
    const { host } = await startHost(home, { definitions: [leased.def] });
    expect(host.stateOf('lt-prices')).toBe('waiting');

    const broken: Lease = { ...noLease(), mode: 'broken', state: () => { throw new Error('offline'); } };
    const other = tempDir();
    registerService(other, 'lt-prices', { on: true });
    const again = counted('lt-prices', 'leased');
    const { host: h2 } = await startHost(other, { lease: broken, definitions: [again.def] });
    expect(h2.stateOf('lt-prices')).toBe('waiting');
    expect(again.calls.start).toBe(0);
  });

  it('follows "lease solo" in the settings after a reload', async () => {
    const home = tempDir();
    const leased = counted('lt-prices', 'leased');
    registerService(home, 'lt-prices', { on: true });
    const { host } = await startHost(home, { definitions: [leased.def] });
    expect(host.stateOf('lt-prices')).toBe('waiting');
    updateSettings(home, (s) => { s.lease = 'solo'; });
    await host.reload();
    expect(host.stateOf('lt-prices')).toBe('running');
  });

  it('mounts a running service\'s routes at /services/<name>/', async () => {
    const home = tempDir();
    addOrigin(home, VERCEL);
    const local = counted('lt-local', 'local');
    registerService(home, 'lt-local', { on: true });
    const { host } = await startHost(home, { definitions: [local.def] });
    const r = await request(host.port, { path: '/services/lt-local/ping?x=1', headers: { origin: VERCEL } });
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ name: 'lt-local', url: '/ping?x=1' });
    expect(r.headers['access-control-allow-origin']).toBe(VERCEL);
    expect((await request(host.port, { path: '/services/nope/ping' })).status).toBe(404);
    expect((await request(host.port, { path: '/services/lt-local/ping', headers: { origin: 'https://evil.example' } })).status).toBe(403);
    expect(local.calls.start).toBe(1);
  });

  describe('a service\'s route handler that fails', () => {
    type Route = NonNullable<RunningService['http']>;

    /** A running local service whose only route is `route`, behind a host that must outlive the route's failures. */
    async function withRoute(route: Route) {
      const home = tempDir();
      const def = defineService({ name: 'lt-route', app: 'lego-tracker', kind: 'local', start: () => ({ http: route }) });
      registerService(home, 'lt-route', { on: true });
      return startHost(home, { definitions: [def] });
    }
    const serverError = { error: 'Server error' };

    it('answers 500 when an async handler rejects, the host and a second request live on', async () => {
      const seen: unknown[] = [];
      const onRejection = (reason: unknown) => { seen.push(reason); };
      process.on('unhandledRejection', onRejection);
      try {
        const { host, log } = await withRoute(() => Promise.reject(new Error('service bug')));
        const r = await request(host.port, { path: '/services/lt-route/x' });
        expect(r.status).toBe(500);
        expect(r.json).toEqual(serverError);
        expect(r.headers['content-type']).toContain('application/json');
        expect(log.lines.some((l) => l.startsWith('ERROR') && l.includes('lt-route failed a request') && l.includes('service bug'))).toBe(true);
        // the host is still up (a rejection that ends the process would end it with every service in it)
        const again = await request(host.port, { path: '/services/lt-route/y' });
        expect(again.status).toBe(500);
        expect((await request(host.port, { path: '/health' })).status).toBe(200);
        await wait(20);
        expect(seen).toEqual([]);
      } finally {
        process.off('unhandledRejection', onRejection);
      }
    });

    it('answers 500 when an async handler throws after an await', async () => {
      const { host } = await withRoute(async () => { await wait(5); throw new Error('late bug'); });
      const r = await request(host.port, { path: '/services/lt-route/x' });
      expect(r.status).toBe(500);
      expect(r.json).toEqual(serverError);
      expect((await request(host.port, { path: '/health' })).status).toBe(200);
    });

    it('answers 500 when a handler throws at once', async () => {
      const { host, log } = await withRoute(() => { throw new Error('sync bug'); });
      const r = await request(host.port, { path: '/services/lt-route/x' });
      expect(r.status).toBe(500);
      expect(r.json).toEqual(serverError);
      expect(log.lines.some((l) => l.includes('sync bug'))).toBe(true);
      expect((await request(host.port, { path: '/health' })).status).toBe(200);
    });

    it('answers what an async handler that works writes', async () => {
      const { host, log } = await withRoute(async (req, res) => {
        await wait(5);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ url: req.url }));
      });
      const r = await request(host.port, { path: '/services/lt-route/ok?x=1' });
      expect(r.status).toBe(200);
      expect(r.json).toEqual({ url: '/ok?x=1' });
      expect(log.lines.some((l) => l.startsWith('ERROR'))).toBe(false);
    });

    it('ends the answer, not a second 500, when an async handler rejects after it began to write', async () => {
      const { host, log } = await withRoute(async (_req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.write('part');
        await wait(5);
        throw new Error('broke midway');
      });
      const r = await request(host.port, { path: '/services/lt-route/x' });
      expect(r.status).toBe(200);
      expect(r.text).toBe('part');
      expect(log.lines.filter((l) => l.includes('broke midway'))).toHaveLength(1);
      expect((await request(host.port, { path: '/health' })).status).toBe(200);
    });

    it('logs one failure when a handler calls next(err) and then rejects too', async () => {
      const { host, log } = await withRoute(async (_req, _res, next) => { next(new Error('first')); await wait(5); throw new Error('second'); });
      const r = await request(host.port, { path: '/services/lt-route/x' });
      expect(r.status).toBe(500);
      await wait(30);
      expect(log.lines.filter((l) => l.includes('lt-route failed a request'))).toHaveLength(1);
    });
  });

  it('refuses a module that defines another name, and tries a failed service again on reload', async () => {
    const home = tempDir();
    const mod = moduleOnDisk('lt-a', 'local', 'lt-b');
    registerService(home, 'lt-a', { module: mod.file, on: true });
    let fail = true;
    const flaky = defineService({ name: 'lt-flaky', app: 'lego-tracker', kind: 'local', start: () => { if (fail) throw new Error('Bearer abcdefgh12345678 at C:\\Users\\someone\\x.mjs'); } });
    registerService(home, 'lt-flaky', { on: true });
    const { host } = await startHost(home, { definitions: [flaky] });
    expect(host.stateOf('lt-a')).toBe('failed');
    expect(existsSync(mod.started)).toBe(false);
    const h = host.health();
    expect(h.services.find((s) => s.name === 'lt-flaky')?.error).toBe('Bearer [redacted] at <path>');
    fail = false;
    await host.reload();
    expect(host.stateOf('lt-flaky')).toBe('running');
  });

  it('shows the note a running service sets with ctx.status, redacted, and clears it when the service stops or fails', async () => {
    const home = tempDir();
    let say: ((note?: string) => void) | undefined;
    const noted = defineService({ name: 'lt-noted', app: 'lego-tracker', kind: 'local', start: (ctx) => { say = ctx.status; ctx.status('SETTING_A is not set'); } });
    registerService(home, 'lt-noted', { on: true });
    const { host } = await startHost(home, { definitions: [noted] });
    const note = () => host.health().services.find((s) => s.name === 'lt-noted')?.note;
    // set inside start(), shown by the health route (and so by the CLI, which reads it)
    expect(host.stateOf('lt-noted')).toBe('running');
    expect(note()).toBe('SETTING_A is not set');
    expect(healthOf(await request(host.port, { path: '/health' })).services.find((s) => s.name === 'lt-noted')?.note).toBe('SETTING_A is not set');

    // replaced, redacted like an error, cut to 200 characters; an empty one clears it
    say?.('Bearer abcdefgh12345678 at C:\\Users\\someone\\x.mjs');
    expect(note()).toBe('Bearer [redacted] at <path>');
    say?.('x'.repeat(500));
    expect(note()).toHaveLength(200);
    say?.('  ');
    expect(note()).toBeUndefined();
    say?.('again');
    expect(note()).toBe('again');
    say?.();
    expect(note()).toBeUndefined();

    // cleared when the service stops, and a late call after the stop writes nothing
    say?.('before the stop');
    setServiceOn(home, 'lt-noted', false);
    await host.reload();
    expect(host.stateOf('lt-noted')).toBe('off');
    expect(note()).toBeUndefined();
    say?.('after the stop');
    expect(note()).toBeUndefined();

    // switched on again: no stale note, the new run sets its own
    setServiceOn(home, 'lt-noted', true);
    await host.reload();
    expect(note()).toBe('SETTING_A is not set');
  });

  it('clears a note when the service fails to start, and when its lease goes', async () => {
    const home = tempDir();
    const failing = defineService({ name: 'lt-failing', app: 'lego-tracker', kind: 'local', start: (ctx) => { ctx.status('about to fail'); throw new Error('boom'); } });
    const leased = defineService({ name: 'lt-held', app: 'lego-tracker', kind: 'leased', start: (ctx) => { ctx.status('holding'); } });
    registerService(home, 'lt-failing', { on: true });
    registerService(home, 'lt-held', { on: true });
    const hand = handLease();
    hand.set('lego-tracker', true);
    const { host } = await startHost(home, { lease: hand.lease, definitions: [failing, leased] });
    const noteOf = (name: string) => host.health().services.find((s) => s.name === name)?.note;
    expect(host.stateOf('lt-failing')).toBe('failed');
    expect(noteOf('lt-failing')).toBeUndefined();
    expect(host.health().services.find((s) => s.name === 'lt-failing')?.error).toBe('boom');
    await until(() => host.stateOf('lt-held') === 'running', 'the leased service to start');
    expect(noteOf('lt-held')).toBe('holding');
    hand.set('lego-tracker', false);
    await until(() => host.stateOf('lt-held') === 'waiting', 'the leased service to stop');
    expect(noteOf('lt-held')).toBeUndefined();
  });

  it('shows a service\'s note next to its state in the CLI status', async () => {
    const home = tempDir();
    const noted = defineService({ name: 'lt-noted', app: 'lego-tracker', kind: 'local', start: (ctx) => { ctx.status('SETTING_A is not set'); } });
    registerService(home, 'lt-noted', { on: true });
    await startHost(home, { definitions: [noted] });
    const lines: string[] = [];
    // the CLI reads the running host's health through its control.json
    await main(['status'], { out: (l) => lines.push(l), env: { ...process.env, DESKTOP_KIT_SERVICE_HOME: home } });
    expect(lines.some((l) => /lt-noted/.test(l) && /running/.test(l) && /note: SETTING_A is not set/.test(l))).toBe(true);
  });
});

describe('the control routes (for the CLI on this PC)', () => {
  it('need the token from control.json, and never answer a page', async () => {
    const home = tempDir();
    addOrigin(home, VERCEL);
    const { host } = await startHost(home);
    const { token } = JSON.parse(readFileSync(path.join(home, 'control.json'), 'utf8')) as { token: string };
    expect((await request(host.port, { method: 'POST', path: '/control/reload' })).status).toBe(403);
    expect((await request(host.port, { method: 'POST', path: '/control/reload', headers: { 'x-desktop-kit-control': 'wrong' } })).status).toBe(403);
    expect((await request(host.port, { method: 'POST', path: '/control/reload', headers: { 'x-desktop-kit-control': token, origin: VERCEL } })).status).toBe(403);
    expect((await request(host.port, { method: 'GET', path: '/control/reload', headers: { 'x-desktop-kit-control': token } })).status).toBe(405);
    expect((await request(host.port, { method: 'POST', path: '/control/reload', headers: { 'x-desktop-kit-control': token } })).status).toBe(200);

    const stopped = await request(host.port, { method: 'POST', path: '/control/stop', headers: { 'x-desktop-kit-control': token } });
    expect(stopped.status).toBe(200);
    await host.stopped;
    expect(host.server.listening).toBe(false);
    expect(existsSync(path.join(home, 'control.json'))).toBe(false);
  });
});

describe('timed jobs', () => {
  it('finds the day a daily job is due', () => {
    const at = (h: number, m: number) => new Date(2026, 10, 20, h, m);
    expect(dueDay(at(3, 59), '04:00', undefined)).toBeNull();
    expect(dueDay(at(4, 0), '04:00', undefined)).toBe('2026-11-20');
    // asleep at four, awake at nine: due then
    expect(dueDay(at(9, 0), '04:00', '2026-11-19')).toBe('2026-11-20');
    // still due after a shared lease's hold (15 minutes) that ran out at four has been taken over, and at the day's end
    expect(dueDay(at(4, 14), '04:00', undefined)).toBe('2026-11-20');
    expect(dueDay(at(23, 59), '04:00', '2026-11-19')).toBe('2026-11-20');
    expect(dueDay(at(9, 0), '04:00', '2026-11-20')).toBeNull();
    expect(() => dueDay(at(9, 0), '4:00', undefined)).toThrow();
    expect(() => dueDay(at(9, 0), '24:00', undefined)).toThrow();
  });

  it('claims a leased daily job\'s run through the lease, so a hand-over runs it once', async () => {
    const home = tempDir();
    const hand = handLease();
    const runs: string[] = [];
    const def: ServiceDefinition = defineService({
      name: 'lt-daily', app: 'lego-tracker', kind: 'leased',
      start: (ctx) => { ctx.daily('04:00', () => { runs.push('ran'); }, { name: 'prices' }); },
    });
    registerService(home, 'lt-daily', { on: true });
    hand.answerClaims(false);
    hand.set('lego-tracker', true);
    const { host } = await startHost(home, { lease: hand.lease, definitions: [def], now: () => new Date(2026, 10, 20, 5, 0) });
    await until(() => hand.log.claims.length > 0, 'the claim');
    await wait(200);
    // claimed once (the day is marked as another machine's), not run here
    expect(hand.log.claims).toEqual(['lego-tracker lt-daily.prices 2026-11-20']);
    expect(runs).toEqual([]);
    await host.stop();

    // the next day, the claim granted: it runs, once
    hand.answerClaims(true);
    const { host: h2 } = await startHost(home, { lease: hand.lease, definitions: [def], now: () => new Date(2026, 10, 21, 5, 0) });
    await until(() => runs.length > 0, 'the run');
    await wait(200);
    expect(runs).toEqual(['ran']);
    expect(hand.log.claims.at(-1)).toBe('lego-tracker lt-daily.prices 2026-11-21');
    await h2.stop();
  });

  it('every() runs a job on its interval until the service stops', async () => {
    const home = tempDir();
    let n = 0;
    const def = defineService({ name: 'lt-tick', app: 'lego-tracker', kind: 'local', start: (ctx) => { ctx.every(1000, () => { n++; }); } });
    registerService(home, 'lt-tick', { on: true });
    const { host } = await startHost(home, { definitions: [def] });
    expect(n).toBe(0);
    await until(() => n >= 1, 'the first tick');
    setServiceOn(home, 'lt-tick', false);
    await host.reload();
    const ticks = n;
    await wait(1300);
    expect(n).toBe(ticks);
  }, 10_000);
});

describe('the log', () => {
  it('redacts what looks like a credential', () => {
    expect(redact('Authorization: Bearer abc.def-ghi_12345')).toBe('Authorization: Bearer [redacted]');
    expect(redact('url?token=abc123&x=1')).toBe('url?token=[redacted]&x=1');
    expect(redact('{"apiKey": "sk-123456"}')).toBe('{"apiKey": "[redacted]"}');
    expect(redact('id eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJl end')).toBe('id [redacted] end');
    expect(redact(`key ${'a1'.repeat(25)} end`)).toBe('key [redacted] end');
    expect(redact('started lt-prices (leased, lego-tracker) in C:/git_personal/desktop-kit/bin')).toBe('started lt-prices (leased, lego-tracker) in C:/git_personal/desktop-kit/bin');
    expect(publicMessage(new Error('cannot read C:\\Users\\u\\x.json or /home/u/x.json'))).toBe('cannot read <path> or <path>');
  });

  it('writes to the log file and rotates it, keeping three', () => {
    const dir = tempDir();
    const file = path.join(dir, 'logs', 'service.log');
    const log = fileLogger(file, { maxBytes: 200 });
    for (let i = 0; i < 40; i++) log.child('lt').info(`line ${i} password=hunter22`);
    expect(existsSync(`${file}.1`) && existsSync(`${file}.3`)).toBe(true);
    expect(existsSync(`${file}.4`)).toBe(false);
    const text = readFileSync(file, 'utf8');
    expect(text).toContain('INFO [lt] line 39 password=[redacted]');
    expect(text).not.toContain('hunter22');
  });
});

describe('the CLI', () => {
  it('registers a service off, switches it, lists it, and says when the service is not running', async () => {
    const home = tempDir();
    const env = { ...process.env, DESKTOP_KIT_SERVICE_HOME: home };
    const lines: string[] = [];
    const out = (l: string) => { lines.push(l); };
    const mod = moduleOnDisk('lt-cli', 'leased');
    // a free port, so a service running on this PC is not the one asked
    const port = await freePort();
    updateSettings(home, (s) => { s.port = port; });
    expect(await main(['services', 'add', mod.file], { env, out, err: out })).toBe(0);
    expect(existsSync(mod.started)).toBe(false);
    expect(loadSettings(home).services['lt-cli']).toMatchObject({ on: false, kind: 'leased', app: 'lego-tracker', module: mod.file });
    expect(await main(['services', 'on', 'lt-cli'], { env, out, err: out })).toBe(0);
    expect(isOn(loadSettings(home), 'lt-cli')).toBe(true);
    expect(await main(['services', 'off', 'lt-cli'], { env, out, err: out })).toBe(0);
    expect(isOn(loadSettings(home), 'lt-cli')).toBe(false);
    expect(await main(['origins', 'add', 'http://evil.example'], { env, out, err: out })).toBe(1);
    expect(await main(['origins', 'add', VERCEL], { env, out, err: out })).toBe(0);
    expect(loadSettings(home).origins).toEqual([VERCEL]);
    expect(await main(['lease', 'solo'], { env, out, err: out })).toBe(0);
    expect(loadSettings(home).lease).toBe('solo');
    expect(await main(['status'], { env, out, err: out })).toBe(3);
    expect(lines.at(-1)).toBe('not running');
    expect(await main(['where'], { env, out, err: out })).toBe(0);
    expect(lines.at(-1)).toBe(home);
  });

  it('writes the Startup shortcut to run node on the repository\'s script, minimised', () => {
    const bin = path.join(repoRoot, 'bin', 'desktop-kit-service.mjs');
    const s = autostartShortcut('C:\\Program Files\\nodejs\\node.exe', bin, 'C:\\Users\\u\\AppData\\Roaming');
    expect(s).toEqual({
      file: path.join('C:\\Users\\u\\AppData\\Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'desktop-kit service.lnk'),
      target: 'C:\\Program Files\\nodejs\\node.exe',
      args: `"${bin}" start`,
      dir: repoRoot,
      windowStyle: 7,
      description: 'desktop-kit local service (desktop-kit-service start)',
    });
  });
});
