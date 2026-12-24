import { firestoreStore, serviceAccountToken, type DocData, type FieldValue, type LeaseStore } from './firestore-rest';
import type { Lease, LeaseContext, LeaseHolder, LeaseRole, LeaseState } from './lease';
import { publicMessage, type Logger } from './log';
import type { FirestoreLeaseSetting } from './profile';

// The shared lease: one Firestore document per app (leases/<app>) in the app's own Firebase project, so that the mini
// PC and the user's PC, both running the service, run an app's leased services on one machine at a time.
//
// - Every write is a compare-and-set: a create that fails when the document exists, or an update that fails when the
//   document changed since it was read. Two machines that start together read the same document and write together;
//   exactly one write lands, and the other machine reads again and finds the lease held.
// - The holder renews every 5 minutes and a hold lasts 15 minutes (LT.FIRESTORE-QUOTA.FIX-10: a renewal is a read and a
//   write, and a machine that waits looks as often, so every PC on the lease cost 288 reads a day, and the holder 288
//   writes, against Firestore's free 50,000 and 20,000; a minute and three minutes cost five times that). It stops
//   believing it holds the lease a margin before the hold runs out; another machine takes it only a margin after, so a
//   clock that is a little off on either side does not put both machines on. The price is a slower hand-over: a holder
//   that dies is replaced up to 15 minutes (and a margin) after its last renewal, and a holder that is not preferred
//   sees the preferred machine's ask at its next renewal, up to 5 minutes later.
// - The preferred machine (the mini PC) never takes a live lease either: it writes an ask into the document. The holder
//   that is not preferred sees the ask at its next renewal, stops its leased services, then frees the document, and the
//   preferred machine takes it. A machine that is not preferred never takes a free lease the preferred one asked for.
// - Fail closed: a machine that cannot reach Firestore takes nothing, and one that holds stops its leased services when
//   its hold would run out. A timed job claims its run (jobs/<app>/<job>/<slot>) before it runs, so a run is made once.

export const LEASE_TTL_MS = 900_000;
export const LEASE_RENEW_MS = 300_000;
export const LEASE_MARGIN_MS = 15_000;
export const LEASE_RETRY_MS = 20_000;
export const HAND_BACK_TIMEOUT_MS = 60_000;
/** A run that failed may be claimed once more (the next machine tries it again); then it is left. */
export const MAX_RUN_ATTEMPTS = 2;

export interface FirestoreLeaseOptions {
  machine: LeaseHolder;
  log: Logger;
  /** This machine is the preferred holder: it asks a holder that is not to hand the lease over. */
  preferred?: boolean;
  /** The store of an app's lease, or undefined when the app has none set on this machine (its lease is never held). */
  storeFor(app: string): LeaseStore | undefined;
  /** How long a hold lasts unless renewed (default 15 min). */
  ttlMs?: number;
  /** How often the holder renews and the others look (default 5 min). */
  renewMs?: number;
  /** Room for clocks that are a little off (default 15 s). */
  marginMs?: number;
  /** How soon to look again when the store failed or an ask waits for its answer (default 20 s). */
  retryMs?: number;
  /** How long a hand-back waits for the leased services here to stop (default 1 min). */
  handBackTimeoutMs?: number;
  now?: () => number;
  /** False: no timers; the lease moves only when check() is called (tests). Default true. */
  schedule?: boolean;
}

export interface FirestoreLease extends Lease {
  readonly mode: 'firestore';
  readonly preferred: boolean;
  /** Looks at the app's lease now (takes, renews, asks for or hands it back as due) and resolves when that is done. */
  check(app: string): Promise<void>;
  /** Resolves once no look, hand-back or release is under way. */
  settled(): Promise<void>;
}

/** The lease document as read. Times are ms since 1970. */
interface LeaseDoc {
  holder?: string;
  name?: string;
  preferred: boolean;
  expiresAt?: number;
  wantedBy?: string;
  wantedName?: string;
  wantedAt?: number;
}

interface Ask { by: string; name: string; at: number }

interface AppLease {
  app: string;
  /** A leased service of the app is on here. */
  wanted: boolean;
  /** This machine's write holds the lease (until `until`, as far as it knows). */
  holding: boolean;
  /** This machine stops believing it holds the lease at this time: the hold's end less the margin. */
  until: number;
  expiresAt?: number;
  /** The document as last read or written. */
  seen?: LeaseDoc;
  asking: boolean;
  handingBack: boolean;
  unreachable: boolean;
  unconfigured: boolean;
  /** A warning about the store was logged in the current streak of failures. */
  warned: boolean;
  timer?: NodeJS.Timeout;
  expiry?: NodeJS.Timeout;
  /** Looks, hand-overs and releases of the app, one at a time. */
  chain: Promise<unknown>;
  /** What the listeners were last told: holds, role and holder. */
  told: string;
}

const LEASES = 'leases';
const JOBS = 'jobs';
/** A Firestore document id the lease writes: no slash, not "." or "..", not __name__. */
const SEGMENT = /^(?!\.\.?$)(?!__.*__$)[A-Za-z0-9._-]{1,128}$/;

const text = (v: FieldValue | undefined): string | undefined => (typeof v === 'string' && v ? v : undefined);
const time = (v: FieldValue | undefined): number | undefined => (v instanceof Date ? v.getTime() : undefined);

function readLeaseDoc(d: DocData | undefined): LeaseDoc {
  if (!d) return { preferred: false };
  const out: LeaseDoc = { preferred: d.preferred === true };
  const holder = text(d.holder);
  if (holder) out.holder = holder;
  const name = text(d.name);
  if (name) out.name = name;
  const expiresAt = time(d.expiresAt);
  if (expiresAt !== undefined) out.expiresAt = expiresAt;
  const wantedBy = text(d.wantedBy);
  if (wantedBy) out.wantedBy = wantedBy;
  const wantedName = text(d.wantedName);
  if (wantedName) out.wantedName = wantedName;
  const wantedAt = time(d.wantedAt);
  if (wantedAt !== undefined) out.wantedAt = wantedAt;
  return out;
}

/** The path of a timed job's run document. Throws on a name Firestore would read as something else. */
export function runPath(app: string, job: string, slot: string): string {
  for (const s of [app, job, slot]) {
    if (!SEGMENT.test(s)) throw new Error(`desktop-kit/service: ${JSON.stringify(s)} cannot name a job's run (letters, digits, ".", "_" and "-")`);
  }
  return `${JOBS}/${app}/${job}/${slot}`;
}

export const leasePath = (app: string): string => `${LEASES}/${app}`;

/** The shared lease over the stores storeFor gives (createFirestoreLease builds them from the settings). */
export function firestoreLease(o: FirestoreLeaseOptions): FirestoreLease {
  const { machine, log } = o;
  const preferred = o.preferred === true;
  const ttl = o.ttlMs ?? LEASE_TTL_MS;
  const renewMs = o.renewMs ?? LEASE_RENEW_MS;
  const margin = o.marginMs ?? LEASE_MARGIN_MS;
  const retryMs = o.retryMs ?? LEASE_RETRY_MS;
  const handBackTimeoutMs = o.handBackTimeoutMs ?? HAND_BACK_TIMEOUT_MS;
  const now = o.now ?? Date.now;
  const schedule = o.schedule !== false;
  const me: LeaseHolder = { id: machine.id, name: machine.name };

  const apps = new Map<string, AppLease>();
  const listeners = new Set<(app: string) => void | Promise<unknown>>();
  const pending = new Set<Promise<unknown>>();
  const unconfiguredWarned = new Set<string>();
  let closed = false;

  const track = <T>(p: Promise<T>): Promise<T> => {
    pending.add(p);
    const done = () => { pending.delete(p); };
    p.then(done, done);
    return p;
  };

  const serial = <T>(a: AppLease, fn: () => Promise<T>): Promise<T> => {
    const p = a.chain.then(fn);
    a.chain = p.then(() => undefined, () => undefined);
    return p;
  };

  const entry = (app: string): AppLease => {
    let a = apps.get(app);
    if (!a) {
      a = {
        app, wanted: false, holding: false, until: 0, asking: false, handingBack: false, unreachable: false,
        unconfigured: false, warned: false, chain: Promise.resolve(), told: '',
      };
      apps.set(app, a);
      a.told = told(a);
    }
    return a;
  };

  const storeOf = (app: string): LeaseStore | undefined => {
    let store: LeaseStore | undefined;
    try {
      store = o.storeFor(app);
    } catch (err) {
      if (!unconfiguredWarned.has(app)) log.error(`the lease of ${app} has a store that could not be set up; its leased services never start here`, err);
      unconfiguredWarned.add(app);
      return undefined;
    }
    if (!store && !unconfiguredWarned.has(app)) {
      unconfiguredWarned.add(app);
      log.warn(`the lease of ${app} has no Firebase project set on this machine (desktop-kit-service lease app add); its leased services never start here`);
    }
    return store;
  };

  const holdsNow = (a: AppLease): boolean => !closed && a.wanted && a.holding && !a.handingBack && now() < a.until;

  const live = (d: LeaseDoc | undefined, t: number): boolean =>
    d?.holder !== undefined && d.expiresAt !== undefined && t < d.expiresAt + margin;

  /** Another machine's ask for the lease that still counts (the asker renews it while it wants the lease). */
  const askOf = (d: LeaseDoc, t: number): Ask | null =>
    d.wantedBy && d.wantedBy !== me.id && d.wantedAt !== undefined && t < d.wantedAt + ttl
      ? { by: d.wantedBy, name: d.wantedName ?? '', at: d.wantedAt }
      : null;

  const roleOf = (a: AppLease): LeaseRole => {
    if (!a.wanted || closed) return 'off';
    if (a.unconfigured) return 'unconfigured';
    if (a.handingBack) return 'handing-back';
    if (holdsNow(a)) return 'holder';
    if (a.unreachable) return 'unreachable';
    if (a.asking) return 'asking';
    return 'standby';
  };

  const stateOf = (a: AppLease): LeaseState => {
    const role = roleOf(a);
    if (holdsNow(a)) return { holds: true, holder: { ...me }, ...(a.expiresAt !== undefined ? { expiresAt: a.expiresAt } : {}), role };
    const d = a.seen;
    if (d?.holder && live(d, now())) {
      return { holds: false, holder: { id: d.holder, name: d.name ?? '' }, ...(d.expiresAt !== undefined ? { expiresAt: d.expiresAt } : {}), role };
    }
    return { holds: false, role };
  };

  function told(a: AppLease): string {
    const s = stateOf(a);
    return `${s.holds}|${s.role}|${s.holder?.id ?? ''}`;
  }

  /** Tells the listeners; resolves when every listener's promise has settled. Never rejects. */
  const emit = (app: string): Promise<unknown> =>
    Promise.allSettled([...listeners].map((l) => {
      try { return Promise.resolve(l(app)); } catch (err) { return Promise.reject(err instanceof Error ? err : new Error(String(err))); }
    }));

  const tellIfChanged = (a: AppLease) => {
    const s = told(a);
    if (s === a.told) return;
    a.told = s;
    void emit(a.app);
  };

  const leaseData = (holder: LeaseHolder | null, holderPreferred: boolean, expiresAt: number | null, ask: Ask | null, t: number): DocData => ({
    holder: holder?.id ?? null,
    name: holder?.name ?? null,
    preferred: holder ? holderPreferred : false,
    expiresAt: expiresAt === null ? null : new Date(expiresAt),
    writtenAt: new Date(t),
    wantedBy: ask?.by ?? null,
    wantedName: ask ? ask.name : null,
    wantedAt: ask ? new Date(ask.at) : null,
  });

  const hold = (a: AppLease, expiresAt: number, data: DocData) => {
    a.holding = true;
    a.expiresAt = expiresAt;
    a.until = expiresAt - margin;
    a.asking = false;
    a.seen = readLeaseDoc(data);
  };

  const reachable = (a: AppLease) => {
    if (a.unreachable) log.info(`the lease of ${a.app} can be reached again`);
    a.unreachable = false;
    a.warned = false;
  };

  const unreachable = (a: AppLease, err: unknown) => {
    a.unreachable = true;
    if (a.warned) return;
    a.warned = true;
    const then = a.holding && now() < a.until
      ? `its leased services stop at ${new Date(a.until).toISOString()} unless it can be renewed by then`
      : 'its leased services do not start here';
    log.warn(`the lease of ${a.app} could not be reached (${publicMessage(err)}); ${then}`);
  };

  /** Frees the lease if this machine holds it, and takes back this machine's ask. True when a hold was let go. */
  const letGo = async (a: AppLease): Promise<boolean> => {
    const store = storeOf(a.app);
    if (!store) return false;
    for (let attempt = 0; attempt < 4; attempt++) {
      const doc = await store.get(leasePath(a.app));
      if (!doc) return false;
      const d = readLeaseDoc(doc.data);
      const t = now();
      const mine = d.holder === me.id;
      if (!mine && d.wantedBy !== me.id) { a.seen = d; return false; }
      const data = mine
        // another machine's ask stays: the machine that is not preferred must not take the lease it asked for
        ? leaseData(null, false, null, askOf(d, t), t)
        // only this machine's ask goes; the hold stays as it is
        : leaseData(d.holder ? { id: d.holder, name: d.name ?? '' } : null, d.preferred, d.expiresAt ?? null, null, t);
      if (await store.update(leasePath(a.app), data, doc.version)) { a.seen = readLeaseDoc(data); return mine; }
    }
    return false;
  };

  const within = (p: Promise<unknown>, ms: number, what: string): Promise<void> =>
    new Promise<void>((resolve) => {
      const t = setTimeout(() => { log.warn(`${what} took longer than ${ms} ms; going on`); resolve(); }, ms);
      t.unref?.();
      p.then(() => { clearTimeout(t); resolve(); }, () => { clearTimeout(t); resolve(); });
    });

  const handBack = async (a: AppLease, ask: Ask): Promise<void> => {
    log.info(`handing the lease of ${a.app} to ${ask.name || 'the preferred machine'}, which asked for it: its leased services stop here first`);
    a.told = told(a);
    // the services here stop before the document is freed, so the two machines never run them together
    await within(emit(a.app), handBackTimeoutMs, `stopping the leased services of ${a.app}`);
    try {
      if (await serial(a, () => letGo(a))) log.info(`handed the lease of ${a.app} over`);
    } catch (err) {
      log.warn(`the lease of ${a.app} could not be handed over (${publicMessage(err)}); the hold runs out by itself`);
    } finally {
      a.holding = false;
      a.handingBack = false;
      after(a);
    }
  };

  /** One look at the app's lease. Returns a hand-back to make, outside the app's chain. */
  const look = async (a: AppLease): Promise<(() => Promise<void>) | undefined> => {
    if (closed || a.handingBack) return undefined;
    const store = storeOf(a.app);
    if (!store) {
      a.unconfigured = true;
      a.holding = false;
      a.asking = false;
      return undefined;
    }
    a.unconfigured = false;
    const p = leasePath(a.app);
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        const doc = await store.get(p);
        const t = now();
        const d = readLeaseDoc(doc?.data);
        a.seen = d;
        reachable(a);
        if (closed || !a.wanted || a.handingBack) return undefined;
        const ask = askOf(d, t);

        if (doc && d.holder === me.id) {
          if (!preferred && ask) {
            a.handingBack = true;
            a.asking = false;
            return () => handBack(a, ask);
          }
          const expiresAt = t + ttl;
          const data = leaseData(me, preferred, expiresAt, ask, t);
          if (await store.update(p, data, doc.version)) {
            if (!a.holding) log.info(`holds the lease of ${a.app} again`);
            hold(a, expiresAt, data);
            return undefined;
          }
          continue;
        }

        if (a.holding) {
          a.holding = false;
          log.warn(`the lease of ${a.app} is held by ${d.name || 'another machine'} now; its leased services stop here`);
        }

        if (!live(d, t)) {
          a.asking = false;
          // the preferred machine asked for it: leave it to that machine
          if (!preferred && ask) return undefined;
          const expiresAt = t + ttl;
          const data = leaseData(me, preferred, expiresAt, ask, t);
          if (doc ? await store.update(p, data, doc.version) : await store.create(p, data)) {
            hold(a, expiresAt, data);
            log.info(`took the lease of ${a.app}`);
            return undefined;
          }
          continue;
        }

        // live and another machine's: never taken from it, only asked for by the preferred machine
        if (!preferred || d.preferred || !doc) { a.asking = false; return undefined; }
        const askedLately = d.wantedBy === me.id && d.wantedAt !== undefined && t < d.wantedAt + renewMs;
        if (!askedLately) {
          const data: DocData = { ...doc.data, wantedBy: me.id, wantedName: me.name, wantedAt: new Date(t) };
          if (!(await store.update(p, data, doc.version))) continue;
          a.seen = readLeaseDoc(data);
          if (!a.asking) log.info(`asked ${d.name || 'the holder'} to hand the lease of ${a.app} over`);
        }
        a.asking = true;
        return undefined;
      }
      // four writes in a row lost to another machine's: look again at the next check
      return undefined;
    } catch (err) {
      unreachable(a, err);
      return undefined;
    }
  };

  const next = (a: AppLease): number => {
    if (a.unreachable || a.asking) return retryMs;
    if (a.holding) return renewMs;
    const d = a.seen;
    if (d?.holder && d.expiresAt !== undefined) return Math.max(50, Math.min(renewMs, d.expiresAt + margin - now() + 10));
    return renewMs;
  };

  /** After a look: tell the listeners what changed, set the timer for the hold's end and plan the next look. */
  function after(a: AppLease): void {
    clearTimeout(a.expiry);
    a.expiry = undefined;
    if (schedule && holdsNow(a)) {
      a.expiry = setTimeout(() => { a.expiry = undefined; tellIfChanged(a); }, Math.max(0, a.until - now()) + 5);
      a.expiry.unref?.();
    }
    tellIfChanged(a);
    clearTimeout(a.timer);
    a.timer = undefined;
    if (!schedule || closed || !a.wanted || a.handingBack) return;
    a.timer = setTimeout(() => { a.timer = undefined; void run(a); }, next(a));
    a.timer.unref?.();
  }

  const run = (a: AppLease): Promise<void> => track((async () => {
    let followUp: (() => Promise<void>) | undefined;
    try {
      followUp = await serial(a, () => look(a));
    } finally {
      if (!followUp) after(a);
    }
    if (followUp) await followUp();
  })());

  const lease: FirestoreLease = {
    mode: 'firestore',
    preferred,
    state: (app) => {
      const a = apps.get(app);
      return a ? stateOf(a) : { holds: false, role: 'off' };
    },
    want: (app) => {
      if (closed) return;
      const a = entry(app);
      if (a.wanted) return;
      a.wanted = true;
      if (schedule) void run(a);
    },
    release: (app) => {
      const a = apps.get(app);
      if (!a || !a.wanted) return Promise.resolve();
      a.wanted = false;
      a.asking = false;
      clearTimeout(a.timer);
      a.timer = undefined;
      clearTimeout(a.expiry);
      a.expiry = undefined;
      const had = a.holding || a.seen?.holder === me.id || a.seen?.wantedBy === me.id;
      a.holding = false;
      tellIfChanged(a);
      if (!had) return Promise.resolve();
      return track(serial(a, async () => {
        if (a.wanted) return;
        a.holding = false;
        try {
          if (await letGo(a)) log.info(`let the lease of ${app} go`);
        } catch (err) {
          log.warn(`the lease of ${app} could not be let go (${publicMessage(err)}); the hold runs out by itself`);
        }
      }));
    },
    claimRun: async (app, job, slot, options) => {
      const a = apps.get(app);
      if (!a || !holdsNow(a)) return false;
      const store = storeOf(app);
      if (!store) return false;
      const p = runPath(app, job, slot);
      const maxAttempts = Math.max(MAX_RUN_ATTEMPTS, Math.floor(options?.maxAttempts ?? 0));
      for (let attempt = 0; attempt < 4; attempt++) {
        const doc = await store.get(p);
        const t = now();
        const attempts = typeof doc?.data.attempts === 'number' ? doc.data.attempts : 0;
        const running: DocData = { state: 'running', holder: me.id, name: me.name, attempts: attempts + 1, startedAt: new Date(t), finishedAt: null };
        if (!doc) {
          if (await store.create(p, running)) return true;
          continue;
        }
        // a run that is running, done, or failed too often is never made again; the exception is this machine's own run
        // that the caller knows ended in failure (its record still says running when the write of its end failed)
        const ownFailure = options?.again === true && doc.data.state === 'running' && doc.data.holder === me.id;
        if ((doc.data.state !== 'failed' && !ownFailure) || attempts >= maxAttempts) return false;
        if (await store.update(p, running, doc.version)) return true;
      }
      return false;
    },
    finishRun: async (app, job, slot, ok) => {
      const store = storeOf(app);
      if (!store) return;
      const p = runPath(app, job, slot);
      for (let attempt = 0; attempt < 4; attempt++) {
        const doc = await store.get(p);
        if (!doc || doc.data.holder !== me.id || doc.data.state !== 'running') return;
        if (await store.update(p, { ...doc.data, state: ok ? 'done' : 'failed', finishedAt: new Date(now()) }, doc.version)) return;
      }
    },
    onChange: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    check: (app) => run(entry(app)),
    settled: async () => {
      for (let i = 0; i < 100 && pending.size > 0; i++) await Promise.allSettled([...pending]);
    },
    close: async () => {
      if (closed) return;
      closed = true;
      const held: Promise<unknown>[] = [];
      for (const a of apps.values()) {
        clearTimeout(a.timer);
        clearTimeout(a.expiry);
        a.timer = undefined;
        a.expiry = undefined;
        if (a.holding || a.handingBack || a.asking) {
          held.push(serial(a, () => letGo(a)).catch((err) => {
            log.warn(`the lease of ${a.app} could not be let go (${publicMessage(err)}); the hold runs out by itself`);
          }));
        }
        a.holding = false;
        a.asking = false;
      }
      await Promise.allSettled(held);
      listeners.clear();
    },
  };
  return lease;
}

/** What createFirestoreLease gets: the host's lease context and the setting. */
export interface FirestoreLeaseContext extends LeaseContext {
  setting: FirestoreLeaseSetting;
  /** Default the global fetch (tests pass a fake). */
  fetch?: typeof fetch;
}

/**
 * The shared lease as the settings describe it: each app's documents in its own Firebase project, signed in with the
 * service account key file the setting names (in the profile).
 */
export function createFirestoreLease(c: FirestoreLeaseContext, overrides: Partial<Omit<FirestoreLeaseOptions, 'storeFor'>> = {}): FirestoreLease {
  const stores = new Map<string, LeaseStore>();
  return firestoreLease({
    machine: c.machine,
    log: c.log,
    preferred: c.setting.preferred,
    storeFor: (app) => {
      const known = stores.get(app);
      if (known) return known;
      const e = c.setting.apps[app];
      if (!e) return undefined;
      const store = firestoreStore({
        projectId: e.projectId,
        ...(e.databaseId ? { databaseId: e.databaseId } : {}),
        token: serviceAccountToken(e.keyFile, { ...(c.fetch ? { fetch: c.fetch } : {}) }),
        ...(c.fetch ? { fetch: c.fetch } : {}),
      });
      stores.set(app, store);
      return store;
    },
    ...overrides,
  });
}
