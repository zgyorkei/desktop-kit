import { FirestoreApi, Db } from '../index.cjs';
import 'firebase/firestore';

declare const DEFAULT_STATUS_COLLECTION = "desktopStatus";
declare const DEFAULT_JOBS_COLLECTION = "desktopJobs";
interface JobTiming {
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
declare const JOB_TIMING: JobTiming;
/** Pending jobs older than this are never picked up (the page gave up). */
declare const stalePendingMs: (t?: JobTiming) => number;
type JobStatus = 'pending' | 'running' | 'done' | 'failed' | 'cancelled';
interface JobFields {
    userId: string;
    kind: string;
    status: JobStatus;
    requestedAt: string;
    claimedAt?: string;
    finishedAt?: string;
    error?: string;
}
/** A job: the protocol's fields and the app's payload beside them (LEGO Tracker: `{ setIds }`). */
type Job<P extends object = Record<string, unknown>> = JobFields & P;
/** What a page does next: only "done" means a desktop did the work; otherwise it goes its own way. */
type JobOutcome = 'done' | 'failed' | 'unavailable';
/** Whether a heartbeat is recent enough to hand that desktop work (a clock slightly ahead still counts). */
declare function isDesktopOnline(lastSeenAt: string | null | undefined, now?: number, t?: JobTiming): boolean;
/** Whether a desktop should claim this job now. */
declare function shouldClaim(job: Pick<JobFields, 'status' | 'requestedAt'> | undefined, now?: number, t?: JobTiming): boolean;
/** Whether a page that stopped waiting may cancel the job. */
declare const canCancel: (job: Pick<JobFields, "status"> | undefined) => boolean;
/** The outcome a waiting page reports for the job's state, or null to keep waiting. */
declare function outcomeFor(status: JobStatus | undefined): JobOutcome | null;
/** A new pending job. The payload never overrides the protocol's fields. */
declare function newJob<P extends object>(userId: string, kind: string, payload: P, now?: Date): Job<P>;
/** A random job id (24 hex digits), safe for any rule's id check. */
declare function newJobId(): string;
/** The day's job id (LEGO Tracker: "daily-<uid>-<day>"). */
declare const dailyJobId: (uid: string, day: string, prefix?: string) => string;
/** create: none today. retry: today's failed or was abandoned long enough ago. done: finished, by any desktop. wait: someone is on it. */
type DailyJobAction = 'create' | 'retry' | 'done' | 'wait';
declare function dailyJobAction(existing: Pick<JobFields, 'status' | 'requestedAt' | 'claimedAt' | 'finishedAt'> | undefined, now?: number, t?: JobTiming): DailyJobAction;
type JobsApi = Pick<FirestoreApi, 'doc' | 'collection' | 'query' | 'where' | 'onSnapshot' | 'setDoc' | 'updateDoc' | 'deleteDoc' | 'runTransaction'>;
interface JobsOptions {
    statusCollection?: string;
    jobsCollection?: string;
    /** Written with the heartbeat when given (LEGO Tracker's rule allows appVersion). */
    appVersion?: string;
    timing?: Partial<JobTiming>;
    now?: () => Date;
    warn?: (message: string, err?: unknown) => void;
}
/** Runs one claimed job on the desktop; resolves when it has finished, rejects with what went wrong. */
type RunJob<P extends object> = (job: Job<P> & {
    id: string;
}) => Promise<void>;
declare function createJobs<P extends object = Record<string, unknown>>(api: JobsApi, db: Db, o?: JobsOptions): {
    serve: (uid: string, run: RunJob<P>, { enabled }?: {
        enabled?: () => boolean;
    }) => () => void;
    watchDesktop: (uid: string, onSeen: (lastSeenAt: string | null) => void) => () => void;
    delegate: (uid: string, kind: string, payload: P, lastSeenAt: string | null) => Promise<JobOutcome>;
    scheduleDaily: (uid: string, day: string, kind: string, payload: P, prefix?: string) => Promise<DailyJobAction>;
    timing: JobTiming;
};

export { DEFAULT_JOBS_COLLECTION, DEFAULT_STATUS_COLLECTION, JOB_TIMING, canCancel, createJobs, dailyJobAction, dailyJobId, isDesktopOnline, newJob, newJobId, outcomeFor, shouldClaim, stalePendingMs };
export type { DailyJobAction, Job, JobFields, JobOutcome, JobStatus, JobTiming, JobsApi, JobsOptions, RunJob };
