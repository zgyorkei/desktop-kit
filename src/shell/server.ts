import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

// The built web app and its optional API, served on 127.0.0.1 at a fixed port. Loopback only: the API is the app's
// and unauthenticated, so it must never be reachable from the network. The port is fixed because the page's origin
// (http://localhost:<port>) keys the Firebase sign-in and localStorage: a random port would sign the user out on
// every start.

/** A connect-style handler (an express app is one): it answers, or calls next(). */
export type ApiHandler = (req: http.IncomingMessage, res: http.ServerResponse, next: (err?: unknown) => void) => void;

export interface LocalServerOptions {
  port: number;
  /** The built web app (its index.html and assets). */
  webDir: string;
  /** Mounted on /api: requests under it go there, and one it does not answer is a JSON 404, never the page. */
  api?: ApiHandler;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8', '.wasm': 'application/wasm',
};

const isApi = (p: string): boolean => p === '/api' || p.startsWith('/api/');

/** The file under webDir a request path names, or undefined when it is outside it or not a file. */
export function staticFile(webDir: string, urlPath: string): string | undefined {
  let rel: string;
  try { rel = decodeURIComponent(urlPath); } catch { return undefined; }
  if (rel.includes('\0')) return undefined;
  const root = path.resolve(webDir);
  const file = path.resolve(root, `.${rel}`);
  // containment by path, with the separator: "web-other" is not inside "web"
  if (file !== root && !file.startsWith(root + path.sep)) return undefined;
  try { return fs.statSync(file).isFile() ? file : undefined; } catch { return undefined; }
}

function send(res: http.ServerResponse, status: number, type: string, body: string | Buffer, head = false): void {
  res.writeHead(status, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body), 'X-Content-Type-Options': 'nosniff' });
  res.end(head ? undefined : body);
}

/** The request handler, on its own for tests: static files, the API on /api, and the page for the app's routes. */
export function localHandler(o: Pick<LocalServerOptions, 'webDir' | 'api'>): http.RequestListener {
  const notFoundJson = (res: http.ServerResponse) => send(res, 404, 'application/json; charset=utf-8', JSON.stringify({ error: 'Not found' }));
  return (req, res) => {
    const url = new URL(req.url || '/', 'http://localhost');
    if (isApi(url.pathname)) {
      if (!o.api) { notFoundJson(res); return; }
      o.api(req, res, (err) => {
        if (res.headersSent) { res.end(); return; }
        if (err) send(res, 500, 'application/json; charset=utf-8', JSON.stringify({ error: 'Server error' }));
        else notFoundJson(res);
      });
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { send(res, 405, 'text/plain; charset=utf-8', 'Method not allowed'); return; }
    const head = req.method === 'HEAD';
    const file = url.pathname === '/' ? undefined : staticFile(o.webDir, url.pathname);
    if (file) { send(res, 200, TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', fs.readFileSync(file), head); return; }
    // a missing asset is a 404; a route of the app (no extension) is the page, which routes it
    if (path.extname(url.pathname)) { send(res, 404, 'text/plain; charset=utf-8', 'Not found', head); return; }
    const index = staticFile(o.webDir, '/index.html');
    if (!index) { send(res, 503, 'text/plain; charset=utf-8', 'The web app is not built', head); return; }
    send(res, 200, TYPES['.html']!, fs.readFileSync(index), head);
  };
}

/** Starts the server on 127.0.0.1 and resolves with it once it listens. */
export function startLocalServer(o: LocalServerOptions): Promise<http.Server> {
  const server = http.createServer(localHandler(o));
  // a long request (a scheduled refresh) may run for minutes; Node's default request timeout would cut it off
  server.requestTimeout = 0;
  server.timeout = 0;
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(o.port, '127.0.0.1', () => resolve(server));
  });
}
