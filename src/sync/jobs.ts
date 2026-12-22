import type { Db, FirestoreApi } from './api';

// The desktop's background services as jobs through Firestore (LEGO Tracker's src/lib/desktopWorker.ts and
// src/hooks/useDesktopWorker.ts, its domain taken out). Editing never waits for them: only the job does.
//
//   desktop   <status>/{uid}            heartbeat {lastSeenAt, appVersion?} every 4 min, while its services are on
//   page      <jobs>/{id}  "pending"    {userId, kind, status, requestedAt, ...payload}
//   desktop   claims it    "running"    in a transaction, so exactly one desktop runs it
//   desktop   finishes it  "done" | "failed"
//   page      not claimed in time: cancels it ("cancelled"), also in a transaction, and goes its own way
//
// A desktop whose services are switched off on this machine (DK.SERVICES-SWITCH) neither beats nor claims, so the
// pages see no desktop and never wait for it. The document's shape is LEGO Tracker's (its payload: `setIds`), so its
// rules stay as they are; an app names its own collections and checks its own payload in its rules.

export const DEFAULT_STATUS_COLLECTION = 'desktopStatus';
export const DEFAULT_JOBS_COLLECTION = 'desktopJobs';

export interface JobTiming {
  /** How often a desktop says it is alive. */
  heartbeatMs: number;
  /** A desktop not seen for this long is offline. */
  onlineWindowMs: number;
  /** How long a page waits for a desktop to claim its job. */
  claimTimeoutMs: number;
  /** How long a page waits for a claimed job to finish. */
  runTimeoutMs: number;
  /** After a failed daily job, wait this long before trying again. */
  dailyRetryMs: number;
}

// The heartbeat is one Firestore write per beat (360 a day at 4 min, 720 at 2 min), against the free 20,000 a day, and
// pages read it on demand rather than through a listener (LEGO Tracker: when the page is shown, then at most every
// 5 min while it stays shown). So onlineWindowMs must stay above heartbeatMs plus that read cadence: 4 + 5 = 9 min is
// under the 10 min window, which means a heartbeat up to 4 min old that a page read up to 5 min ago still counts as
// online. Slow the heartbeat or the read cadence and move the window with it (test/syncJobs.test.ts holds the sum).
export const JOB_TIMING: JobTiming = {
  heartbeatMs: 4 * 60 * 1000,
  onlineWindowMs: 10 * 60 * 1000,
  claimTimeoutMs: 45 * 1000,
  runTimeoutMs: 45 * 60 * 1000,
  dailyRetryMs: 30 * 60 * 1000,
};

/** Pending jobs older than this are never picked up (the page gave up). */
export const stalePendingMs = (t: JobTiming = JOB_TIMING): number => t.claimTimeoutMs + 15 * 1000;

export type JobStatus = 'pending' | 'running' | 'done' | 'failed' | 'cancelled';

export interface JobFields {
  userId: string;
  kind: string;
  status: JobStatus;
  requestedAt: string;
  claimedAt?: string;
  finishedAt?: string;
  error?: string;
}

/** A job: the protocol's fields and the app's payload beside them (LEGO Tracker: `{ setIds }`). */
export type Job<P extends object = Record<string, unknown>> = JobFields & P;

/** What a page does next: only "done" means a desktop did the work; otherwise it goes its own way. */
export type JobOutcome = 'done' | 'failed' | 'unavailable';

const ms = (iso: string | null | undefined): number | null => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : null;
};

/** Whether a heartbeat is recent enough to hand that desktop work (a clock slightly ahead still counts). */
export function isDesktopOnline(lastSeenAt: string | null | undefined, now = Date.now(), t: JobTiming = JOB_TIMING): boolean {
  const seen = ms(lastSeenAt);
  return seen != null && now - seen < t.onlineWindowMs && seen - now < t.onlineWindowMs;
}

/** Whether a desktop should claim this job now. */
export function shouldClaim(job: Pick<JobFields, 'status' | 'requestedAt'> | undefined, now = Date.now(), t: JobTiming = JOB_TIMING): boolean {
  if (!job || job.status !== 'pending') return false;
  const asked = ms(job.requestedAt);
  return asked != null && now - asked < stalePendingMs(t);
}

/** Whether a page that stopped waiting may cancel the job. */
export const canCancel = (job: Pick<JobFields, 'status'> | undefined): boolean => job?.status === 'pending';

/** The outcome a waiting page reports for the job's state, or null to keep waiting. */
export function outcomeFor(status: JobStatus | undefined): JobOutcome | null {
  if (status === 'done') return 'done';
  if (status === 'failed') return 'failed';
  if (status === 'cancelled') return 'unavailable';
  return null;
}

/** A new pending job. The payload never overrides the protocol's fields. */
export function newJob<P extends object>(userId: string, kind: string, payload: P, now = new Date()): Job<P> {
  return { ...payload, userId, kind, status: 'pending', requestedAt: now.toISOString() };
}

/** A random job id (24 hex digits), safe for any rule's id check. */
export function newJobId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

// ---- A daily job, run once whichever desktops are on -------------------------------------------------------------

/** The day's job id (LEGO Tracker: "daily-<uid>-<day>"). */
export const dailyJobId = (uid: string, day: string, prefix = 'daily'): string => `${prefix}-${uid}-${day}`;

/** create: none today. retry: today's failed or was abandoned long enough ago. done: finished, by any desktop. wait: someone is on it. */
export type DailyJobAction = 'create' | 'retry' | 'done' | 'wait';

export function dailyJobAction(
  existing: Pick<JobFields, 'status' | 'requestedAt' | 'claimedAt' | 'finishedAt'> | undefined,
  now = Date.now(),
  t: JobTiming = JOB_TIMING,
): DailyJobAction {
  if (!existing) return 'create';
  switch (existing.status) {
    case 'done':
      return 'done';
    case 'failed':
    case 'cancelled':
      return now - (ms(existing.finishedAt) ?? 0) > t.dailyRetryMs ? 'retry' : 'wait';
    case 'pending':
      return shouldClaim(existing, now, t) ? 'wait' : 'retry';
    case 'running':
      return now - (ms(existing.claimedAt) ?? 0) > t.runTimeoutMs ? 'retry' : 'wait';
    default:
      return 'wait';
  }
}

// ---- Firestore -------------------------------------------------------------------------------------------------

export type JobsApi = Pick<FirestoreApi, 'doc' | 'collection' | 'query' | 'where' | 'onSnapshot' | 'setDoc' | 'updateDoc' | 'deleteDoc' | 'runTransaction'>;

export interface JobsOptions {
  statusCollection?: string;
  jobsCollection?: string;
  /** Written with the heartbeat when given (LEGO Tracker's rule allows appVersion). */
  appVersion?: string;
  timing?: Partial<JobTiming>;
  now?: () => Date;
  warn?: (message: string, err?: unknown) => void;
}

/** Runs one claimed job on the desktop; resolves when it has finished, rejects with what went wrong. */
export type RunJob<P extends object> = (job: Job<P> & { id: string }) => Promise<void>;

export function createJobs<P extends object = Record<string, unknown>>(api: JobsApi, db: Db, o: JobsOptions = {}) {
  const statusColl = o.statusCollection ?? DEFAULT_STATUS_COLLECTION;
  const jobsColl = o.jobsCollection ?? DEFAULT_JOBS_COLLECTION;
  const t: JobTiming = { ...JOB_TIMING, ...o.timing };
  const now = o.now ?? (() => new Date());
  const warn = o.warn ?? (() => {});
  const iso = () => now().toISOString();

  /** The desktop: says it is alive, and runs the jobs it claims, one at a time, while `enabled()` (the services switch). */
  function serve(uid: string, run: RunJob<P>, { enabled = () => true }: { enabled?: () => boolean } = {}): () => void {
    let stopped = false;
    const beat = () => {
      if (stopped || !enabled()) return;
      api
        .setDoc(api.doc(db, statusColl, uid), { lastSeenAt: iso(), ...(o.appVersion ? { appVersion: o.appVersion } : {}) })
        .catch((err) => warn(`The desktop heartbeat failed (is the ${statusColl} rule published?)`, err));
    };
    beat();
    const timer = setInterval(beat, t.heartbeatMs);

    const inFlight = new Set<string>();
    let queue: Promise<void> = Promise.resolve();
    const claim = async (id: string): Promise<(Job<P> & { id: string }) | null> => {
      const ref = api.doc(db, jobsColl, id);
      try {
        return await api.runTransaction(db, async (tx) => {
          const snap = await tx.get(ref);
          const job = snap.data() as Job<P> | undefined;
          if (!job || !shouldClaim(job, now().getTime(), t)) return null;
          tx.update(ref, { status: 'running', claimedAt: iso() });
          return { ...job, id };
        });
      } catch (err) {
        warn(`Could not claim job ${id}`, err);
        return null;
      }
    };
    const finish = (id: string, status: 'done' | 'failed', error?: string) =>
      api
        .updateDoc(api.doc(db, jobsColl, id), { status, finishedAt: iso(), ...(error ? { error: error.slice(0, 300) } : {}) })
        .catch((err) => warn(`Could not finish job ${id}`, err));

    const take = (id: string) => {
      inFlight.add(id);
      queue = queue.then(async () => {
        try {
          if (stopped || !enabled()) return;
          const job = await claim(id);
          if (!job) return;
          try {
            await run(job);
            await finish(id, 'done');
          } catch (err) {
            await finish(id, 'failed', err instanceof Error ? err.message : String(err));
          }
        } finally {
          inFlight.delete(id);
        }
      });
    };

    const pending = api.query(api.collection(db, jobsColl), api.where('userId', '==', uid), api.where('status', '==', 'pending'));
    const unsubscribe = api.onSnapshot(
      pending,
      (snap) => {
        for (const d of snap.docs) {
          if (!inFlight.has(d.id) && shouldClaim(d.data() as JobFields, now().getTime(), t)) take(d.id);
        }
      },
      (err) => warn(`The job subscription failed (is the ${jobsColl} rule published?)`, err),
    );
    return () => {
      stopped = true;
      clearInterval(timer);
      unsubscribe();
    };
  }

  /** A page: the desktop's last heartbeat as it changes (null when none, or the rule is missing). */
  function watchDesktop(uid: string, onSeen: (lastSeenAt: string | null) => void): () => void {
    return api.onSnapshot(
      api.doc(db, statusColl, uid),
      (snap) => onSeen((snap.data()?.lastSeenAt as string | undefined) ?? null),
      () => onSeen(null),
    );
  }

  /**
   * A page hands a job to a desktop: "done" when a desktop did it, "failed" when it tried and failed, "unavailable"
   * when no desktop is on or none claimed it in time (the page then goes its own way). `lastSeenAt` from watchDesktop.
   */
  async function delegate(uid: string, kind: string, payload: P, lastSeenAt: string | null): Promise<JobOutcome> {
    if (!isDesktopOnline(lastSeenAt, now().getTime(), t)) return 'unavailable';
    const ref = api.doc(db, jobsColl, newJobId());
    try {
      await api.setDoc(ref, newJob(uid, kind, payload, now()));
    } catch (err) {
      warn('Could not hand the job to the desktop', err);
      return 'unavailable';
    }
    const outcome = await new Promise<JobOutcome>((resolve) => {
      let settled = false;
      // settle and the snapshot handler may run inside onSnapshot, before the claim timer below is set
      const timers: { claim?: ReturnType<typeof setTimeout>; run?: ReturnType<typeof setTimeout> } = {};
      let unsubscribe: () => void = () => {};
      const settle = (x: JobOutcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(timers.claim);
        clearTimeout(timers.run);
        unsubscribe();
        resolve(x);
      };
      unsubscribe = api.onSnapshot(
        ref,
        (snap) => {
          const job = snap.data() as JobFields | undefined;
          const x = outcomeFor(job?.status);
          if (x) return settle(x);
          if (job?.status === 'running' && !timers.run) {
            clearTimeout(timers.claim);
            timers.run = setTimeout(() => settle('failed'), t.runTimeoutMs);
          }
        },
        () => settle('unavailable'),
      );
      if (settled) return unsubscribe();
      // Not claimed in time: cancel it, so no desktop starts it after the page went its own way. If one claimed it
      // meanwhile, the transaction leaves it alone and the wait goes on.
      const cancelUnclaimed = async () => {
        try {
          const cancelled = await api.runTransaction(db, async (tx) => {
            const snap = await tx.get(ref);
            if (!canCancel(snap.data() as JobFields | undefined)) return false;
            tx.update(ref, { status: 'cancelled', finishedAt: iso() });
            return true;
          });
          if (cancelled) settle('unavailable');
        } catch {
          settle('unavailable');
        }
      };
      timers.claim = setTimeout(() => { void cancelUnclaimed(); }, t.claimTimeoutMs);
    });
    // The job has served its purpose; its results are in the app's own documents.
    await api.deleteDoc(ref).catch(() => {});
    return outcome;
  }

  /** A desktop makes sure today's job exists (once, whichever desktops are on); the claim makes one desktop run it. */
  async function scheduleDaily(uid: string, day: string, kind: string, payload: P, prefix = 'daily'): Promise<DailyJobAction> {
    const ref = api.doc(db, jobsColl, dailyJobId(uid, day, prefix));
    return api.runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const action = dailyJobAction(snap.exists() ? (snap.data() as JobFields) : undefined, now().getTime(), t);
      // A full replacement, so a retry starts clean (no stale claim or error).
      if (action === 'create' || action === 'retry') tx.set(ref, newJob(uid, kind, payload, now()));
      return action;
    });
  }

  return { serve, watchDesktop, delegate, scheduleDaily, timing: t };
}
