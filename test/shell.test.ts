import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  appIpc,
  appOrigin,
  assertFromApp,
  devProfile,
  electronEnv,
  guardNavigation,
  runElectron,
  secretPath,
  startLocalServer,
  startedHidden,
  trayTooltip,
  type AppIpcMain,
  type ApiHandler,
} from '../src/shell/index.ts';

// DK.SHELL: what runs without Electron. The server is served for real on 127.0.0.1; Electron is never started.

function get(url: string, method = 'GET'): Promise<{ status: number; type: string; text: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, agent: false }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => { text += c; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, type: String(res.headers['content-type'] ?? ''), text }));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('the loopback server', () => {
  let root: string;
  let web: string;
  let server: http.Server;
  let base: string;
  const api: ApiHandler = (req, res, next) => {
    if (req.url === '/api/ping') { res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ pong: true, method: req.method })); return; }
    if (req.url === '/api/fail') { next(new Error('boom')); return; }
    next();
  };

  beforeAll(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'dk-shell-'));
    web = path.join(root, 'web');
    fs.mkdirSync(path.join(web, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(web, 'index.html'), '<!doctype html><title>app</title>');
    fs.writeFileSync(path.join(web, 'assets', 'app.js'), 'console.log(1)');
    // a sibling whose name starts with the web folder's: never served
    fs.mkdirSync(path.join(root, 'web-other'));
    fs.writeFileSync(path.join(root, 'web-other', 'secret.txt'), 'SECRET');
    server = await startLocalServer({ port: 0, webDir: web, api });
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(() => {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('serves the built files with their types, and the page for the app\'s own routes (the SPA fallback)', async () => {
    expect(await get(`${base}/`)).toMatchObject({ status: 200, type: 'text/html; charset=utf-8', text: '<!doctype html><title>app</title>' });
    expect(await get(`${base}/assets/app.js`)).toMatchObject({ status: 200, type: 'text/javascript; charset=utf-8', text: 'console.log(1)' });
    expect(await get(`${base}/registry/abc123?x=1`)).toMatchObject({ status: 200, text: '<!doctype html><title>app</title>' });
    // a missing asset is a 404, never the page
    expect((await get(`${base}/assets/missing.js`)).status).toBe(404);
    expect((await get(`${base}/`, 'POST')).status).toBe(405);
    expect((await get(`${base}/`, 'HEAD')).status).toBe(200);
  });

  it('never serves a file outside the web folder', async () => {
    for (const p of ['/../web-other/secret.txt', '/..%2fweb-other/secret.txt', '/%2e%2e/web-other/secret.txt', '/assets/..%5c..%5cweb-other%5csecret.txt']) {
      const r = await get(`${base}${p}`);
      expect(r.text, p).not.toContain('SECRET');
      expect(r.status, p).toBe(404);
    }
  });

  it('mounts the API on /api: a route it answers, a JSON 404 for one it does not, a JSON 500 for its error', async () => {
    expect(await get(`${base}/api/ping`)).toMatchObject({ status: 200, text: '{"pong":true,"method":"GET"}' });
    expect(JSON.parse((await get(`${base}/api/ping`, 'POST')).text)).toEqual({ pong: true, method: 'POST' });
    expect(await get(`${base}/api/nothing`)).toMatchObject({ status: 404, type: 'application/json; charset=utf-8', text: '{"error":"Not found"}' });
    expect(await get(`${base}/api/fail`)).toMatchObject({ status: 500, text: '{"error":"Server error"}' });
    const bare = await startLocalServer({ port: 0, webDir: web });
    try {
      expect(await get(`http://127.0.0.1:${(bare.address() as { port: number }).port}/api/ping`)).toMatchObject({ status: 404, text: '{"error":"Not found"}' });
    } finally { bare.close(); }
  });

  it('listens on loopback only', async () => {
    expect((server.address() as { address: string }).address).toBe('127.0.0.1');
    const lan = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address;
    if (lan) await expect(get(`http://${lan}:${(server.address() as { port: number }).port}/`)).rejects.toThrow();
  });
});

describe('the sender check', () => {
  const origin = appOrigin(47321);
  const from = (url?: string) => ({ senderFrame: url === undefined ? null : { url } });

  it('passes the app\'s own page and refuses every other, prefix look-alikes included', () => {
    expect(origin).toBe('http://localhost:47321');
    expect(() => assertFromApp(from('http://localhost:47321/'), origin)).not.toThrow();
    expect(() => assertFromApp(from('http://localhost:47321/registry/x?y=1#z'), origin)).not.toThrow();
    for (const url of ['http://localhost:473210/', 'http://localhost:47321.evil.example/', 'http://localhost:4732/', 'http://127.0.0.1:47321/',
      'https://localhost:47321/', 'file:///C:/app/index.html', 'about:blank', 'not a url', undefined]) {
      expect(() => assertFromApp(from(url), origin), String(url)).toThrow('Unexpected sender');
    }
  });

  it('every channel through appIpc: invoke refuses a foreign sender, send ignores it, sendSync answers it null', async () => {
    const handlers = new Map<string, (e: unknown, ...a: unknown[]) => unknown>();
    const listeners = new Map<string, (e: { senderFrame?: { url: string } | null; returnValue?: unknown }, ...a: unknown[]) => void>();
    const ipcMain = {
      handle: (c: string, f: never) => { handlers.set(c, f); },
      on: (c: string, f: never) => { listeners.set(c, f); },
      removeHandler: (c: string) => { handlers.delete(c); },
      removeAllListeners: (c: string) => { listeners.delete(c); },
    } as unknown as AppIpcMain;
    const ipc = appIpc(ipcMain, origin);
    const work = vi.fn((_e: unknown, n: unknown) => Number(n) * 2);
    ipc.handle('app:double', work);
    expect(await handlers.get('app:double')!(from('http://localhost:47321/'), 21)).toBe(42);
    expect(() => handlers.get('app:double')!(from('http://localhost:47321.evil.example/'), 1)).toThrow('Unexpected sender');
    expect(work).toHaveBeenCalledTimes(1);

    const seen = vi.fn();
    ipc.on('tray:status', seen);
    listeners.get('tray:status')!(from('https://evil.example/'), 'x');
    listeners.get('tray:status')!(from('http://localhost:47321/'), 'ok');
    expect(seen).toHaveBeenCalledTimes(1);

    ipc.sync('config:get', () => ({ project: 'p' }));
    const mine: { senderFrame: { url: string }; returnValue?: unknown } = { senderFrame: { url: 'http://localhost:47321/' } };
    const theirs: { senderFrame: { url: string }; returnValue?: unknown } = { senderFrame: { url: 'http://localhost:473210/' } };
    listeners.get('config:get')!(mine);
    listeners.get('config:get')!(theirs);
    expect(mine.returnValue).toEqual({ project: 'p' });
    expect(theirs.returnValue).toBeNull();
    ipc.remove('app:double');
    expect(handlers.has('app:double')).toBe(false);
  });

  it('links and navigation off the app\'s origin open in the browser; the window never opens another', () => {
    const events = new EventEmitter();
    let open: ((d: { url: string }) => { action: 'deny' }) | undefined;
    const contents = { setWindowOpenHandler: (h: typeof open) => { open = h; }, on: (ev: string, l: (...a: unknown[]) => void) => events.on(ev, l) };
    const shell = { openExternal: vi.fn(async (_url: string) => undefined) };
    guardNavigation(contents as never, origin, shell);
    expect(open!({ url: 'https://shop.example/set/10305' })).toEqual({ action: 'deny' });
    expect(open!({ url: 'javascript:alert(1)' })).toEqual({ action: 'deny' });
    expect(open!({ url: 'file:///C:/Windows/notepad.exe' })).toEqual({ action: 'deny' });
    expect(shell.openExternal.mock.calls).toEqual([['https://shop.example/set/10305']]);

    const nav = (url: string) => { const e = { preventDefault: vi.fn() }; events.emit('will-navigate', e, url); return e.preventDefault.mock.calls.length > 0; };
    expect(nav('http://localhost:47321/registry/abc')).toBe(false);
    expect(nav('https://accounts.google.com/')).toBe(true);
    expect(nav('http://localhost:47321.evil.example/')).toBe(true);
    expect(nav('file:///C:/x.html')).toBe(true);
    expect(shell.openExternal.mock.calls.map((c) => c[0])).toEqual(['https://shop.example/set/10305', 'https://accounts.google.com/', 'http://localhost:47321.evil.example/']);
  });
});

describe('the secret files and a dev run\'s profile', () => {
  const place = { userData: path.resolve('/Users/u/AppData/Roaming/App'), devDir: path.resolve('/repo/app/desktop') };

  it('reads secrets from the data folder when packaged or with a dev profile, else from the dev folder', () => {
    expect(secretPath('oauth-client.json', { ...place, packaged: true })).toBe(path.join(place.userData, 'oauth-client.json'));
    expect(secretPath('oauth-client.json', { ...place, packaged: false })).toBe(path.join(place.devDir, 'oauth-client.json'));
    expect(secretPath('.env', { ...place, packaged: false, devProfile: true })).toBe(path.join(place.userData, '.env'));
  });

  it('takes a dev run\'s own data folder and port from <PREFIX>_USER_DATA and <PREFIX>_PORT; a packaged app ignores both', () => {
    const env = { APP_USER_DATA: 'C:/tmp/profile', APP_PORT: '48000' };
    expect(devProfile({ packaged: false, env, prefix: 'APP', port: 47321 })).toEqual({ userData: path.resolve('C:/tmp/profile'), port: 48000 });
    expect(devProfile({ packaged: true, env, prefix: 'APP', port: 47321 })).toEqual({ port: 47321 });
    for (const bad of ['80', '70000', 'x', '48000.5', '']) expect(devProfile({ packaged: false, env: { APP_PORT: bad }, prefix: 'APP', port: 47321 }).port, bad).toBe(47321);
    expect(devProfile({ packaged: false, env: { APP_USER_DATA: '  ' }, prefix: 'APP', port: 1 })).toEqual({ port: 1 });
  });
});

describe('the dev start', () => {
  it('drops ELECTRON_RUN_AS_NODE, set or empty, and keeps the rest, the input unchanged', () => {
    const env = { ELECTRON_RUN_AS_NODE: '1', PATH: 'p', HOME: 'h' };
    expect(electronEnv(env)).toEqual({ PATH: 'p', HOME: 'h' });
    expect(env.ELECTRON_RUN_AS_NODE).toBe('1');
    expect('ELECTRON_RUN_AS_NODE' in electronEnv({ ELECTRON_RUN_AS_NODE: '' })).toBe(false);
  });

  it('starts Electron on the app folder with that environment, and never with a debugging port or an inspector', async () => {
    const calls: { command: string; args: string[]; env: NodeJS.ProcessEnv | undefined; stdio: unknown }[] = [];
    const spawn = ((command: string, args: string[], options: { env?: NodeJS.ProcessEnv; stdio?: unknown }) => {
      calls.push({ command, args, env: options.env, stdio: options.stdio });
      const child = new EventEmitter();
      setImmediate(() => child.emit('exit', 3));
      return child;
    }) as never;
    const code = await runElectron({ appDir: 'C:/apps/demo/desktop', args: ['--hidden'], env: { ELECTRON_RUN_AS_NODE: '1', KEEP: 'yes' }, spawn, electron: 'C:/electron.exe' });
    expect(code).toBe(3);
    expect(calls).toEqual([{ command: 'C:/electron.exe', args: [path.resolve('C:/apps/demo/desktop'), '--hidden'], env: { KEEP: 'yes' }, stdio: 'inherit' }]);
    for (const a of ['--remote-debugging-port=0', '--remote-debugging-port', '--inspect', '--inspect=9229', '--inspect-brk']) {
      await expect(runElectron({ appDir: '.', args: [a], spawn, electron: 'x' }), a).rejects.toThrow('is never passed to Electron');
    }
    expect(calls).toHaveLength(1);
  });

  it('knows a hidden start, and keeps the tray\'s tooltip to one short line', () => {
    expect(startedHidden(['electron', '.', '--hidden'])).toBe(true);
    expect(startedHidden(['electron', '.'])).toBe(false);
    expect(trayTooltip('Brick Tracker', '3 changes\nwaiting')).toBe('Brick Tracker: 3 changes waiting');
    expect(trayTooltip('App', 'x'.repeat(300))).toBe(`App: ${'x'.repeat(100)}`);
    expect(trayTooltip('App', 42)).toBe('App');
  });
});
