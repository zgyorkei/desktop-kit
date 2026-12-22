import { describe, expect, it } from 'vitest';
import {
  canCancel,
  createJobs,
  dailyJobAction,
  dailyJobId,
  isDesktopOnline,
  JOB_TIMING,
  newJob,
  newJobId,
  outcomeFor,
  shouldClaim,
  stalePendingMs,
} from '../src/sync/jobs.ts';
import { fakeFirestore, settle } from './support/fakeFirestore.ts';

// The jobs protocol (LEGO Tracker's desktopWorker.test.ts, its generic cases), then the Firestore side against the
// in-memory fake: one claim among several desktops, the services switch, a page's delegate and its cancel, the daily
// job made once.
const NOW = Date.parse('2026-11-16T10:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (cond: () => boolean, ms = 2000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out');
    await wait(5);
  }
};

describe('the jobs protocol', () => {
  it('treats a desktop as online within the window, a clock slightly ahead included', () => {
    expect(isDesktopOnline(iso(NOW - 60_000), NOW)).toBe(true);
    expect(isDesktopOnline(iso(NOW + 60_000), NOW)).toBe(true);
    expect(isDesktopOnline(iso(NOW - JOB_TIMING.onlineWindowMs), NOW)).toBe(false);
    expect(isDesktopOnline(null, NOW)).toBe(false);
    expect(isDesktopOnline('not a date', NOW)).toBe(false);
  });

  it('beats every 4 minutes and counts a desktop online for 10, above a beat plus a page read every 5', () => {
    const PAGE_READ_MS = 5 * 60 * 1000; // LEGO Tracker's page reads the heartbeat at most this often while shown
    expect(JOB_TIMING.heartbeatMs).toBe(4 * 60 * 1000);
    expect(JOB_TIMING.onlineWindowMs).toBe(10 * 60 * 1000);
    expect(JOB_TIMING.onlineWindowMs).toBeGreaterThan(JOB_TIMING.heartbeatMs + PAGE_READ_MS);
    // The newest beat the page can read is at most a beat old; it is read up to a read interval later: still online.
    expect(isDesktopOnline(iso(NOW - JOB_TIMING.heartbeatMs - PAGE_READ_MS), NOW)).toBe(true);
    // Just inside the window is online, at the window is not.
    expect(isDesktopOnline(iso(NOW - JOB_TIMING.onlineWindowMs + 1), NOW)).toBe(true);
    expect(isDesktopOnline(iso(NOW - JOB_TIMING.onlineWindowMs), NOW)).toBe(false);
  });

  it('claims only a fresh pending job', () => {
    expect(shouldClaim({ status: 'pending', requestedAt: iso(NOW - 1000) }, NOW)).toBe(true);
    expect(shouldClaim({ status: 'pending', requestedAt: iso(NOW - stalePendingMs()) }, NOW)).toBe(false);
    expect(shouldClaim({ status: 'running', requestedAt: iso(NOW) }, NOW)).toBe(false);
    expect(shouldClaim(undefined, NOW)).toBe(false);
    expect(stalePendingMs()).toBeGreaterThan(JOB_TIMING.claimTimeoutMs);
  });

  it('cancels only a pending job, and maps each state to an outcome', () => {
    expect(canCancel({ status: 'pending' })).toBe(true);
    expect(canCancel({ status: 'running' })).toBe(false);
    expect([outcomeFor('done'), outcomeFor('failed'), outcomeFor('cancelled'), outcomeFor('running'), outcomeFor(undefined)]).toEqual(['done', 'failed', 'unavailable', null, null]);
  });

  it('keeps the protocol fields over the payload, and makes rule-safe ids', () => {
    const job = newJob('u1', 'prices', { setIds: ['a'], status: 'done', userId: 'x' } as never, new Date(NOW));
    expect(job).toEqual({ setIds: ['a'], userId: 'u1', kind: 'prices', status: 'pending', requestedAt: iso(NOW) });
    expect(newJobId()).toMatch(/^[0-9a-f]{24}$/);
    expect(dailyJobId('u1', '2026-11-16')).toBe('daily-u1-2026-11-16');
  });

  it('decides the daily job: create, wait, retry, done', () => {
    const t = JOB_TIMING;
    expect(dailyJobAction(undefined, NOW)).toBe('create');
    expect(dailyJobAction({ status: 'done', requestedAt: iso(NOW) }, NOW)).toBe('done');
    expect(dailyJobAction({ status: 'failed', requestedAt: iso(NOW), finishedAt: iso(NOW - 1000) }, NOW)).toBe('wait');
    expect(dailyJobAction({ status: 'failed', requestedAt: iso(NOW), finishedAt: iso(NOW - t.dailyRetryMs - 1) }, NOW)).toBe('retry');
    expect(dailyJobAction({ status: 'pending', requestedAt: iso(NOW - 1000) }, NOW)).toBe('wait');
    expect(dailyJobAction({ status: 'pending', requestedAt: iso(NOW - stalePendingMs() - 1) }, NOW)).toBe('retry');
    expect(dailyJobAction({ status: 'running', requestedAt: iso(NOW), claimedAt: iso(NOW - t.runTimeoutMs - 1) }, NOW)).toBe('retry');
  });
});

describe('jobs through Firestore', () => {
  const timing = { heartbeatMs: 60_000, claimTimeoutMs: 150, runTimeoutMs: 1000 };

  it('beats while the services are on, and exactly one of two desktops runs a job', async () => {
    const f = fakeFirestore();
    const ran: string[] = [];
    const desktop = (name: string) =>
      createJobs<{ setIds: string[] }>(f.api, f.db, { jobsCollection: 'refreshRequests', appVersion: '0.3.0', timing }).serve('u1', async (job) => {
        ran.push(`${name}:${job.kind}:${job.setIds.join(',')}`);
      });
    const stopA = desktop('A');
    const stopB = desktop('B');
    await settle();
    expect(f.docs.get('desktopStatus/u1')).toMatchObject({ appVersion: '0.3.0' });
    await f.api.setDoc(f.api.doc(f.db, 'refreshRequests/j1'), newJob('u1', 'prices', { setIds: ['10316'] }));
    await until(() => f.docs.get('refreshRequests/j1')?.status === 'done');
    expect(ran).toHaveLength(1);
    expect(ran[0]).toMatch(/^[AB]:prices:10316$/);
    expect(f.docs.get('refreshRequests/j1')).toMatchObject({ status: 'done', claimedAt: expect.any(String), finishedAt: expect.any(String) });
    stopA();
    stopB();
  });

  it('a desktop with its services off neither beats nor claims', async () => {
    const f = fakeFirestore();
    let on = false;
    const stop = createJobs(f.api, f.db, { timing }).serve('u1', async () => {}, { enabled: () => on });
    await f.api.setDoc(f.api.doc(f.db, 'desktopJobs/j1'), newJob('u1', 'lookup', {}));
    await wait(30);
    expect(f.docs.has('desktopStatus/u1')).toBe(false);
    expect(f.docs.get('desktopJobs/j1')?.status).toBe('pending');
    stop();
    on = true;
  });

  it('a failed run ends as failed, with its reason', async () => {
    const f = fakeFirestore();
    const stop = createJobs(f.api, f.db, { timing }).serve('u1', async () => {
      throw new Error('The desktop browser did not start');
    });
    await f.api.setDoc(f.api.doc(f.db, 'desktopJobs/j1'), newJob('u1', 'lookup', {}));
    await until(() => f.docs.get('desktopJobs/j1')?.status === 'failed');
    expect(f.docs.get('desktopJobs/j1')?.error).toBe('The desktop browser did not start');
    stop();
  });

  it('a page hands a job to an online desktop and hears "done"; the job document is removed after', async () => {
    const f = fakeFirestore();
    const jobs = createJobs<{ url: string }>(f.api, f.db, { timing });
    const stop = jobs.serve('u1', async () => {});
    await settle();
    let seen: string | null = null;
    jobs.watchDesktop('u1', (s) => (seen = s));
    await until(() => seen !== null);
    expect(await jobs.delegate('u1', 'lookup', { url: 'https://shop.example/x' }, seen)).toBe('done');
    expect([...f.docs.keys()].filter((k) => k.startsWith('desktopJobs/'))).toEqual([]);
    stop();
  });

  it('a page never waits for a desktop that is off, and cancels a job none claimed in time', async () => {
    const f = fakeFirestore();
    const jobs = createJobs(f.api, f.db, { timing });
    expect(await jobs.delegate('u1', 'lookup', {}, null)).toBe('unavailable');
    expect(f.docs.size).toBe(0);
    // a heartbeat says online, but nothing serves: the claim times out and the job is cancelled, then removed
    expect(await jobs.delegate('u1', 'lookup', {}, new Date().toISOString())).toBe('unavailable');
    expect([...f.docs.keys()].filter((k) => k.startsWith('desktopJobs/'))).toEqual([]);
  });

  it('makes the daily job once, whichever desktops ask', async () => {
    const f = fakeFirestore();
    const jobs = createJobs<{ setIds: string[] }>(f.api, f.db, { jobsCollection: 'refreshRequests' });
    const actions = await Promise.all([jobs.scheduleDaily('u1', '2026-11-16', 'prices', { setIds: ['a'] }), jobs.scheduleDaily('u1', '2026-11-16', 'prices', { setIds: ['a'] })]);
    expect(actions.sort()).toEqual(['create', 'wait']);
    expect(f.docs.get('refreshRequests/daily-u1-2026-11-16')).toMatchObject({ status: 'pending', kind: 'prices', setIds: ['a'] });
  });
});
