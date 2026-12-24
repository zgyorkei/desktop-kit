import { pathToFileURL } from 'node:url';
import { createFirestoreLease } from './lease-firestore';
import type { Logger } from './log';
import { isFirestoreLease, type LeaseSetting } from './profile';

// The lease decides which machine runs an app's leased services (its timed jobs and scrapers): the mini PC and the
// user's own PC both run the service, and one of them at a time holds each app's lease. This part defines the lease,
// two plain ones and the loading; the shared one (a Firestore document per app, renewed while held, the mini PC
// preferred) is in lease-firestore.ts. Fail closed: a machine that does not know it holds the lease runs no leased
// service.

export interface LeaseHolder { id: string; name: string }

/**
 * This machine's part in an app's lease, for the health route. 'holder': it holds the lease. 'standby': another
 * machine holds it, or it is free and about to be taken. 'asking': the preferred machine has asked the holder to hand it
 * over. 'handing-back': stopping its leased services to hand the lease to the preferred machine. 'unreachable': the
 * lease's store cannot be reached (nothing leased starts; a running one stops when the lease would run out).
 * 'unconfigured': no store is set for the app on this machine. 'off': no leased service of the app is on here.
 */
export type LeaseRole = 'holder' | 'standby' | 'asking' | 'handing-back' | 'unreachable' | 'unconfigured' | 'off';

/** An app's lease as this machine last knew it. */
export interface LeaseState {
  /** This machine holds it: its leased services of the app may run. */
  holds: boolean;
  /** Who holds it, when known (this machine or another). */
  holder?: LeaseHolder;
  /** When the holder's hold runs out unless renewed (ms since 1970). */
  expiresAt?: number;
  /** This machine's part in it, when the lease tells. */
  role?: LeaseRole;
}

/** What a claim of a retried run adds (DK.SERVICE.DAILY-RETRY): a daily job that fails is made again through the day. */
export interface ClaimOptions {
  /** The most attempts the run may have had, this one included (default: the lease's own, 2). */
  maxAttempts?: number;
  /**
   * This machine's own earlier attempt at the run ended in failure, though its record may still read `running` (the
   * write of its end failed, as it does when the store's quota is what the run failed on): claim it again. A `running`
   * record of another machine, or one this machine has no failure of, is still never made again.
   */
  again?: boolean;
}

export interface Lease {
  /** 'none', 'solo', 'firestore', or the plug-in's own name. */
  readonly mode: string;
  /** Whether this machine is the preferred holder (the shared lease tells; the others do not). */
  readonly preferred?: boolean;
  /** The app's lease as last known. Never throws, never waits. */
  state(app: string): LeaseState;
  /** This machine has a leased service of the app on: take the lease when it is free and keep it. */
  want(app: string): void;
  /** No leased service of the app is on here any more: let the lease go. */
  release(app: string): Promise<void>;
  /**
   * Claims one run of a timed job (a day's run of a daily job, an interval's run of an every() job), so that across a
   * hand-over it runs once, not on both machines. True: this machine runs it. False: it is or was run elsewhere. Throws
   * when it cannot tell (the store unreachable): the run is not made, and is tried again later. A lease older than the
   * options ignores them (a daily job's retries then stop at the attempts it allows).
   */
  claimRun(app: string, job: string, slot: string, options?: ClaimOptions): Promise<boolean>;
  /** Tells how a claimed run ended. A failed run may be claimed once more (the next holder tries it again). */
  finishRun?(app: string, job: string, slot: string, ok: boolean): Promise<void>;
  /**
   * Calls back whenever an app's state changes (the host then starts or stops the app's leased services). A listener
   * may return a promise: the lease waits for it (within a time limit) before it hands the lease to another machine,
   * so the services here have stopped before the other machine starts its own.
   */
  onChange(listener: (app: string) => void | Promise<unknown>): () => void;
  close(): Promise<void>;
}

/** What a lease module's createLease gets. */
export interface LeaseContext {
  machine: LeaseHolder;
  log: Logger;
  /** A folder of the lease's own in the profile. */
  dataDir: string;
}

/** A lease module (CHROME.LEASE): `export function createLease(context) { ... }`. */
export type CreateLease = (context: LeaseContext) => Lease | Promise<Lease>;

/** No lease: no machine holds one, so no leased service runs here. The default until a lease is set. */
export function noLease(): Lease {
  return {
    mode: 'none',
    state: () => ({ holds: false }),
    want: () => {},
    release: async () => {},
    claimRun: () => Promise.resolve(false),
    onChange: () => () => {},
    close: async () => {},
  };
}

/** This machine always holds every app's lease. For a single machine only: two machines on solo both run the jobs. */
export function soloLease(machine: LeaseHolder): Lease {
  return {
    mode: 'solo',
    state: () => ({ holds: true, holder: { id: machine.id, name: machine.name }, role: 'holder' }),
    want: () => {},
    release: async () => {},
    claimRun: () => Promise.resolve(true),
    onChange: () => () => {},
    close: async () => {},
  };
}

/**
 * A lease that never throws out of state(): anything doubtful there reads as not held. claimRun's "cannot tell" still
 * throws (the caller then neither runs the job nor marks it as run elsewhere); a claim that answers anything but true is
 * not a claim.
 */
export function failClosed(lease: Lease, log: Logger): Lease {
  return {
    get mode() { return lease.mode; },
    get preferred() { try { return lease.preferred === true ? true : undefined; } catch { return undefined; } },
    state: (app) => {
      try {
        const s = lease.state(app);
        return { holds: s?.holds === true, holder: s?.holder, expiresAt: s?.expiresAt, ...(s?.role ? { role: s.role } : {}) };
      } catch (err) {
        log.error(`the lease of ${app} could not be read; treated as not held`, err);
        return { holds: false };
      }
    },
    want: (app) => { try { lease.want(app); } catch (err) { log.error(`the lease of ${app} could not be asked for`, err); } },
    release: async (app) => { try { await lease.release(app); } catch (err) { log.error(`the lease of ${app} could not be let go`, err); } },
    claimRun: async (app, job, slot, options) => (await lease.claimRun(app, job, slot, options)) === true,
    finishRun: async (app, job, slot, ok) => {
      try { await lease.finishRun?.(app, job, slot, ok); } catch (err) { log.error(`the end of the run ${job} ${slot} could not be written`, err); }
    },
    onChange: (listener) => lease.onChange(listener),
    close: async () => { try { await lease.close(); } catch (err) { log.error('the lease did not close cleanly', err); } },
  };
}

/** The lease the settings name. A lease that fails to load or start leaves no lease (nothing leased runs). */
export async function leaseFromSetting(setting: LeaseSetting, context: LeaseContext): Promise<Lease> {
  if (setting === 'none') return noLease();
  if (setting === 'solo') return soloLease(context.machine);
  if (isFirestoreLease(setting)) {
    try {
      return createFirestoreLease({ ...context, setting: setting.firestore });
    } catch (err) {
      context.log.error('the shared lease did not start; no leased service runs', err);
      return noLease();
    }
  }
  try {
    const mod = (await import(pathToFileURL(setting.module).href)) as { createLease?: CreateLease; default?: CreateLease };
    const create = mod.createLease ?? mod.default;
    if (typeof create !== 'function') throw new Error('the module exports no createLease');
    return await create(context);
  } catch (err) {
    context.log.error('the lease module did not load; no leased service runs', err);
    return noLease();
  }
}
