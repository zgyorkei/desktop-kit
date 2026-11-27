import type http from 'node:http';

// Who may call the service. A browser page reaches http://127.0.0.1 from any site, so every request is checked:
// - the Host header must be 127.0.0.1:<port> or localhost:<port> (a DNS rebinding page arrives with its own name);
// - a request with an Origin is answered only for the apps' own origins (the list in the profile) and pages on
//   http://127.0.0.1, any other origin gets a 403 without CORS headers, so its page can read nothing;
// - a request without an Origin is a local program (curl, the CLI) or the browser's own navigation, unless the browser
//   says it is cross-site.
// Origins are compared parsed and exact, never as a string prefix, and the answer names the one origin, never "*".

/** The methods and request headers a page may use on the service's routes (the health route is GET only). */
export const CORS_METHODS = ['GET', 'HEAD', 'POST'];
export const CORS_HEADERS = ['content-type', 'authorization'];

/**
 * An origin for the list, in its canonical form (scheme://host[:port]). An https origin, or http on 127.0.0.1 or
 * localhost (a dev server). Throws for "*", "null", plain http on any other host, and anything with a path, a query or
 * a user name.
 */
export function normalizeOrigin(origin: string): string {
  const o = origin.trim();
  if (o === '*' || o.toLowerCase() === 'null') throw new Error(`"${o}" is not allowed: name each app's origin`);
  let u: URL;
  try { u = new URL(o); } catch { throw new Error(`${JSON.stringify(o)} is not an origin (scheme://host[:port])`); }
  if (u.username || u.password || u.search || u.hash || (u.pathname !== '/' && u.pathname !== '')) {
    throw new Error(`${JSON.stringify(o)} is not an origin: no path, query or user name`);
  }
  if (o.replace(/\/$/, '').toLowerCase() !== u.origin.toLowerCase()) throw new Error(`${JSON.stringify(o)} is not an origin`);
  if (u.hostname.includes('*')) throw new Error(`${JSON.stringify(o)}: wildcards are not allowed`);
  if (u.protocol === 'https:') return u.origin;
  if (u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) return u.origin;
  throw new Error(`${JSON.stringify(o)} is not https (plain http only on 127.0.0.1 or localhost)`);
}

/** A page served from this PC's loopback address: always allowed (only a program on this PC can serve one). */
export function isLoopbackOrigin(origin: string): boolean {
  try {
    const u = new URL(origin);
    return u.protocol === 'http:' && u.hostname === '127.0.0.1' && u.origin === origin;
  } catch {
    return false;
  }
}

/** Whether a page's Origin may call the service. */
export function originAllowed(origin: string, allowed: readonly string[]): boolean {
  if (isLoopbackOrigin(origin)) return true;
  let canonical: string;
  try { canonical = new URL(origin).origin; } catch { return false; }
  // the header itself must be the canonical origin: "https://app.vercel.app/" or "HTTPS://..." are not sent by browsers
  return canonical === origin && allowed.includes(canonical);
}

/** Whether the Host header names this service (127.0.0.1 or localhost, on its port). */
export function hostAllowed(host: string | undefined, port: number): boolean {
  if (!host) return false;
  const h = host.toLowerCase();
  return h === `127.0.0.1:${port}` || h === `localhost:${port}`;
}

export type RequestCheck =
  | { ok: true; origin?: string }
  | { ok: false; status: 403; reason: string };

/** The check every request passes before any route sees it. */
export function checkRequest(req: Pick<http.IncomingMessage, 'headers'>, port: number, allowed: readonly string[]): RequestCheck {
  if (!hostAllowed(req.headers.host, port)) return { ok: false, status: 403, reason: 'Host not allowed' };
  const origin = req.headers.origin;
  if (origin !== undefined) {
    return originAllowed(origin, allowed) ? { ok: true, origin } : { ok: false, status: 403, reason: 'Origin not allowed' };
  }
  if (req.headers['sec-fetch-site'] === 'cross-site') return { ok: false, status: 403, reason: 'Origin not allowed' };
  return { ok: true };
}

/** The CORS headers for an allowed origin's request. */
export function corsHeaders(origin: string | undefined): Record<string, string> {
  return origin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : { Vary: 'Origin' };
}

/**
 * The answer to a preflight (OPTIONS) from an allowed origin: its method and headers if they are among the allowed
 * ones, and Chrome's Private Network Access consent when the page asks for it (an https page calling 127.0.0.1).
 * Null when the preflight asks for more than the service allows.
 */
export function preflightHeaders(req: Pick<http.IncomingMessage, 'headers'>, origin: string): Record<string, string> | null {
  const method = String(req.headers['access-control-request-method'] ?? '').toUpperCase();
  if (!CORS_METHODS.includes(method)) return null;
  const asked = String(req.headers['access-control-request-headers'] ?? '')
    .split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  if (asked.some((h) => !CORS_HEADERS.includes(h))) return null;
  const headers: Record<string, string> = {
    ...corsHeaders(origin),
    'Access-Control-Allow-Methods': CORS_METHODS.join(', '),
    'Access-Control-Allow-Headers': CORS_HEADERS.join(', '),
    'Access-Control-Max-Age': '600',
  };
  if (String(req.headers['access-control-request-private-network'] ?? '').toLowerCase() === 'true') {
    headers['Access-Control-Allow-Private-Network'] = 'true';
  }
  return headers;
}
