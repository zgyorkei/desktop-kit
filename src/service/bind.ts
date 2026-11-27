import type http from 'node:http';
import type { AddressInfo } from 'node:net';

// The service answers this PC only. Its routes are unauthenticated for the app's own pages (the origin check is their
// guard), so it must never be reachable from the network: it binds 127.0.0.1 and nothing else, not 0.0.0.0, not ::,
// not "localhost" (which may resolve to ::1 or, through a hosts file, to anything), and checks the address it got.

export const LOOPBACK = '127.0.0.1';

/** Throws for any host but 127.0.0.1. */
export function assertLoopbackHost(host: unknown): asserts host is typeof LOOPBACK {
  if (host !== LOOPBACK) {
    throw new Error(`desktop-kit/service: refused to listen on ${JSON.stringify(host)}: the service listens on ${LOOPBACK} only`);
  }
}

/** Listens on 127.0.0.1 and resolves with the address, or closes the server and throws if it is anything else. */
export async function listenLoopback(server: http.Server, port: number, host: unknown = LOOPBACK): Promise<AddressInfo> {
  assertLoopbackHost(host);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`desktop-kit/service: the port ${port} is not a port`);
  await new Promise<void>((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException) => {
      reject(err.code === 'EADDRINUSE'
        ? new Error(`desktop-kit/service: ${LOOPBACK}:${port} is in use (is the service already running?)`)
        : err);
    };
    server.once('error', onError);
    server.listen({ port, host, exclusive: true }, () => { server.off('error', onError); resolve(); });
  });
  const a = server.address();
  if (!a || typeof a === 'string' || a.address !== LOOPBACK) {
    await new Promise((r) => server.close(r));
    throw new Error(`desktop-kit/service: the server came up on ${JSON.stringify(a)}, not ${LOOPBACK}; closed it`);
  }
  return a;
}

// Node's inspector opens a debugging port of its own: a service host never runs with one.
const INSPECTOR = /(^|\s)--(inspect|inspect-brk|inspect-wait|inspect-port|inspect-publish-uid)(=|\s|$)/;

/** Throws when this Node process was started with an inspector flag (on its command line or in NODE_OPTIONS). */
export function assertNoInspector(execArgv: readonly string[] = process.execArgv, nodeOptions: string = process.env.NODE_OPTIONS ?? ''): void {
  const bad = [...execArgv, nodeOptions].find((a) => INSPECTOR.test(` ${a} `));
  if (bad) throw new Error('desktop-kit/service: refused to run with a Node inspector flag (a debugging port); start it with plain node');
}
