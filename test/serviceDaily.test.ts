import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DAILY_MAX_ATTEMPTS, DAILY_RETRY_BACKOFF_MS, MIN_RETRY_MS, defineService, endOfDay, loadSettings, memoryLogger, registerService,
  retryAtOf, retryDelayMs, soloLease, startServiceHost,
  type ClaimOptions, type Lease, type ServiceDefinition, type ServiceHost, type ServiceHostOptions,
} from '../src/service/index.ts';

// DK.SERVICE.DAILY-RETRY: a daily job is marked done only when it succeeds, a failed run is tried again with a backoff
// (or at the time the job names) until the day ends, a run missed while the PC was off is made once, and every() is as
// it was. The host's clock is the test's (`now`), the host looks every 40 ms.

const dirs: string[] = [];
const hosts: ServiceHost[] = [];
const tempDir = (): string => {
  const d = mkdtempSync(path.join(os.tmpdir(), 'dk-daily-'));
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

/** A local moment of 24 December 2026 (plus `days`). */
const at = (h: number, m = 0, days = 0, s = 0): number => new Date(2026, 11, 24 + days, h, m, s).getTime();
const NAME = 'lt-daily';
const JOB = 'prices';

async function startHost(home: string, clock: { at: number }, definitions: ServiceDefinition[], o: Partial<ServiceHostOptions> = {}) {
  const log = memoryLogger();
  const host = await startServiceHost({
    home, port: 0, log, version: '9.9.9', execArgv: [], nodeOptions: '', dailyCheckMs: 40, tray: false,
    definitions, now: () => new Date(clock.at), ...o,
  });
  hosts.push(host);
  return { host, log };
}

/** A daily job at `time` that does what `behave(n)` says on its n-th run (1 first): returns, or throws. `runs` has the clock of each. */
function daily(clock: { at: number }, behave: (n: number, signal: AbortSignal) => unknown, o: { time?: string; kind?: 'local' | 'leased' } = {}) {
  const runs: number[] = [];
  const def = defineService({
    name: NAME, app: 'lego-tracker', kind: o.kind ?? 'local',
    start(ctx) {
      ctx.daily(o.time ?? '04:00', (signal) => {
        runs.push(clock.at);
        return behave(runs.length, signal);
      }, { name: JOB });
    },
  });
  return { def, runs };
}

const dataFile = (home: string, file: string) => path.join(home, 'data', NAME, file);
const readJson = (file: string): Record<string, unknown> => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown> : {});
const marks = (home: string) => readJson(dataFile(home, '.daily.json'));
const failures = (home: string) => readJson(dataFile(home, '.daily-retry.json'));

/** Moves the clock to `to` and lets the host look a few times. */
async function moveTo(clock: { at: number }, to: number, settle = 130): Promise<void> {
  clock.at = to;
  await wait(settle);
}

/** A job that fails with a Firestore quota error, as lt-prices did on 24 December 2026. */
const quota = () => Object.assign(new Error('RESOURCE_EXHAUSTED: Quota exceeded (429)'), { code: 429 });

describe('a daily job that succeeds', () => {
  it('is marked done when the run has succeeded, not before it runs, and does not run again that day', async () => {
    const home = tempDir();
    const clock = { at: at(4, 0) };
    let open!: () => void;
    const gate = new Promise<void>((r) => { open = r; });
    let duringRun: Record<string, unknown> | undefined;
    const { def, runs } = daily(clock, async () => {
      duringRun = marks(home);
      await gate;
    });
    registerService(home, NAME, { on: true });
    const { log } = await startHost(home, clock, [def]);
    await until(() => runs.length === 1, 'the run');
    // the run is under way: the day is not marked yet
    expect(duringRun).toEqual({});
    expect(marks(home)).toEqual({});
    open();
    await until(() => marks(home)[JOB] === '2026-12-24', 'the mark after the run');
    await moveTo(clock, at(9, 0));
    await moveTo(clock, at(22, 0));
    expect(runs).toEqual([at(4, 0)]);
    expect(existsSync(dataFile(home, '.daily-retry.json'))).toBe(false);
    expect(log.lines.some((l) => l.includes('prices for 2026-12-24 done'))).toBe(true);
    // the next day it is due again
    await moveTo(clock, at(4, 0, 1));
    await until(() => runs.length === 2, 'the next day\'s run');
    expect(marks(home)[JOB]).toBe('2026-12-25');
  });

  it('takes a returned value without retryAt as a success', async () => {
    const home = tempDir();
    const clock = { at: at(5, 0) };
    const { def, runs } = daily(clock, () => ({ updated: 3, retryAt: undefined }));
    registerService(home, NAME, { on: true });
    await startHost(home, clock, [def]);
    await until(() => marks(home)[JOB] === '2026-12-24', 'the mark');
    await moveTo(clock, at(6, 0));
    expect(runs).toHaveLength(1);
  });
});

describe('a daily job that fails', () => {
  it('is not marked done, and is tried again after 15 minutes, 30 minutes, an hour, then every hour, until it succeeds', async () => {
    const home = tempDir();
    const clock = { at: at(4, 0) };
    const { def, runs } = daily(clock, (n) => { if (n < 5) throw quota(); });
    registerService(home, NAME, { on: true });
    const { log } = await startHost(home, clock, [def]);
    await until(() => runs.length === 1, 'the first run');
    expect(marks(home)).toEqual({});
    expect(failures(home)).toEqual({ [JOB]: { day: '2026-12-24', failures: 1, retryAt: at(4, 15) } });

    await moveTo(clock, at(4, 14));
    expect(runs).toHaveLength(1);
    await moveTo(clock, at(4, 15));
    await until(() => runs.length === 2, 'the run after 15 minutes');
    expect(failures(home)[JOB]).toMatchObject({ failures: 2, retryAt: at(4, 45) });
    await moveTo(clock, at(4, 44));
    expect(runs).toHaveLength(2);
    await moveTo(clock, at(4, 45));
    await until(() => runs.length === 3, 'the run after 30 minutes');
    expect(failures(home)[JOB]).toMatchObject({ failures: 3, retryAt: at(5, 45) });
    await moveTo(clock, at(5, 44));
    expect(runs).toHaveLength(3);
    await moveTo(clock, at(5, 45));
    await until(() => runs.length === 4, 'the run after an hour');
    // hourly from then on
    expect(failures(home)[JOB]).toMatchObject({ failures: 4, retryAt: at(6, 45) });
    await moveTo(clock, at(6, 44));
    expect(runs).toHaveLength(4);
    expect(marks(home)).toEqual({});
    await moveTo(clock, at(6, 45));
    await until(() => marks(home)[JOB] === '2026-12-24', 'the mark after the run that succeeded');

    expect(runs).toEqual([at(4, 0), at(4, 15), at(4, 45), at(5, 45), at(6, 45)]);
    expect(failures(home)).toEqual({});
    await moveTo(clock, at(23, 0));
    expect(runs).toHaveLength(5);
    expect(log.lines.filter((l) => l.includes('did not succeed')).length).toBe(4);
    expect(log.lines.some((l) => l.includes('tried again from'))).toBe(true);
  });

  it('keeps the backoff delays as the plan says', () => {
    expect(DAILY_RETRY_BACKOFF_MS).toEqual([15 * 60_000, 30 * 60_000, 3_600_000]);
    expect([1, 2, 3, 4, 5, 20].map(retryDelayMs)).toEqual([900_000, 1_800_000, 3_600_000, 3_600_000, 3_600_000, 3_600_000]);
    expect(retryDelayMs(0)).toBe(900_000);
    expect(endOfDay(new Date(2026, 11, 24, 23, 59))).toBe(at(0, 0, 1));
    expect(endOfDay(new Date(2026, 11, 31, 12))).toBe(new Date(2027, 0, 1).getTime());
  });

  it('stops trying when the day ends, and the next day starts afresh', async () => {
    const home = tempDir();
    const clock = { at: at(23, 30) };
    const { def, runs } = daily(clock, (n) => { if (n !== 4) throw quota(); });
    registerService(home, NAME, { on: true });
    const { log } = await startHost(home, clock, [def]);
    await until(() => runs.length === 1, 'the run at 23:30');
    await moveTo(clock, at(23, 45));
    await until(() => runs.length === 2, 'the run at 23:45');
    // the 30 minute backoff would end at 00:15, in the next day
    expect(failures(home)[JOB]).toMatchObject({ day: '2026-12-24', failures: 2, retryAt: at(0, 15, 1) });
    expect(log.lines.some((l) => l.includes('the day ends before'))).toBe(true);
    await moveTo(clock, at(0, 20, 1));
    await moveTo(clock, at(3, 59, 1));
    expect(runs).toHaveLength(2);
    expect(marks(home)).toEqual({});

    // 04:00: the new day's run, with its failures counted afresh (15 minutes, not the hour the old day had come to)
    await moveTo(clock, at(4, 0, 1));
    await until(() => runs.length === 3, 'the next day\'s run');
    expect(failures(home)[JOB]).toEqual({ day: '2026-12-25', failures: 1, retryAt: at(4, 15, 1) });
    await moveTo(clock, at(4, 14, 1));
    expect(runs).toHaveLength(3);
    await moveTo(clock, at(4, 15, 1));
    await until(() => marks(home)[JOB] === '2026-12-25', 'the mark of the next day');
    expect(runs).toEqual([at(23, 30), at(23, 45), at(4, 0, 1), at(4, 15, 1)]);
  });

  it('tries again at the time the job names, in a result or an error, in place of the backoff', async () => {
    const home = tempDir();
    const clock = { at: at(4, 0) };
    const { def, runs } = daily(clock, (n) => {
      // "after 08:00 UTC", as an ISO string (here the local 08:30, so the case is the same in any time zone)
      if (n === 1) return { retryAt: new Date(at(8, 30)).toISOString() };
      // an error carrying a Date
      if (n === 2) throw Object.assign(quota(), { retryAt: new Date(at(12, 0)) });
      // a plain failure: the backoff of the third failure (an hour)
      if (n === 3) throw quota();
      // a time already gone: at least a minute from now
      if (n === 4) return { retryAt: clock.at - 5000 };
      return { updated: 1 };
    });
    registerService(home, NAME, { on: true });
    await startHost(home, clock, [def]);
    await until(() => runs.length === 1, 'the first run');
    expect(failures(home)[JOB]).toMatchObject({ failures: 1, retryAt: at(8, 30) });

    // neither the 15 minute backoff nor anything before the time named runs it
    await moveTo(clock, at(4, 15));
    await moveTo(clock, at(8, 29));
    expect(runs).toHaveLength(1);
    expect(marks(home)).toEqual({});
    await moveTo(clock, at(8, 30));
    await until(() => runs.length === 2, 'the run at the time the job named');
    expect(failures(home)[JOB]).toMatchObject({ failures: 2, retryAt: at(12, 0) });
    await moveTo(clock, at(11, 59));
    expect(runs).toHaveLength(2);
    await moveTo(clock, at(12, 0));
    await until(() => runs.length === 3, 'the run at the time the error named');
    expect(failures(home)[JOB]).toMatchObject({ failures: 3, retryAt: at(13, 0) });
    await moveTo(clock, at(12, 59));
    expect(runs).toHaveLength(3);
    await moveTo(clock, at(13, 0));
    await until(() => runs.length === 4, 'the run after an hour');
    expect(failures(home)[JOB]).toMatchObject({ failures: 4, retryAt: at(13, 0) + MIN_RETRY_MS });
    await moveTo(clock, at(13, 0, 0, 59));
    expect(runs).toHaveLength(4);
    await moveTo(clock, at(13, 1));
    await until(() => marks(home)[JOB] === '2026-12-24', 'the mark');
    expect(runs).toHaveLength(5);
  });

  it('uses the backoff when the time the job names cannot be read', async () => {
    const home = tempDir();
    const clock = { at: at(4, 0) };
    const { def, runs } = daily(clock, (n) => (n === 1 ? { retryAt: 'after lunch' } : undefined));
    registerService(home, NAME, { on: true });
    const { log } = await startHost(home, clock, [def]);
    await until(() => runs.length === 1, 'the first run');
    expect(failures(home)[JOB]).toMatchObject({ failures: 1, retryAt: at(4, 15) });
    expect(log.lines.some((l) => l.includes('retry time that could not be read'))).toBe(true);
    await moveTo(clock, at(4, 15));
    await until(() => marks(home)[JOB] === '2026-12-24', 'the mark');
  });

  it('reads the retry time of a result or an error', () => {
    const ms = at(8, 0);
    expect(retryAtOf({ retryAt: ms })).toBe(ms);
    expect(retryAtOf({ retryAt: new Date(ms) })).toBe(ms);
    expect(retryAtOf({ retryAt: new Date(ms).toISOString() })).toBe(ms);
    expect(retryAtOf(Object.assign(new Error('x'), { retryAt: ms }))).toBe(ms);
    expect(retryAtOf({ retryAt: 'soon' })).toBeNaN();
    expect(retryAtOf({ retryAt: {} })).toBeNaN();
    expect(retryAtOf({ retryAt: Number.POSITIVE_INFINITY })).toBeNaN();
    for (const none of [undefined, null, 5, 'retryAt', {}, [], { retryAt: undefined }, { retryAt: null }]) expect(retryAtOf(none)).toBeUndefined();
  });
});

describe('a daily job missed while the PC was off', () => {
  it('runs once when it can, not once for each missed day', async () => {
    const home = tempDir();
    // the job last ran on the 20th; the PC was off on the 21st, 22nd and 23rd, and is on at 10:00 on the 24th
    mkdirSync(path.join(home, 'data', NAME), { recursive: true });
    writeFileSync(dataFile(home, '.daily.json'), JSON.stringify({ [JOB]: '2026-12-20', other: '2026-12-23' }));
    const clock = { at: at(10, 0) };
    const { def, runs } = daily(clock, () => undefined);
    registerService(home, NAME, { on: true });
    await startHost(home, clock, [def]);
    await until(() => runs.length === 1, 'the catch-up run');
    await until(() => marks(home)[JOB] === '2026-12-24', 'the mark');
    await moveTo(clock, at(10, 30));
    expect(runs).toHaveLength(1);
    // the other job's mark is left as it was
    expect(marks(home)).toEqual({ [JOB]: '2026-12-24', other: '2026-12-23' });
    // the next day's run is made on that day, not before
    await moveTo(clock, at(3, 0, 1));
    expect(runs).toHaveLength(1);
    await moveTo(clock, at(4, 0, 1));
    await until(() => runs.length === 2, 'the next day\'s run');
  });

  it('makes a retry that came due while the PC was off once, not once for each backoff step missed', async () => {
    const home = tempDir();
    const clock = { at: at(4, 0) };
    const { def, runs } = daily(clock, (n) => { if (n < 3) throw quota(); });
    registerService(home, NAME, { on: true });
    await startHost(home, clock, [def]);
    await until(() => runs.length === 1, 'the first run');
    // asleep from 04:01 to 22:00: the 15 minute, 30 minute and hourly tries all came due
    await moveTo(clock, at(22, 0), 300);
    expect(runs).toEqual([at(4, 0), at(22, 0)]);
    // the second failure's backoff (30 minutes) counts from the wake-up
    expect(failures(home)[JOB]).toMatchObject({ failures: 2, retryAt: at(22, 30) });
    await moveTo(clock, at(22, 29));
    expect(runs).toHaveLength(2);
    await moveTo(clock, at(22, 30));
    await until(() => marks(home)[JOB] === '2026-12-24', 'the mark');
    expect(runs).toHaveLength(3);
  });

  it('runs a retry that came due while the service was stopped once the service starts again that day', async () => {
    const home = tempDir();
    const clock = { at: at(4, 0) };
    const { def, runs } = daily(clock, (n) => { if (n === 1) throw quota(); });
    registerService(home, NAME, { on: true });
    // the tray is covered in serviceTray.test.ts (the pause skips the retry as it skips the run); here the service is
    // stopped across the retry time and started again later the same day
    const first = await startHost(home, clock, [def]);
    await until(() => runs.length === 1, 'the first run');
    await first.host.stop();
    await moveTo(clock, at(13, 0), 20);
    await startHost(home, clock, [def]);
    await until(() => marks(home)[JOB] === '2026-12-24', 'the run when the service was started');
    expect(runs).toEqual([at(4, 0), at(13, 0)]);
  });
});

describe('a restart', () => {
  it('keeps the backoff of a failed run', async () => {
    const home = tempDir();
    const clock = { at: at(4, 0) };
    const first = daily(clock, () => { throw quota(); });
    registerService(home, NAME, { on: true });
    const a = await startHost(home, clock, [first.def]);
    await until(() => first.runs.length === 1, 'the first run');
    await a.host.stop();

    clock.at = at(4, 5);
    const second = daily(clock, () => undefined);
    await startHost(home, clock, [second.def]);
    await wait(150);
    expect(second.runs).toHaveLength(0);
    await moveTo(clock, at(4, 15));
    await until(() => second.runs.length === 1, 'the run after the backoff');
    expect(marks(home)[JOB]).toBe('2026-12-24');
  });

  it('runs a job the stop cut off at once in the next process, and counts no failure for it', async () => {
    const home = tempDir();
    const clock = { at: at(4, 0) };
    let started = false;
    const first = daily(clock, (_n, signal) => new Promise((_resolve, reject) => {
      started = true;
      signal.addEventListener('abort', () => { reject(new Error('stopped')); });
    }));
    registerService(home, NAME, { on: true });
    const a = await startHost(home, clock, [first.def]);
    await until(() => started, 'the run to start');
    await a.host.stop();
    await until(() => Object.keys(failures(home)).length > 0, 'the cut off run to be recorded');
    expect(marks(home)).toEqual({});
    expect(failures(home)[JOB]).toEqual({ day: '2026-12-24', failures: 0, retryAt: at(4, 0) });

    const second = daily(clock, () => undefined);
    await startHost(home, clock, [second.def]);
    await until(() => second.runs.length === 1, 'the successor\'s run');
    await until(() => marks(home)[JOB] === '2026-12-24', 'the mark');
    expect(second.runs).toEqual([at(4, 0)]);
  });
});

describe('a leased daily job', () => {
  /** A solo lease that records each claim (with its options) and each end, and answers the claims as the test says. */
  function recordingLease(home: string, answer: (n: number, options?: ClaimOptions) => boolean) {
    const calls: Array<{ slot: string; options?: ClaimOptions }> = [];
    const ends: boolean[] = [];
    const lease: Lease = {
      ...soloLease(loadSettings(home).machine),
      mode: 'test',
      claimRun: (_app, _job, slot, options) => {
        calls.push({ slot, ...(options ? { options } : {}) });
        return Promise.resolve(answer(calls.length, options));
      },
      finishRun: (_app, _job, _slot, ok) => { ends.push(ok); return Promise.resolve(); },
    };
    return { lease, calls, ends };
  }

  it('claims each try through the lease, says it is its own earlier failure from the second try on, and ends each run', async () => {
    const home = tempDir();
    registerService(home, NAME, { on: true });
    const clock = { at: at(4, 0) };
    const { lease, calls, ends } = recordingLease(home, () => true);
    const { def, runs } = daily(clock, (n) => { if (n === 1) throw quota(); }, { kind: 'leased' });
    await startHost(home, clock, [def], { lease });
    await until(() => runs.length === 1, 'the first run');
    await until(() => ends.length === 1, 'its end');
    expect(ends).toEqual([false]);
    expect(marks(home)).toEqual({});

    await moveTo(clock, at(4, 14));
    expect(calls).toHaveLength(1);
    await moveTo(clock, at(4, 15));
    await until(() => marks(home)[JOB] === '2026-12-24', 'the mark');
    await until(() => ends.length === 2, 'the second end');
    expect(ends).toEqual([false, true]);
    // the first claim names the day's attempts; the retry also says the earlier run was this machine's failure
    expect(calls).toEqual([
      { slot: '2026-12-24', options: { maxAttempts: DAILY_MAX_ATTEMPTS } },
      { slot: '2026-12-24', options: { maxAttempts: DAILY_MAX_ATTEMPTS, again: true } },
    ]);
  });

  it('stops for the day when the lease will not hand the retry out (another machine ran it, or the attempts are used up)', async () => {
    const home = tempDir();
    registerService(home, NAME, { on: true });
    const clock = { at: at(4, 0) };
    const { lease, calls } = recordingLease(home, (n) => n === 1);
    const { def, runs } = daily(clock, () => { throw quota(); }, { kind: 'leased' });
    const { log } = await startHost(home, clock, [def], { lease });
    await until(() => runs.length === 1, 'the first run');
    await moveTo(clock, at(4, 15));
    await until(() => calls.length === 2, 'the retry\'s claim');
    await until(() => marks(home)[JOB] === '2026-12-24', 'the day to be marked as not tried again');
    expect(runs).toHaveLength(1);
    expect(log.lines.some((l) => l.includes('is not tried again'))).toBe(true);
    await moveTo(clock, at(9, 0));
    expect(calls).toHaveLength(2);
    expect(failures(home)).toEqual({});
  });

  it('claims the run again at the next check when the lease cannot tell, with no backoff', async () => {
    const home = tempDir();
    registerService(home, NAME, { on: true });
    const clock = { at: at(4, 0) };
    let offline = true;
    const { lease, calls } = recordingLease(home, () => true);
    const down: Lease = {
      ...lease,
      claimRun: (app, job, slot, options) => {
        if (offline) { offline = false; calls.push({ slot }); return Promise.reject(new Error('fetch failed (offline)')); }
        return lease.claimRun(app, job, slot, options);
      },
    };
    const { def, runs } = daily(clock, () => undefined, { kind: 'leased' });
    await startHost(home, clock, [def], { lease: down });
    await until(() => marks(home)[JOB] === '2026-12-24', 'the mark');
    expect(calls).toHaveLength(2);
    expect(runs).toHaveLength(1);
  });
});

describe('every() jobs', () => {
  it('keep their behaviour: a failing run is not retried specially, the next interval runs it, and nothing is marked', async () => {
    const home = tempDir();
    const clock = { at: at(4, 0) };
    let n = 0;
    const def = defineService({
      name: NAME, app: 'lego-tracker', kind: 'local',
      start: (ctx) => { ctx.every(1000, () => { n++; if (n === 1) throw quota(); }); },
    });
    registerService(home, NAME, { on: true });
    const { log } = await startHost(home, clock, [def]);
    await until(() => n >= 3, 'three runs, the first of which failed', 6000);
    expect(log.lines.some((l) => l.includes('a timed job failed'))).toBe(true);
    expect(existsSync(dataFile(home, '.daily.json'))).toBe(false);
    expect(existsSync(dataFile(home, '.daily-retry.json'))).toBe(false);
  }, 10_000);
});
