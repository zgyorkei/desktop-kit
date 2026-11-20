import { pathToFileURL } from 'node:url';
import type { Logger } from './log';
import type { LeaseSetting } from './profile';

// The lease decides which machine runs an app's leased services (its timed jobs and scrapers): the mini PC and the
// user's own PC both run the service, and one of them at a time holds each app's lease. This part defines the plug-in
// and two plain leases; the shared one (a Firestore document per app, renewed while held, the mini PC preferred, see
// docs/research/APPS.CHROME.md section 3) is CHROME.LEASE's, loaded through { "lease": { "module": ... } }.
// Fail closed: a machine that does not know it holds the lease runs no leased service.

export interface LeaseHolder { id: string; name: string }

/** An app's lease as this machine last knew it. */
export interface LeaseState {
  /** This machine holds it: its leased services of the app may run. */
  holds: boolean;
  /** Who holds it, when known (this machine or another). */
  holder?: LeaseHolder;
  /** When the holder's hold runs out unless renewed (ms since 1970). */
  expiresAt?: number;
}

export interface Lease {
  /** 'none', 'solo', or the plug-in's own name. */
  readonly mode: string;
  /** The app's lease as last known. Never throws, never waits. */
  state(app: string): LeaseState;
  /** This machine has a leased service of the app on: take the lease when it is free and keep it. */
  want(app: string): void;
  /** No leased service of the app is on here any more: let the lease go. */
  release(app: string): Promise<void>;
  /**
   * Claims one run of a timed job (a day's run of a daily job), so that across a hand-over it runs once, not on both
   * machines. True: this machine runs it.
   */
  claimRun(app: string, job: string, slot: string): Promise<boolean>;
  /** Calls back whenever an app's state changes (the host then starts or stops the app's leased services). */
  onChange(listener: (app: string) => void): () => void;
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
    claimRun: async () => false,
    onChange: () => () => {},
    close: async () => {},
  };
}

/** This machine always holds every app's lease. For a single machine only: two machines on solo both run the jobs. */
export function soloLease(machine: LeaseHolder): Lease {
  return {
    mode: 'solo',
    state: () => ({ holds: true, holder: { id: machine.id, name: machine.name } }),
    want: () => {},
    release: async () => {},
    claimRun: async () => true,
    onChange: () => () => {},
    close: async () => {},
  };
}

/** A lease that never throws out of state(): anything doubtful there reads as not held. */
export function failClosed(lease: Lease, log: Logger): Lease {
  return {
    get mode() { return lease.mode; },
    state: (app) => {
      try {
        const s = lease.state(app);
        return { holds: s?.holds === true, holder: s?.holder, expiresAt: s?.expiresAt };
      } catch (err) {
        log.error(`the lease of ${app} could not be read; treated as not held`, err);
        return { holds: false };
      }
    },
    want: (app) => { try { lease.want(app); } catch (err) { log.error(`the lease of ${app} could not be asked for`, err); } },
    release: async (app) => { try { await lease.release(app); } catch (err) { log.error(`the lease of ${app} could not be let go`, err); } },
    claimRun: async (app, job, slot) => {
      try { return (await lease.claimRun(app, job, slot)) === true; } catch (err) { log.error(`the run ${job} ${slot} could not be claimed`, err); return false; }
    },
    onChange: (listener) => lease.onChange(listener),
    close: async () => { try { await lease.close(); } catch (err) { log.error('the lease did not close cleanly', err); } },
  };
}

/** The lease the settings name. A lease module that fails to load leaves no lease (nothing leased runs). */
export async function leaseFromSetting(setting: LeaseSetting, context: LeaseContext): Promise<Lease> {
  if (setting === 'none') return noLease();
  if (setting === 'solo') return soloLease(context.machine);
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
