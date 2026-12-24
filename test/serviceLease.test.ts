import { createVerify, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DATASTORE_SCOPE, HAND_BACK_TIMEOUT_MS, LEASE_MARGIN_MS, LEASE_RENEW_MS, LEASE_RETRY_MS, LEASE_TTL_MS, TOKEN_URL,
  assertKeyFileOutsideRepository, createFirestoreLease, defineService, failClosed, firestoreLease,
  firestoreStore, leaseFromSetting, leasePath, loadSettings, memoryLogger, parseServiceAccountKey, parseSettings, registerService,
  runPath, serviceAccountToken, soloLease, startServiceHost,
  type DocData, type FirestoreLease, type FirestoreLeaseOptions, type Lease, type LeaseStore, type ServiceHost,
} from '../src/service/index.ts';
import { main } from '../src/service/cli.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP = 'lego-tracker';
const T0 = Date.UTC(2026, 10, 20, 12, 0, 0);
// the defaults (LT.FIRESTORE-QUOTA.FIX-10: renew every 5 minutes, hold 15; a spec below pins them to the exports)
const TTL = 900_000;
const RENEW = 300_000;
const MARGIN = 15_000;

const dirs: string[] = [];
const hosts: ServiceHost[] = [];
const leases: Lease[] = [];
const tempDir = (prefix = 'dk-lease-'): string => {
  const d = mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(d);
  return d;
};

afterEach(async () => {
  for (const h of hosts.splice(0)) await h.stop();
  for (const l of leases.splice(0)) await l.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(cond: () => boolean, what: string, ms = 4000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await wait(10);
  }
}

const copy = (d: DocData): DocData => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v instanceof Date ? new Date(v) : v]));

/**
 * Firestore, faked: a read answers the documents as they were when it was made, and every call waits a turn of the
 * event loop, so two machines that start together both read before either writes. A write's precondition is checked
 * when it lands, as Firestore's commit does.
 */
class FakeFirestore {
  readonly docs = new Map<string, { data: DocData; version: string }>();
  down = false;
  writes = 0;
  reads = 0;
  private v = 0;

  store(): LeaseStore {
    const turn = () => new Promise<void>((r) => setImmediate(r));
    const check = () => { if (this.down) throw new Error('fetch failed (offline)'); };
    return {
      get: async (p) => {
        this.reads++;
        const d = this.down ? undefined : this.docs.get(p);
        const snapshot = d ? { data: copy(d.data), version: d.version } : null;
        await turn();
        check();
        return snapshot;
      },
      create: async (p, data) => {
        await turn();
        check();
        if (this.docs.has(p)) return false;
        this.docs.set(p, { data: copy(data), version: `v${++this.v}` });
        this.writes++;
        return true;
      },
      update: async (p, data, version) => {
        await turn();
        check();
        const d = this.docs.get(p);
        if (!d || d.version !== version) return false;
        this.docs.set(p, { data: copy(data), version: `v${++this.v}` });
        this.writes++;
        return true;
      },
    };
  }

  data(p: string): DocData | undefined { return this.docs.get(p)?.data; }
}

/** A fake clock the leases read. */
const clock = (start = T0) => {
  const c = { t: start, now: () => c.t };
  return c;
};

function machine(db: FakeFirestore, id: string, o: Partial<FirestoreLeaseOptions> & { clock?: { now: () => number } } = {}): FirestoreLease & { log: ReturnType<typeof memoryLogger> } {
  const log = memoryLogger();
  const lease = firestoreLease({
    machine: { id, name: id.toUpperCase() },
    log,
    storeFor: (app) => (app === APP ? db.store() : undefined),
    schedule: false,
    ...(o.clock ? { now: o.clock.now } : {}),
    ...o,
  });
  leases.push(lease);
  return Object.assign(lease, { log });
}

describe('the shared lease (Firestore faked)', () => {
  it('of two machines that start together, exactly one takes the lease', async () => {
    for (const [first, second, preferredFirst] of [['pc-a', 'pc-b', false], ['pc-b', 'pc-a', false], ['mini', 'pc', true], ['pc', 'mini', false]] as const) {
      const db = new FakeFirestore();
      const c = clock();
      const a = machine(db, first, { clock: c, preferred: preferredFirst });
      const b = machine(db, second, { clock: c, preferred: !preferredFirst && first === 'pc' });
      a.want(APP);
      b.want(APP);
      await Promise.all([a.check(APP), b.check(APP)]);
      const holders = [a, b].filter((m) => m.state(APP).holds);
      expect(holders).toHaveLength(1);
      const holderId = db.data(leasePath(APP))?.holder;
      expect(holders[0].state(APP)).toMatchObject({ holds: true, holder: { id: holderId }, expiresAt: T0 + TTL, role: 'holder' });
      const other = holders[0] === a ? b : a;
      expect(other.state(APP)).toMatchObject({ holds: false, holder: { id: holderId } });
      expect(['standby', 'asking']).toContain(other.state(APP).role);
    }
  });

  it('is taken over only after the hold ran out, and the old holder stops first', async () => {
    const db = new FakeFirestore();
    const c = clock();
    const a = machine(db, 'pc-a', { clock: c });
    const b = machine(db, 'pc-b', { clock: c });
    a.want(APP);
    await a.check(APP);
    expect(a.state(APP).holds).toBe(true);

    // a stops renewing (its PC slept); b looks while the hold is live
    b.want(APP);
    c.t = T0 + RENEW;
    await b.check(APP);
    expect(b.state(APP)).toMatchObject({ holds: false, holder: { id: 'pc-a', name: 'PC-A' }, role: 'standby' });

    // a stops believing a margin before the hold's end ...
    c.t = T0 + TTL - MARGIN - 1;
    expect(a.state(APP).holds).toBe(true);
    c.t = T0 + TTL - MARGIN;
    expect(a.state(APP).holds).toBe(false);
    // ... and b takes it only a margin after
    c.t = T0 + TTL + MARGIN - 1;
    await b.check(APP);
    expect(b.state(APP).holds).toBe(false);
    c.t = T0 + TTL + MARGIN;
    await b.check(APP);
    expect(b.state(APP)).toMatchObject({ holds: true, role: 'holder', expiresAt: T0 + TTL + MARGIN + TTL });
    expect(db.data(leasePath(APP))).toMatchObject({ holder: 'pc-b', name: 'PC-B' });

    // a wakes up: it finds the lease taken and does not take it back
    await a.check(APP);
    expect(a.state(APP)).toMatchObject({ holds: false, holder: { id: 'pc-b' }, role: 'standby' });
    expect(a.log.lines.join('\n')).toContain('held by PC-B now');
    expect(db.data(leasePath(APP))?.holder).toBe('pc-b');
  });

  it('never takes a live lease: the preferred machine only asks, and the others wait', async () => {
    const db = new FakeFirestore();
    const c = clock();
    const pc = machine(db, 'pc', { clock: c });
    const mini = machine(db, 'mini', { clock: c, preferred: true });
    const other = machine(db, 'pc-2', { clock: c });
    pc.want(APP);
    await pc.check(APP);

    mini.want(APP);
    c.t = T0 + 1000;
    await mini.check(APP);
    expect(mini.state(APP)).toMatchObject({ holds: false, holder: { id: 'pc' }, role: 'asking' });
    expect(db.data(leasePath(APP))).toMatchObject({ holder: 'pc', wantedBy: 'mini', wantedName: 'MINI' });

    // asking again soon writes nothing; a machine that is not preferred neither takes nor asks
    const writes = db.writes;
    c.t = T0 + 30_000;
    await mini.check(APP);
    other.want(APP);
    await other.check(APP);
    expect(db.writes).toBe(writes);
    expect(mini.state(APP).holds).toBe(false);
    expect(other.state(APP)).toMatchObject({ holds: false, role: 'standby' });

    // nobody takes it while it is live, however often they look
    for (const t of [T0 + RENEW, T0 + 2 * RENEW, T0 + TTL + MARGIN - 1]) {
      c.t = t;
      await mini.check(APP);
      await other.check(APP);
      expect(db.data(leasePath(APP))?.holder).toBe('pc');
    }

    // the preferred machine holds it: the others neither take nor ask
    const db2 = new FakeFirestore();
    const mini2 = machine(db2, 'mini', { clock: c, preferred: true });
    const pc2 = machine(db2, 'pc', { clock: c });
    mini2.want(APP);
    await mini2.check(APP);
    pc2.want(APP);
    const w2 = db2.writes;
    await pc2.check(APP);
    expect(db2.writes).toBe(w2);
    expect(pc2.state(APP)).toMatchObject({ holds: false, holder: { id: 'mini' }, role: 'standby' });
  });

  it('hands the lease back to the preferred machine: the services stop before the document is freed', async () => {
    const db = new FakeFirestore();
    const c = clock();
    const pc = machine(db, 'pc', { clock: c, handBackTimeoutMs: 5000 });
    const mini = machine(db, 'mini', { clock: c, preferred: true });
    const roles: string[] = [];
    let stopped!: () => void;
    const servicesStopped = new Promise<void>((r) => { stopped = r; });
    pc.onChange((app) => {
      const s = pc.state(app);
      roles.push(s.role!);
      // the host stops the leased services here; the lease waits for it
      return s.role === 'handing-back' ? servicesStopped : undefined;
    });
    pc.want(APP);
    await pc.check(APP);
    expect(roles).toEqual(['holder']);

    mini.want(APP);
    c.t = T0 + 1000;
    await mini.check(APP);
    expect(mini.state(APP).role).toBe('asking');

    // the PC's next renewal finds the ask
    c.t = T0 + RENEW;
    const handing = pc.check(APP);
    await until(() => roles.includes('handing-back'), 'the hand-back to start');
    expect(pc.state(APP)).toMatchObject({ holds: false, role: 'handing-back' });
    // still the PC's while its services stop: the mini PC does not take it yet
    expect(db.data(leasePath(APP))?.holder).toBe('pc');
    c.t = T0 + RENEW + 500;
    await mini.check(APP);
    expect(mini.state(APP).holds).toBe(false);

    stopped();
    await handing;
    expect(db.data(leasePath(APP))).toMatchObject({ holder: null, expiresAt: null, wantedBy: 'mini' });
    expect(pc.state(APP)).toMatchObject({ holds: false, role: 'standby' });
    expect(pc.log.lines.join('\n')).toContain('handed the lease of lego-tracker over');

    // the PC does not take back the free lease the mini PC asked for
    c.t = T0 + RENEW + 1000;
    await pc.check(APP);
    expect(pc.state(APP).holds).toBe(false);
    expect(db.data(leasePath(APP))?.holder).toBe(null);

    await mini.check(APP);
    expect(mini.state(APP)).toMatchObject({ holds: true, role: 'holder' });
    expect(db.data(leasePath(APP))).toMatchObject({ holder: 'mini', preferred: true, wantedBy: null });
    await pc.check(APP);
    expect(pc.state(APP)).toMatchObject({ holds: false, holder: { id: 'mini' }, role: 'standby' });
  });

  it('hands back within its time limit even when the services do not say they stopped', async () => {
    const db = new FakeFirestore();
    const c = clock();
    const pc = machine(db, 'pc', { clock: c, handBackTimeoutMs: 30 });
    const mini = machine(db, 'mini', { clock: c, preferred: true });
    pc.onChange(() => new Promise(() => {}));
    pc.want(APP);
    await pc.check(APP);
    mini.want(APP);
    await mini.check(APP);
    c.t = T0 + RENEW;
    await pc.check(APP);
    expect(db.data(leasePath(APP))?.holder).toBe(null);
    expect(pc.log.lines.join('\n')).toContain('took longer than 30 ms');
  });

  it('lets the lease go when the service is switched off, so the other machine takes it at once', async () => {
    const db = new FakeFirestore();
    const c = clock();
    const pc = machine(db, 'pc', { clock: c });
    const mini = machine(db, 'mini', { clock: c, preferred: true });
    pc.want(APP);
    await pc.check(APP);
    await pc.release(APP);
    expect(pc.state(APP)).toMatchObject({ holds: false, role: 'off' });
    expect(db.data(leasePath(APP))?.holder).toBe(null);
    mini.want(APP);
    c.t = T0 + 1000;
    await mini.check(APP);
    expect(mini.state(APP).holds).toBe(true);

    // the preferred machine switched off while asking: its ask goes, the holder keeps the lease
    const db2 = new FakeFirestore();
    const pc2 = machine(db2, 'pc', { clock: c });
    const mini2 = machine(db2, 'mini', { clock: c, preferred: true });
    pc2.want(APP);
    await pc2.check(APP);
    mini2.want(APP);
    await mini2.check(APP);
    expect(db2.data(leasePath(APP))?.wantedBy).toBe('mini');
    await mini2.release(APP);
    expect(db2.data(leasePath(APP))).toMatchObject({ holder: 'pc', wantedBy: null });
    c.t += RENEW;
    await pc2.check(APP);
    expect(pc2.state(APP)).toMatchObject({ holds: true, role: 'holder' });
  });

  it('claims a timed job\'s run once: never twice, a failed run once more, a crashed one never', async () => {
    const db = new FakeFirestore();
    const c = clock();
    const mini = machine(db, 'mini', { clock: c, preferred: true });
    const pc = machine(db, 'pc', { clock: c });
    const JOB = 'lt-prices.daily-0400';
    mini.want(APP);
    await mini.check(APP);

    // two claims at once: one wins
    const both = await Promise.all([mini.claimRun(APP, JOB, '2026-11-20'), mini.claimRun(APP, JOB, '2026-11-20')]);
    expect(both.filter(Boolean)).toHaveLength(1);
    await mini.finishRun!(APP, JOB, '2026-11-20', true);
    expect(db.data(runPath(APP, JOB, '2026-11-20'))).toMatchObject({ state: 'done', holder: 'mini', attempts: 1 });
    expect(await mini.claimRun(APP, JOB, '2026-11-20')).toBe(false);

    expect(await mini.claimRun(APP, JOB, '2026-11-21')).toBe(true);
    await mini.finishRun!(APP, JOB, '2026-11-21', false);
    expect(db.data(runPath(APP, JOB, '2026-11-21'))).toMatchObject({ state: 'failed', attempts: 1 });
    // a run cut off (the machine went down while running): never made again
    expect(await mini.claimRun(APP, JOB, '2026-11-22')).toBe(true);

    // the PC takes over
    await mini.release(APP);
    pc.want(APP);
    await pc.check(APP);
    expect(pc.state(APP).holds).toBe(true);
    expect(await pc.claimRun(APP, JOB, '2026-11-20')).toBe(false);
    expect(await pc.claimRun(APP, JOB, '2026-11-22')).toBe(false);
    // the failed run: tried once more, then left
    expect(await pc.claimRun(APP, JOB, '2026-11-21')).toBe(true);
    expect(db.data(runPath(APP, JOB, '2026-11-21'))).toMatchObject({ state: 'running', holder: 'pc', attempts: 2 });
    await pc.finishRun!(APP, JOB, '2026-11-21', false);
    expect(await pc.claimRun(APP, JOB, '2026-11-21')).toBe(false);
    expect(db.data(runPath(APP, JOB, '2026-11-21'))).toMatchObject({ state: 'failed', attempts: 2 });

    // a machine that does not hold the lease claims nothing and writes nothing
    const writes = db.writes;
    expect(await mini.claimRun(APP, JOB, '2026-11-23')).toBe(false);
    expect(db.writes).toBe(writes);
    expect(db.data(runPath(APP, JOB, '2026-11-23'))).toBeUndefined();
    expect(() => runPath(APP, 'a/b', 'x')).toThrow();
    expect(() => runPath(APP, JOB, '..')).toThrow();
  });

  it('claims a retried run on the options: again takes back this machine\'s own run that still reads running, maxAttempts raises the cap, the default stays 2 (DK.SERVICE.DAILY-RETRY)', async () => {
    const db = new FakeFirestore();
    const c = clock();
    const mini = machine(db, 'mini', { clock: c, preferred: true });
    const pc = machine(db, 'pc', { clock: c });
    const JOB = 'lt-prices.daily-0400';
    const DAY = '2026-11-20';
    mini.want(APP);
    await mini.check(APP);

    // a run whose end could not be written (the store's quota is what it failed on): the record still reads running
    expect(await mini.claimRun(APP, JOB, DAY)).toBe(true);
    expect(await mini.claimRun(APP, JOB, DAY)).toBe(false);
    expect(await mini.claimRun(APP, JOB, DAY, {})).toBe(false);
    expect(await mini.claimRun(APP, JOB, DAY, { maxAttempts: 24 })).toBe(false);
    // ...unless the caller knows it failed: then its own record is claimed again
    expect(await mini.claimRun(APP, JOB, DAY, { again: true })).toBe(true);
    expect(db.data(runPath(APP, JOB, DAY))).toMatchObject({ state: 'running', holder: 'mini', attempts: 2 });
    // the default cap of 2 attempts stands for it
    expect(await mini.claimRun(APP, JOB, DAY, { again: true })).toBe(false);
    expect(db.data(runPath(APP, JOB, DAY))).toMatchObject({ attempts: 2 });
    // a higher cap lets the day go on: up to the attempts named, this one included
    for (let n = 3; n <= 5; n++) {
      expect(await mini.claimRun(APP, JOB, DAY, { again: true, maxAttempts: 5 })).toBe(true);
      expect(db.data(runPath(APP, JOB, DAY))).toMatchObject({ state: 'running', attempts: n });
    }
    expect(await mini.claimRun(APP, JOB, DAY, { again: true, maxAttempts: 5 })).toBe(false);
    expect(db.data(runPath(APP, JOB, DAY))).toMatchObject({ attempts: 5 });

    // a run that ended in failure (and was written so) is claimed again on the cap alone
    const FAILED = '2026-11-21';
    expect(await mini.claimRun(APP, JOB, FAILED)).toBe(true);
    await mini.finishRun!(APP, JOB, FAILED, false);
    expect(await mini.claimRun(APP, JOB, FAILED, { maxAttempts: 3 })).toBe(true);
    await mini.finishRun!(APP, JOB, FAILED, false);
    expect(await mini.claimRun(APP, JOB, FAILED, { maxAttempts: 3 })).toBe(true);
    await mini.finishRun!(APP, JOB, FAILED, false);
    expect(await mini.claimRun(APP, JOB, FAILED, { maxAttempts: 3 })).toBe(false);
    expect(db.data(runPath(APP, JOB, FAILED))).toMatchObject({ state: 'failed', attempts: 3 });
    // a cap below the lease's own does not lower it
    const LOW = '2026-11-22';
    expect(await mini.claimRun(APP, JOB, LOW)).toBe(true);
    await mini.finishRun!(APP, JOB, LOW, false);
    expect(await mini.claimRun(APP, JOB, LOW, { maxAttempts: 1 })).toBe(true);

    // a run that is done is never made again, whatever the options say
    const DONE = '2026-11-23';
    expect(await mini.claimRun(APP, JOB, DONE)).toBe(true);
    await mini.finishRun!(APP, JOB, DONE, true);
    expect(await mini.claimRun(APP, JOB, DONE, { again: true, maxAttempts: 24 })).toBe(false);
    expect(db.data(runPath(APP, JOB, DONE))).toMatchObject({ state: 'done', attempts: 1 });

    // another machine never takes a running record that is not its own, with again or not
    const OTHER = '2026-11-24';
    expect(await mini.claimRun(APP, JOB, OTHER)).toBe(true);
    await mini.release(APP);
    pc.want(APP);
    await pc.check(APP);
    expect(pc.state(APP).holds).toBe(true);
    expect(await pc.claimRun(APP, JOB, OTHER, { again: true, maxAttempts: 24 })).toBe(false);
    expect(db.data(runPath(APP, JOB, OTHER))).toMatchObject({ state: 'running', holder: 'mini', attempts: 1 });
    // a machine that does not hold the lease takes nothing with it either
    expect(await mini.claimRun(APP, JOB, OTHER, { again: true, maxAttempts: 24 })).toBe(false);

    // the options go through failClosed to the lease
    const seen: unknown[] = [];
    const wrapped = failClosed({ ...soloLease({ id: 'solo', name: 'SOLO' }), claimRun: (_a, _j, _s, options) => { seen.push(options); return Promise.resolve(true); } }, memoryLogger());
    expect(await wrapped.claimRun(APP, JOB, DAY, { again: true, maxAttempts: 24 })).toBe(true);
    expect(seen).toEqual([{ again: true, maxAttempts: 24 }]);
  });

  it('fails closed: with Firestore out of reach nothing is taken, a hold ends when it runs out, a claim cannot be made', async () => {
    const db = new FakeFirestore();
    const c = clock();
    db.down = true;
    const pc = machine(db, 'pc', { clock: c });
    pc.want(APP);
    await pc.check(APP);
    await pc.check(APP);
    expect(pc.state(APP)).toEqual({ holds: false, role: 'unreachable' });
    expect(pc.log.lines.filter((l) => l.includes('could not be reached'))).toHaveLength(1);
    expect(db.docs.size).toBe(0);

    // a holder that loses Firestore keeps its services only until its hold would run out
    db.down = false;
    const mini = machine(db, 'mini', { clock: c, preferred: true });
    mini.want(APP);
    await mini.check(APP);
    expect(mini.state(APP).holds).toBe(true);
    db.down = true;
    c.t = T0 + RENEW;
    await mini.check(APP);
    expect(mini.state(APP)).toMatchObject({ holds: true, role: 'holder' });
    expect(mini.log.lines.join('\n')).toContain(`stop at ${new Date(T0 + TTL - MARGIN).toISOString()}`);
    await expect(mini.claimRun(APP, 'lt-prices.every-60000', '2026-11-20T120100.000Z')).rejects.toThrow(/offline/);
    await expect(failClosed(mini, memoryLogger()).claimRun(APP, 'lt-prices.every-60000', '2026-11-20T120100.000Z')).rejects.toThrow(/offline/);
    c.t = T0 + TTL - MARGIN;
    expect(mini.state(APP)).toMatchObject({ holds: false, role: 'unreachable' });
    expect(await mini.claimRun(APP, 'lt-prices.every-60000', '2026-11-20T120300.000Z')).toBe(false);

    // reachable again: taken again (the old hold has run out by then)
    db.down = false;
    c.t = T0 + TTL + MARGIN;
    await mini.check(APP);
    expect(mini.state(APP).holds).toBe(true);
    expect(mini.log.lines.join('\n')).toContain('can be reached again');

    // an app with no Firebase project set here is never held
    const other = machine(db, 'pc-3', { clock: c });
    other.want('other-app');
    await other.check('other-app');
    expect(other.state('other-app')).toEqual({ holds: false, role: 'unconfigured' });
  });

  it('on its own timers: renews, and stops at the hold\'s end when Firestore goes away', async () => {
    const db = new FakeFirestore();
    const lease = machine(db, 'mini', { preferred: true, schedule: true, ttlMs: 600, renewMs: 100, marginMs: 100, retryMs: 50 });
    const told: boolean[] = [];
    lease.onChange((app) => { told.push(lease.state(app).holds); });
    lease.want(APP);
    await until(() => lease.state(APP).holds, 'the lease to be taken');
    const first = db.data(leasePath(APP))?.expiresAt as Date;
    await until(() => (db.data(leasePath(APP))?.expiresAt as Date).getTime() > first.getTime(), 'a renewal');

    db.down = true;
    const lost = Date.now();
    await until(() => told.at(-1) === false, 'the hold to run out', 3000);
    expect(Date.now() - lost).toBeLessThan(1500);
    expect(lease.state(APP).role).toBe('unreachable');

    db.down = false;
    await until(() => told.at(-1) === true, 'the lease to be taken again', 3000);
    await lease.close();
    expect(db.data(leasePath(APP))?.holder).toBe(null);
  });
});

// ---- the slow defaults (LT.FIRESTORE-QUOTA.FIX-10): renew every 5 minutes, hold 15 ----

describe('the lease\'s default times', () => {
  it('are a 5 minute renewal and a 15 minute hold, which still leaves room for a missed renewal and a stopped job', () => {
    expect(LEASE_RENEW_MS).toBe(RENEW);
    expect(LEASE_TTL_MS).toBe(TTL);
    expect(LEASE_MARGIN_MS).toBe(MARGIN);
    expect(LEASE_RETRY_MS).toBe(20_000);
    expect(HAND_BACK_TIMEOUT_MS).toBe(60_000);
    // the holder believes in its hold until the margin before its end: one renewal may fail and the next still lands in time
    expect(LEASE_TTL_MS - LEASE_MARGIN_MS).toBeGreaterThanOrEqual(2 * LEASE_RENEW_MS);
    // the preferred machine's ask, renewed each renewal, counts for a hold's length, so it never lapses between renewals
    expect(LEASE_TTL_MS).toBeGreaterThanOrEqual(LEASE_RENEW_MS + LEASE_RETRY_MS);
    // the wait for the leased services to stop is short next to a renewal
    expect(HAND_BACK_TIMEOUT_MS).toBeLessThan(LEASE_RENEW_MS);
  });

  it('keep a live holder holding with one write in each renewal, and a machine that waits never takes or writes', async () => {
    const db = new FakeFirestore();
    const c = clock();
    const holder = machine(db, 'pc', { clock: c });
    const waiter = machine(db, 'pc-2', { clock: c });
    holder.want(APP);
    waiter.want(APP);
    await holder.check(APP);
    const writes = db.writes;
    for (let k = 1; k <= 12; k++) { // an hour
      c.t = T0 + k * RENEW - 1;
      // just before a renewal the hold is still there, with more than the margin to spare
      expect(holder.state(APP).holds).toBe(true);
      expect(holder.state(APP).expiresAt! - c.t).toBeGreaterThan(MARGIN);
      await waiter.check(APP);
      c.t = T0 + k * RENEW;
      await holder.check(APP);
      expect(holder.state(APP)).toMatchObject({ holds: true, role: 'holder', expiresAt: c.t + TTL });
      await waiter.check(APP);
      expect(waiter.state(APP)).toMatchObject({ holds: false, holder: { id: 'pc' }, role: 'standby' });
    }
    expect(db.writes).toBe(writes + 12);
    expect(db.data(leasePath(APP))?.holder).toBe('pc');
    expect(holder.log.lines.join('\n')).not.toContain('again');

    // one renewal missed (the PC was busy or the network dropped for five minutes): the next still finds the hold
    const db2 = new FakeFirestore();
    const c2 = clock();
    const late = machine(db2, 'pc', { clock: c2 });
    late.want(APP);
    await late.check(APP);
    c2.t = T0 + 2 * RENEW - 1;
    expect(late.state(APP).holds).toBe(true);
    c2.t = T0 + 2 * RENEW;
    await late.check(APP);
    expect(late.state(APP)).toMatchObject({ holds: true, expiresAt: c2.t + TTL });
    expect(db2.data(leasePath(APP))).toMatchObject({ holder: 'pc', expiresAt: new Date(c2.t + TTL) });
  });

  it('replace a holder that stopped renewing only 15 minutes and a margin after its last renewal', async () => {
    const db = new FakeFirestore();
    const c = clock();
    const dead = machine(db, 'dead', { clock: c });
    const pc = machine(db, 'pc', { clock: c });
    dead.want(APP);
    await dead.check(APP);
    c.t = T0 + RENEW;
    await dead.check(APP); // its last renewal: the PC goes off after it
    const hold = c.t + TTL;
    pc.want(APP);
    for (const t of [c.t + 1000, c.t + RENEW, c.t + 2 * RENEW, hold + MARGIN - 1]) {
      c.t = t;
      await pc.check(APP);
      expect(pc.state(APP)).toMatchObject({ holds: false, holder: { id: 'dead' }, role: 'standby' });
    }
    // the dead holder's own services would have stopped a margin before the hold's end
    c.t = hold - MARGIN;
    expect(dead.state(APP).holds).toBe(false);
    c.t = hold + MARGIN;
    await pc.check(APP);
    expect(pc.state(APP)).toMatchObject({ holds: true, role: 'holder', expiresAt: hold + MARGIN + TTL });
    expect(db.data(leasePath(APP))).toMatchObject({ holder: 'pc' });
  });

  it('honour an ask for 15 minutes: a lease handed to the preferred machine is not taken by another until the ask is stale', async () => {
    const db = new FakeFirestore();
    const c = clock();
    const pc = machine(db, 'pc', { clock: c });
    const mini = machine(db, 'mini', { clock: c, preferred: true });
    pc.want(APP);
    await pc.check(APP);
    mini.want(APP);
    c.t = T0 + 1000;
    await mini.check(APP); // the ask; the mini PC then goes away
    expect(db.data(leasePath(APP))).toMatchObject({ holder: 'pc', wantedBy: 'mini', wantedAt: new Date(T0 + 1000) });

    // the PC's next renewal (up to five minutes on) finds the ask and hands the lease back
    c.t = T0 + RENEW;
    await pc.check(APP);
    expect(db.data(leasePath(APP))).toMatchObject({ holder: null, wantedBy: 'mini' });

    // the ask counts until a hold's length after it was written
    c.t = T0 + 1000 + TTL - 1;
    await pc.check(APP);
    expect(pc.state(APP).holds).toBe(false);
    expect(db.data(leasePath(APP))?.holder).toBe(null);
    c.t = T0 + 1000 + TTL;
    await pc.check(APP);
    expect(pc.state(APP)).toMatchObject({ holds: true, role: 'holder' });
    expect(db.data(leasePath(APP))).toMatchObject({ holder: 'pc', wantedBy: null });
  });
});

describe('the lease on its own timers with the default times (fake clock)', () => {
  afterEach(() => { vi.useRealTimers(); });
  const nowClock = { now: () => Date.now() };

  it('looks once in five minutes: a holder renews and a waiting machine reads 13 times in the first hour, not 61', async () => {
    vi.useFakeTimers({ now: T0 });
    const db = new FakeFirestore();
    const holder = machine(db, 'pc', { schedule: true, clock: nowClock });
    const waiter = machine(db, 'pc-2', { schedule: true, clock: nowClock });
    holder.want(APP);
    await vi.advanceTimersByTimeAsync(1000);
    waiter.want(APP);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(holder.state(APP)).toMatchObject({ holds: true, role: 'holder' });
    expect(waiter.state(APP)).toMatchObject({ holds: false, holder: { id: 'pc' }, role: 'standby' });
    // the holder: the take, then a renewal each 5 minutes (13 writes, a read before each); the waiter, starting
    // a second later: a look at its start, then one each 5 minutes that fits in the hour (1 + 11 reads)
    expect(db.writes).toBe(13);
    expect(db.reads).toBe(13 + 12);
  });

  it('stops a holder that cannot reach Firestore 14 minutes 45 seconds after its last renewal', async () => {
    vi.useFakeTimers({ now: T0 });
    const db = new FakeFirestore();
    const lease = machine(db, 'mini', { preferred: true, schedule: true, clock: nowClock });
    const told: boolean[] = [];
    lease.onChange((app) => { told.push(lease.state(app).holds); });
    lease.want(APP);
    await vi.advanceTimersByTimeAsync(1000);
    expect(lease.state(APP).holds).toBe(true);
    await vi.advanceTimersByTimeAsync(RENEW); // renewed five minutes after the take (a few milliseconds of the store's own turns on)
    const expiresAt = (db.data(leasePath(APP))?.expiresAt as Date).getTime();
    const renewedAt = expiresAt - TTL;
    expect(renewedAt).toBeGreaterThanOrEqual(T0 + RENEW);
    expect(renewedAt).toBeLessThan(T0 + RENEW + 100);

    db.down = true;
    await vi.advanceTimersByTimeAsync(renewedAt + TTL - MARGIN - 1000 - Date.now());
    expect(lease.state(APP).holds).toBe(true);
    expect(told.at(-1)).toBe(true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(lease.state(APP)).toMatchObject({ holds: false, role: 'unreachable' });
    expect(told.at(-1)).toBe(false);
    expect(lease.log.lines.join('\n')).toContain(`stop at ${new Date(renewedAt + TTL - MARGIN).toISOString()}`);
  });

  it('takes a dead holder\'s lease a margin after its hold, which a waiting machine finds on its own', async () => {
    const db = new FakeFirestore();
    const dead = machine(db, 'dead', { clock: { now: () => T0 } });
    dead.want(APP);
    await dead.check(APP); // holds until T0 + 15 minutes; its PC then goes off
    vi.useFakeTimers({ now: T0 + 1000 });
    const pc = machine(db, 'pc', { schedule: true, clock: nowClock });
    pc.want(APP);
    await vi.advanceTimersByTimeAsync(TTL + MARGIN - 2000);
    expect(pc.state(APP)).toMatchObject({ holds: false, holder: { id: 'dead' }, role: 'standby' });
    expect(db.data(leasePath(APP))?.holder).toBe('dead');
    await vi.advanceTimersByTimeAsync(3000);
    expect(pc.state(APP)).toMatchObject({ holds: true, role: 'holder' });
    expect(db.data(leasePath(APP))?.holder).toBe('pc');
  });

  it('hands the lease to the preferred machine at the PC\'s next renewal, at most five minutes after the ask', async () => {
    vi.useFakeTimers({ now: T0 });
    const db = new FakeFirestore();
    const pc = machine(db, 'pc', { schedule: true, clock: nowClock });
    pc.want(APP);
    await vi.advanceTimersByTimeAsync(1000);
    expect(pc.state(APP).holds).toBe(true);
    const mini = machine(db, 'mini', { schedule: true, preferred: true, clock: nowClock });
    mini.want(APP);
    await vi.advanceTimersByTimeAsync(RENEW - 2000); // T0 + 5 minutes less a second: the PC has not looked again
    expect(db.data(leasePath(APP))).toMatchObject({ holder: 'pc', wantedBy: 'mini' });
    expect(mini.state(APP)).toMatchObject({ holds: false, role: 'asking' });
    await vi.advanceTimersByTimeAsync(1000 + 21_000); // the PC's renewal finds the ask; the mini PC, looking each 20 s, takes the lease
    expect(mini.state(APP)).toMatchObject({ holds: true, role: 'holder' });
    expect(pc.state(APP).holds).toBe(false);
    expect(db.data(leasePath(APP))).toMatchObject({ holder: 'mini', preferred: true, wantedBy: null });
    await vi.advanceTimersByTimeAsync(2 * RENEW);
    expect(db.data(leasePath(APP))?.holder).toBe('mini');
    expect(pc.state(APP)).toMatchObject({ holds: false, holder: { id: 'mini' }, role: 'standby' });
  });
});

// ---- the REST store and the sign-in ----

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const PROJECT = 'lease-test-1';
const EMAIL = `lease-runner@${PROJECT}.iam.gserviceaccount.com`;
/** A service account key made up for the test (a key pair made at run time, for no account). */
const keyText = (o: Record<string, unknown> = {}) =>
  JSON.stringify({ type: 'service_account', project_id: PROJECT, private_key_id: 'test', private_key: privateKey, client_email: EMAIL, ...o });

interface Call { url: string; method: string; headers: Record<string, string>; body?: string }

/** The commit a call carried, as far as the tests read it. */
interface Commit { writes: Array<{ update: { name: string; fields: unknown }; currentDocument: unknown }> }
const commitOf = (c: Call): Commit => JSON.parse(c.body!) as Commit;

function fakeFetch(answer: (c: Call) => { status: number; body?: unknown }) {
  const calls: Call[] = [];
  const f = ((input: string | URL | Request, init?: RequestInit) => {
    const c: Call = {
      url: typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      method: init?.method ?? 'GET',
      headers: { ...(init?.headers as Record<string, string> | undefined) },
      ...(typeof init?.body === 'string' ? { body: init.body } : {}),
    };
    calls.push(c);
    const a = answer(c);
    return Promise.resolve(new Response(a.body === undefined ? '' : JSON.stringify(a.body), { status: a.status, headers: { 'Content-Type': 'application/json' } }));
  }) as typeof fetch;
  return { fetch: f, calls };
}

const tokenAnswer = (n: { i: number }) => ({ status: 200, body: { access_token: `tok-${++n.i}`, expires_in: 3600, token_type: 'Bearer' } });

describe('the shared lease\'s store (Firestore REST) and sign-in', () => {
  it('signs in as the service account: an RS256 JWT for Firestore\'s scope, the token kept in memory', async () => {
    const dir = tempDir();
    const keyFile = path.join(dir, 'key.json');
    writeFileSync(keyFile, keyText());
    const n = { i: 0 };
    const { fetch, calls } = fakeFetch(() => tokenAnswer(n));
    let t = T0;
    const token = serviceAccountToken(keyFile, { fetch, now: () => t });
    expect(await Promise.all([token(), token()])).toEqual(['tok-1', 'tok-1']);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(TOKEN_URL);
    const form = new URLSearchParams(calls[0].body);
    expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    const [h, p, s] = form.get('assertion')!.split('.') as [string, string, string];
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({ alg: 'RS256', typ: 'JWT' });
    expect(JSON.parse(Buffer.from(p, 'base64url').toString())).toEqual({ iss: EMAIL, scope: DATASTORE_SCOPE, aud: TOKEN_URL, iat: T0 / 1000, exp: T0 / 1000 + 3600 });
    expect(createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, Buffer.from(s, 'base64url'))).toBe(true);

    t = T0 + 50 * 60_000;
    expect(await token()).toBe('tok-1');
    t = T0 + 56 * 60_000;
    expect(await token()).toBe('tok-2');
    expect(calls).toHaveLength(2);
  });

  it('says why a sign-in was refused, without the key or the assertion', async () => {
    const dir = tempDir();
    const keyFile = path.join(dir, 'key.json');
    writeFileSync(keyFile, keyText());
    const { fetch } = fakeFetch(() => ({ status: 400, body: { error: 'invalid_grant', error_description: 'Invalid JWT Signature.' } }));
    const err = await serviceAccountToken(keyFile, { fetch })().catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe('Google refused the service account\'s sign-in (400 invalid_grant: Invalid JWT Signature.)');
    expect((err as Error).message).not.toContain('PRIVATE KEY');

    expect(() => parseServiceAccountKey('not json')).toThrow('the key file is not JSON');
    expect(() => parseServiceAccountKey(JSON.stringify({ type: 'authorized_user', refresh_token: 'x' }))).toThrow(/service account/);
    const bad = (() => { try { parseServiceAccountKey(keyText({ client_email: 'nobody' })); return ''; } catch (e) { return (e as Error).message; } })();
    expect(bad).toContain('client_email');
    expect(bad).not.toContain('PRIVATE KEY');
    expect(() => assertKeyFileOutsideRepository(path.join(repoRoot, 'key.json'))).toThrow(/inside the repository/);
    expect(() => assertKeyFileOutsideRepository('key.json')).toThrow(/absolute/);
    // a key file that is missing: the sign-in fails (the lease then fails closed)
    await expect(serviceAccountToken(path.join(dir, 'gone.json'), { fetch })()).rejects.toThrow('the key file could not be read (ENOENT)');
  });

  it('reads, creates and updates a document with a precondition (compare and set)', async () => {
    const base = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
    const doc = `projects/${PROJECT}/databases/(default)/documents/leases/lego-tracker`;
    let next: { status: number; body?: unknown } = { status: 200 };
    const { fetch, calls } = fakeFetch(() => next);
    const store = firestoreStore({ projectId: PROJECT, token: () => Promise.resolve('tok-1'), fetch });

    next = { status: 404, body: { error: { code: 404, message: `Document "${doc}" not found.`, status: 'NOT_FOUND' } } };
    expect(await store.get('leases/lego-tracker')).toBe(null);
    expect(calls[0]).toMatchObject({ url: `${base}/leases/lego-tracker`, method: 'GET', headers: { Authorization: 'Bearer tok-1' } });

    next = { status: 404, body: { error: { code: 404, message: `The database (default) does not exist for project ${PROJECT}`, status: 'NOT_FOUND' } } };
    await expect(store.get('leases/lego-tracker')).rejects.toThrow('Firestore refused the read (404 NOT_FOUND');

    next = {
      status: 200,
      body: {
        name: doc,
        fields: {
          holder: { stringValue: 'mini' }, preferred: { booleanValue: true }, expiresAt: { timestampValue: '2026-11-20T12:03:00Z' },
          attempts: { integerValue: '2' }, wantedBy: { nullValue: null }, other: { mapValue: {} },
        },
        updateTime: '2026-11-20T12:00:00.123456Z',
      },
    };
    expect(await store.get('leases/lego-tracker')).toEqual({
      data: { holder: 'mini', preferred: true, expiresAt: new Date('2026-11-20T12:03:00Z'), attempts: 2, wantedBy: null },
      version: '2026-11-20T12:00:00.123456Z',
    });

    next = { status: 200, body: { writeResults: [{}] } };
    const data: DocData = { holder: 'mini', preferred: true, expiresAt: new Date(T0), ratio: 1.5, wantedBy: null };
    expect(await store.create('leases/lego-tracker', data)).toBe(true);
    expect(calls.at(-1)!.url).toBe(`${base}:commit`);
    expect(JSON.parse(calls.at(-1)!.body!)).toEqual({
      writes: [{
        update: {
          name: doc,
          fields: {
            holder: { stringValue: 'mini' }, preferred: { booleanValue: true }, expiresAt: { timestampValue: new Date(T0).toISOString() },
            ratio: { doubleValue: 1.5 }, wantedBy: { nullValue: null },
          },
        },
        currentDocument: { exists: false },
      }],
    });
    next = { status: 409, body: { error: { code: 409, message: 'Document already exists', status: 'ALREADY_EXISTS' } } };
    expect(await store.create('leases/lego-tracker', data)).toBe(false);

    next = { status: 400, body: { error: { code: 400, message: 'the stored version does not match', status: 'FAILED_PRECONDITION' } } };
    expect(await store.update('leases/lego-tracker', data, 'v-old')).toBe(false);
    expect(commitOf(calls.at(-1)!).writes[0].currentDocument).toEqual({ updateTime: 'v-old' });

    next = { status: 403, body: { error: { code: 403, message: 'Missing or insufficient permissions.', status: 'PERMISSION_DENIED' } } };
    await expect(store.update('leases/lego-tracker', data, 'v1')).rejects.toThrow('Firestore refused the write (403 PERMISSION_DENIED: Missing or insufficient permissions.)');

    expect(() => firestoreStore({ projectId: 'Not A Project', token: () => Promise.resolve('t') })).toThrow(/project id/);
    expect(() => firestoreStore({ projectId: PROJECT, databaseId: '../x', token: () => Promise.resolve('t') })).toThrow(/database id/);
  });

  it('is built from the settings: each app in its own project, signed in with the key in the profile', async () => {
    const dir = tempDir();
    const keyFile = path.join(dir, 'lego-tracker.json');
    writeFileSync(keyFile, keyText());
    const n = { i: 0 };
    const docs = new Map<string, string>();
    const { fetch, calls } = fakeFetch((c) => {
      if (c.url === TOKEN_URL) return tokenAnswer(n);
      if (c.method === 'GET') return { status: 404, body: { error: { code: 404, message: 'Document not found.', status: 'NOT_FOUND' } } };
      const w = commitOf(c).writes[0];
      docs.set(w.update.name, JSON.stringify(w.update.fields));
      return { status: 200, body: { writeResults: [{}] } };
    });
    const lease = createFirestoreLease(
      { machine: { id: 'mini', name: 'MINI' }, log: memoryLogger(), dataDir: dir, fetch, setting: { preferred: true, apps: { [APP]: { projectId: PROJECT, keyFile } } } },
      { schedule: false },
    );
    leases.push(lease);
    expect(lease).toMatchObject({ mode: 'firestore', preferred: true });
    lease.want(APP);
    await lease.check(APP);
    expect(lease.state(APP)).toMatchObject({ holds: true, holder: { id: 'mini' }, role: 'holder' });
    expect(calls.filter((c) => c.url === TOKEN_URL)).toHaveLength(1);
    expect(calls.filter((c) => c.url !== TOKEN_URL).every((c) => c.headers.Authorization === 'Bearer tok-1')).toBe(true);
    expect([...docs.keys()]).toEqual([`projects/${PROJECT}/databases/(default)/documents/leases/lego-tracker`]);

    // an app with no project set here: never held
    lease.want('other-app');
    await lease.check('other-app');
    expect(lease.state('other-app')).toEqual({ holds: false, role: 'unconfigured' });

    // a sign-in that is refused: nothing is held (fail closed), and the warning carries no key
    const refused = fakeFetch(() => ({ status: 401, body: { error: 'invalid_client' } }));
    const log = memoryLogger();
    const shut = createFirestoreLease(
      { machine: { id: 'pc', name: 'PC' }, log, dataDir: dir, fetch: refused.fetch, setting: { preferred: false, apps: { [APP]: { projectId: PROJECT, keyFile } } } },
      { schedule: false },
    );
    leases.push(shut);
    shut.want(APP);
    await shut.check(APP);
    expect(shut.state(APP)).toEqual({ holds: false, role: 'unreachable' });
    expect(log.lines.join('\n')).toContain('refused the service account\'s sign-in (401 invalid_client)');
    expect(log.lines.join('\n')).not.toContain('PRIVATE KEY');
  });
});

describe('the shared lease\'s settings and commands', () => {
  it('reads the setting, leaving out an app entry that is doubtful', async () => {
    const warnings: string[] = [];
    const keyFile = path.join(os.tmpdir(), 'k.json');
    const s = parseSettings({
      machine: { id: 'm', name: 'MINI' },
      lease: {
        firestore: {
          preferred: true,
          apps: {
            [APP]: { projectId: PROJECT, keyFile },
            'with-db': { projectId: PROJECT, keyFile, databaseId: 'leases-db' },
            'bad-project': { projectId: 'Bad Project', keyFile },
            'relative-key': { projectId: PROJECT, keyFile: 'k.json' },
            'Bad Name': { projectId: PROJECT, keyFile },
          },
        },
      },
    }, (m) => warnings.push(m));
    expect(s.lease).toEqual({ firestore: { preferred: true, apps: { [APP]: { projectId: PROJECT, keyFile }, 'with-db': { projectId: PROJECT, keyFile, databaseId: 'leases-db' } } } });
    expect(warnings).toHaveLength(3);
    expect(() => parseSettings({ machine: { id: 'm', name: 'M' }, lease: { firestore: 'yes' } })).toThrow();

    const lease = await leaseFromSetting(s.lease, { machine: { id: 'm', name: 'MINI' }, log: memoryLogger(), dataDir: os.tmpdir() });
    leases.push(lease);
    expect(lease.mode).toBe('firestore');
    expect(lease.preferred).toBe(true);
    // nothing is held before it is looked at
    expect(lease.state(APP)).toEqual({ holds: false, role: 'off' });
  });

  it('lease app add copies the key into the profile, never prints it, and lease app remove deletes the copy', async () => {
    const home = tempDir();
    const downloads = tempDir('dk-lease-dl-');
    const downloaded = path.join(downloads, 'lease-test-1-abc123.json');
    writeFileSync(downloaded, keyText());
    const env = { ...process.env, DESKTOP_KIT_SERVICE_HOME: home };
    const lines: string[] = [];
    const out = (l: string) => { lines.push(l); };
    const copyFile = path.join(home, 'lease', 'keys', `${APP}.json`);

    expect(await main(['lease', 'preferred', 'on'], { env, out, err: out })).toBe(1);
    expect(await main(['lease', 'app', 'add', APP, downloaded], { env, out, err: out })).toBe(0);
    expect(loadSettings(home).lease).toEqual({ firestore: { preferred: false, apps: { [APP]: { projectId: PROJECT, keyFile: copyFile } } } });
    expect(readFileSync(copyFile, 'utf8')).toBe(readFileSync(downloaded, 'utf8'));
    expect(lines.join('\n')).toContain(EMAIL);
    expect(lines.join('\n')).toContain('delete the downloaded key file');

    // again without the file (the copy is reused), with a database
    expect(await main(['lease', 'app', 'add', APP, '--database', 'leases-db'], { env, out, err: out })).toBe(0);
    expect(loadSettings(home).lease).toMatchObject({ firestore: { apps: { [APP]: { projectId: PROJECT, keyFile: copyFile, databaseId: 'leases-db' } } } });
    expect(await main(['lease', 'app', 'add', 'other-app', downloaded, '--project', 'Bad Project'], { env, out, err: out })).toBe(2);
    expect(await main(['lease', 'app', 'add', 'other-app'], { env, out, err: out })).toBe(2);
    writeFileSync(path.join(downloads, 'user.json'), JSON.stringify({ type: 'authorized_user', refresh_token: 'not-a-real-one' }));
    expect(await main(['lease', 'app', 'add', 'other-app', path.join(downloads, 'user.json')], { env, out, err: out })).toBe(1);
    expect(existsSync(path.join(home, 'lease', 'keys', 'other-app.json'))).toBe(false);

    expect(await main(['lease', 'preferred', 'on'], { env, out, err: out })).toBe(0);
    expect(loadSettings(home).lease).toMatchObject({ firestore: { preferred: true } });
    lines.length = 0;
    expect(await main(['lease'], { env, out, err: out })).toBe(0);
    expect(lines[0]).toBe('lease: shared (Firestore), this machine is the preferred holder');
    expect(lines[1]).toContain(`project ${PROJECT}, database leases-db, key ${copyFile}`);

    expect(await main(['lease', 'app', 'remove', APP], { env, out, err: out })).toBe(0);
    expect(existsSync(copyFile)).toBe(false);
    expect(loadSettings(home).lease).toEqual({ firestore: { preferred: true, apps: {} } });
    expect(await main(['lease', 'solo'], { env, out, err: out })).toBe(0);
    expect(loadSettings(home).lease).toBe('solo');
    expect(await main(['lease', 'firestore'], { env, out, err: out })).toBe(0);
    expect(loadSettings(home).lease).toEqual({ firestore: { preferred: false, apps: {} } });

    // whatever was printed, no key
    expect(lines.join('\n')).not.toContain('PRIVATE KEY');
  });
});

// ---- the host on the shared lease ----

interface Reply { status: number; json: unknown }

/** The parts of the health answer these tests read. */
interface Health { lease: unknown; app: { expiresAt: string } }
const healthOf = (r: Reply): Health => r.json as Health;

function request(port: number, route: string): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: route, headers: { host: `127.0.0.1:${port}` } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => { text += c; });
      res.on('end', () => {
        let json: unknown;
        try { json = JSON.parse(text); } catch { json = undefined; }
        resolve({ status: res.statusCode ?? 0, json });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

async function startHost(home: string, lease: Lease, definitions: ReturnType<typeof defineService>[], o: { leasedEveryMinMs?: number; now?: () => Date } = {}) {
  const log = memoryLogger();
  const host = await startServiceHost({ home, port: 0, log, version: '9.9.9', execArgv: [], nodeOptions: '', dailyCheckMs: 40, lease, definitions, ...o });
  hosts.push(host);
  return { host, log };
}

const fast = { ttlMs: 600, renewMs: 100, marginMs: 100, retryMs: 50, schedule: true } as const;

describe('the host on the shared lease', () => {
  it('runs a leased service while it holds the lease, reports it on /health, and stops it at the hold\'s end without Firestore', async () => {
    const db = new FakeFirestore();
    const home = tempDir();
    const me = loadSettings(home).machine;
    const calls = { start: 0, stop: 0 };
    const def = defineService({ name: 'lt-prices', app: APP, kind: 'leased', start: () => { calls.start++; return { stop: () => { calls.stop++; } }; } });
    registerService(home, 'lt-prices', { on: true });
    const lease = machine(db, me.id, { ...fast, preferred: true, machine: me });
    const { host } = await startHost(home, lease, [def]);
    await until(() => host.stateOf('lt-prices') === 'running', 'the service to start');

    const r = await request(host.port, `/health?app=${APP}`);
    expect(healthOf(r).lease).toMatchObject({ mode: 'firestore', preferred: true, apps: { [APP]: { holds: true, holder: { id: me.id }, role: 'holder' } } });
    expect(healthOf(r).app).toMatchObject({ name: APP, holdsLease: true, holder: { id: me.id, name: me.name }, role: 'holder' });
    expect(Date.parse(healthOf(r).app.expiresAt)).toBeGreaterThan(Date.now());

    db.down = true;
    await until(() => host.stateOf('lt-prices') === 'waiting', 'the service to stop when its hold runs out', 3000);
    expect(calls.stop).toBe(1);
    const h = await request(host.port, `/health?app=${APP}`);
    expect(healthOf(h).app).toMatchObject({ holdsLease: false, role: 'unreachable' });

    db.down = false;
    await until(() => host.stateOf('lt-prices') === 'running', 'the service to start again', 3000);
    expect(calls.start).toBe(2);
  });

  it('hands the lease to the preferred machine only once its leased services have stopped', async () => {
    const db = new FakeFirestore();
    const home = tempDir();
    const me = loadSettings(home).machine;
    let holderAtStop: unknown = 'not stopped';
    const def = defineService({
      name: 'lt-prices', app: APP, kind: 'leased',
      start: () => ({ stop: async () => { await wait(50); holderAtStop = db.data(leasePath(APP))?.holder; } }),
    });
    registerService(home, 'lt-prices', { on: true });
    // a longer hold here: the ask must stay fresh until the test lets the mini PC look again
    const pc = machine(db, me.id, { ...fast, ttlMs: 5000, machine: me });
    const { host } = await startHost(home, pc, [def]);
    await until(() => host.stateOf('lt-prices') === 'running', 'the service to start');

    const mini = machine(db, 'mini', { ttlMs: 5000, marginMs: 100, preferred: true });
    mini.want(APP);
    await mini.check(APP);
    expect(mini.state(APP).role).toBe('asking');
    await until(() => db.data(leasePath(APP))?.holder === null, 'the lease to be handed over', 3000);
    expect(host.stateOf('lt-prices')).toBe('waiting');
    expect(holderAtStop).toBe(me.id);

    await mini.check(APP);
    expect(mini.state(APP).holds).toBe(true);
    await wait(300);
    expect(host.stateOf('lt-prices')).toBe('waiting');
    expect(pc.state(APP)).toMatchObject({ holds: false, holder: { id: 'mini' }, role: 'standby' });
  });

  it('runs a leased every() job once per interval, claimed in the lease, on the holder only', async () => {
    const db = new FakeFirestore();
    const runs = { a: 0, b: 0 };
    const tick = (who: 'a' | 'b') => defineService({ name: 'lt-tick', app: APP, kind: 'leased', start: (ctx) => { ctx.every(1000, () => { runs[who]++; }, { name: 'tick' }); } });
    const homeA = tempDir();
    const homeB = tempDir();
    registerService(homeA, 'lt-tick', { on: true });
    registerService(homeB, 'lt-tick', { on: true });
    const a = machine(db, loadSettings(homeA).machine.id, { ...fast, preferred: true });
    const b = machine(db, loadSettings(homeB).machine.id, { ...fast });
    const { host: hostA } = await startHost(homeA, a, [tick('a')], { leasedEveryMinMs: 1000 });
    await until(() => hostA.stateOf('lt-tick') === 'running', 'a to start');
    const { host: hostB } = await startHost(homeB, b, [tick('b')], { leasedEveryMinMs: 1000 });
    const prefix = `jobs/${APP}/lt-tick.tick/`;
    const done = () => [...db.docs.entries()].filter(([p, d]) => p.startsWith(prefix) && d.data.state === 'done').length;
    await until(() => runs.a >= 2 && done() >= runs.a, 'two runs, written as done', 5000);
    await hostA.stop();
    await hostB.stop();

    const slots = [...db.docs.entries()].filter(([p]) => p.startsWith(prefix));
    expect(runs.b).toBe(0);
    expect(slots.length).toBe(runs.a);
    for (const [p, d] of slots) {
      expect(p.slice(prefix.length)).toMatch(/^\d{4}-\d\d-\d\dT\d{6}\.000Z$/);
      expect(d.data).toMatchObject({ state: 'done', holder: loadSettings(homeA).machine.id, attempts: 1 });
    }
    // under a minute between runs is refused for a leased job on the real host
    const homeC = tempDir();
    registerService(homeC, 'lt-fast', { on: true });
    const tooFast = defineService({ name: 'lt-fast', app: APP, kind: 'leased', start: (ctx) => { ctx.every(1000, () => {}); } });
    const { host: hostC } = await startHost(homeC, soloLease(loadSettings(homeC).machine), [tooFast]);
    await until(() => hostC.stateOf('lt-fast') === 'failed', 'the service to be refused');
  }, 15_000);

  it('does not mark a daily run done when the lease cannot tell; it claims it again at the next check', async () => {
    const home = tempDir();
    const me = loadSettings(home).machine;
    const claims: string[] = [];
    let offline = true;
    const lease: Lease = {
      ...soloLease(me),
      mode: 'test',
      claimRun: (app, job, slot) => {
        claims.push(`${app} ${job} ${slot}`);
        if (offline) { offline = false; return Promise.reject(new Error('fetch failed (offline)')); }
        return Promise.resolve(true);
      },
    };
    const runs: string[] = [];
    const def = defineService({ name: 'lt-daily', app: APP, kind: 'leased', start: (ctx) => { ctx.daily('04:00', () => { runs.push('ran'); }); } });
    registerService(home, 'lt-daily', { on: true });
    const { log } = await startHost(home, lease, [def], { now: () => new Date(2026, 10, 20, 5, 0) });
    await until(() => runs.length > 0, 'the run');
    await wait(200);
    expect(runs).toEqual(['ran']);
    expect(claims).toEqual([`${APP} lt-daily.daily-0400 2026-11-20`, `${APP} lt-daily.daily-0400 2026-11-20`]);
    expect(log.lines.filter((l) => l.includes('could not be claimed'))).toHaveLength(1);
  });

  it('still runs the 04:00 daily job when the holder dies just before it: the run waits for the 15 minute hold to lapse, and is not lost', async () => {
    const db = new FakeFirestore();
    const c = clock(new Date(2026, 10, 20, 3, 58).getTime());
    const dead = machine(db, 'dead', { clock: c });
    dead.want(APP);
    await dead.check(APP); // its last renewal, at 03:58; the PC then goes off
    const holdEnds = c.t + TTL; // 04:13
    expect(db.data(leasePath(APP))).toMatchObject({ holder: 'dead', expiresAt: new Date(holdEnds) });

    const home = tempDir();
    const me = loadSettings(home).machine;
    const pc = machine(db, me.id, { clock: c, machine: me });
    const runs: string[] = [];
    const def = defineService({ name: 'lt-daily', app: APP, kind: 'leased', start: (ctx) => { ctx.daily('04:00', () => { runs.push('ran'); }); } });
    registerService(home, 'lt-daily', { on: true });
    c.t = new Date(2026, 10, 20, 4, 0, 5).getTime();
    await startHost(home, pc, [def], { now: () => new Date(c.t) });
    await pc.check(APP);
    expect(pc.state(APP)).toMatchObject({ holds: false, holder: { id: 'dead' }, role: 'standby' });

    // the job is due (after 04:00) and the host checks every 40 ms here, but the dead holder's hold still stands
    await wait(200);
    expect(runs).toEqual([]);
    c.t = holdEnds + MARGIN - 1000;
    await pc.check(APP);
    expect(pc.state(APP).holds).toBe(false);
    await wait(150);
    expect(runs).toEqual([]);

    // a margin after the hold the machine takes the lease, starts the service, claims the day and runs it once
    c.t = holdEnds + MARGIN;
    await pc.check(APP);
    expect(pc.state(APP)).toMatchObject({ holds: true, role: 'holder' });
    await until(() => runs.length > 0, 'the daily run');
    await wait(150);
    expect(runs).toEqual(['ran']);
    expect(db.data(`jobs/${APP}/lt-daily.daily-0400/2026-11-20`)).toMatchObject({ state: 'done', holder: me.id });
  });
});
