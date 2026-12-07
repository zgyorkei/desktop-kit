// The running service's health, read the way the service's own CLI reads it: GET /health on 127.0.0.1 at the port in
// control.json (else service.json's port, else 47380). No token, no origin: /health is open to the machine itself.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

export const DEFAULT_PORT = 47380;
const BUSY = ['starting', 'stopping'];

/** The port the service answers on. */
export function servicePort(home) {
  for (const file of ['control.json', 'service.json']) {
    try {
      const p = JSON.parse(fs.readFileSync(path.join(home, file), 'utf8')).port;
      if (Number.isInteger(p) && p > 0 && p < 65536) return p;
    } catch { /* not there */ }
  }
  return DEFAULT_PORT;
}

/** The health answer, or null when nothing answers as the desktop-kit service. */
export function readHealth(home, timeoutMs = 3000) {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port: servicePort(home), method: 'GET', path: '/health', timeout: timeoutMs }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { text += c; });
      res.on('end', () => {
        try {
          const body = JSON.parse(text);
          resolve(res.statusCode === 200 && body?.service === 'desktop-kit-service' ? body : null);
        } catch { resolve(null); }
      });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
    req.end();
  });
}

/** Whether a health answer means "up": every service settled and none failed. */
export function settled(health) {
  if (!health || health.service !== 'desktop-kit-service') return { ok: false, done: false, failed: [] };
  const services = Array.isArray(health.services) ? health.services : [];
  const failed = services.filter((s) => s.state === 'failed').map((s) => s.name);
  const busy = services.some((s) => BUSY.includes(s.state));
  return { ok: !busy && failed.length === 0, done: !busy, failed };
}

/**
 * Waits until the service answers with every service settled (up to timeoutMs, 90 s by default).
 * Resolves { ok, health, failed, reason }.
 */
export async function waitHealthy({ home, health = readHealth, timeoutMs = 90_000, intervalMs = 1500, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now }) {
  const until = now() + timeoutMs;
  let last = null;
  for (;;) {
    last = await health(home);
    const s = settled(last);
    if (s.done) return { ok: s.ok, health: last, failed: s.failed, reason: s.ok ? '' : `failed: ${s.failed.join(', ')}` };
    if (now() >= until) return { ok: false, health: last, failed: s.failed, reason: last ? 'a service was still starting after the wait' : 'the service did not answer' };
    await sleep(intervalMs);
  }
}

/** The health as lines: each service's state and each app's lease role. */
export function describeHealth(h) {
  if (!h) return ['the service does not answer'];
  const lines = [`desktop-kit service ${h.version ?? '?'} on ${h.machine?.name ?? '?'}, lease ${h.lease?.mode ?? '?'}${h.lease?.preferred ? ' (preferred holder)' : ''}`];
  for (const [app, l] of Object.entries(h.lease?.apps ?? {})) {
    lines.push(`  lease ${app}: ${l.holds ? 'held here' : l.holder ? `held by ${l.holder.name}` : 'not held'}${l.role ? ` [${l.role}]` : ''}`);
  }
  for (const s of h.services ?? []) lines.push(`  ${String(s.name).padEnd(24)} ${String(s.state).padEnd(8)}${s.error ? ` (${s.error})` : ''}`);
  if (!(h.services ?? []).length) lines.push('  no service registered');
  return lines;
}
