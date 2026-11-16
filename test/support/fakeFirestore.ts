import type { FirestoreApi } from '../../src/sync/api';

// An in-memory Firestore with the calls desktop-kit/sync makes: documents by path, queries with ==, listeners
// (never called synchronously, as Firestore's are not), transactions one at a time, batches that can be made to fail,
// and the value types a copy converts. Enough to test the protocol, not Firestore.

type Data = Record<string, unknown>;
type Ref = { type: 'doc'; path: string; id: string; firestore: object };
type Coll = { type: 'collection'; path: string };
type Query = { type: 'query'; path: string; wheres: Array<{ field: string; value: unknown }> };

export class Timestamp {
  constructor(
    readonly seconds: number,
    readonly nanoseconds: number,
  ) {}
  toDate(): Date {
    return new Date(this.seconds * 1000 + this.nanoseconds / 1e6);
  }
}
export class GeoPoint {
  constructor(
    readonly latitude: number,
    readonly longitude: number,
  ) {}
  isEqual(o: GeoPoint): boolean {
    return o.latitude === this.latitude && o.longitude === this.longitude;
  }
}
export class Bytes {
  private constructor(private readonly b64: string) {}
  static fromBase64String(s: string): Bytes {
    return new Bytes(s);
  }
  toBase64(): string {
    return this.b64;
  }
  toUint8Array(): Uint8Array {
    return Uint8Array.from(Buffer.from(this.b64, 'base64'));
  }
}

const err = (code: string, message: string) => Object.assign(new Error(message), { code });
const clone = (d: Data): Data => ({ ...d });

export function fakeFirestore() {
  const db = { fake: true };
  const docs = new Map<string, Data>();
  const listeners = new Set<() => void>();
  let failAfter: number | null = null;
  let failWrites: ((path: string) => string | null) | null = null;
  let lock: Promise<unknown> = Promise.resolve();

  const ref = (path: string): Ref => ({ type: 'doc', path, id: path.slice(path.lastIndexOf('/') + 1), firestore: db });
  const docSnap = (path: string) => {
    const d = docs.get(path);
    return { id: ref(path).id, ref: ref(path), exists: () => !!d, data: () => (d ? clone(d) : undefined), metadata: { fromCache: false, hasPendingWrites: false } };
  };
  const inColl = (coll: string, path: string) => path.startsWith(`${coll}/`) && !path.slice(coll.length + 1).includes('/');
  const querySnap = (q: Coll | Query) => {
    const wheres = q.type === 'query' ? q.wheres : [];
    const list = [...docs.keys()].filter((p) => inColl(q.path, p) && wheres.every((w) => docs.get(p)![w.field] === w.value)).sort();
    return { docs: list.map(docSnap), metadata: { fromCache: false, hasPendingWrites: false } };
  };
  const notify = () => queueMicrotask(() => [...listeners].forEach((l) => l()));
  const check = (path: string) => {
    const why = failWrites?.(path);
    if (why) throw err(why, `refused: ${path}`);
  };
  const put = (path: string, data: Data, merge?: boolean) => {
    check(path);
    docs.set(path, merge ? { ...docs.get(path), ...data } : clone(data));
  };
  const patch = (path: string, data: Data) => {
    check(path);
    const cur = docs.get(path);
    if (!cur) throw err('not-found', `No document to update: ${path}`);
    docs.set(path, { ...cur, ...data });
  };

  const api = {
    doc: (_db: unknown, ...segs: string[]) => ref(segs.join('/')),
    collection: (_db: unknown, ...segs: string[]): Coll => ({ type: 'collection', path: segs.join('/') }),
    where: (field: string, _op: string, value: unknown) => ({ field, value }),
    query: (c: Coll, ...wheres: Query['wheres']): Query => ({ type: 'query', path: c.path, wheres }),
    onSnapshot(target: Ref | Coll | Query, next: (s: unknown) => void) {
      const fire = () => next(target.type === 'doc' ? docSnap(target.path) : querySnap(target));
      listeners.add(fire);
      queueMicrotask(() => listeners.has(fire) && fire());
      return () => listeners.delete(fire);
    },
    getDocFromServer: async (r: Ref) => docSnap(r.path),
    getDocsFromServer: async (c: Coll | Query) => querySnap(c),
    setDoc: async (r: Ref, data: Data, opts?: { merge?: boolean }) => {
      put(r.path, data, opts?.merge);
      notify();
    },
    updateDoc: async (r: Ref, data: Data) => {
      patch(r.path, data);
      notify();
    },
    deleteDoc: async (r: Ref) => {
      check(r.path);
      docs.delete(r.path);
      notify();
    },
    writeBatch() {
      const ops: Array<() => void> = [];
      const batch = {
        set: (r: Ref, d: Data, o?: { merge?: boolean }) => (ops.push(() => put(r.path, d, o?.merge)), batch),
        update: (r: Ref, d: Data) => (ops.push(() => patch(r.path, d)), batch),
        delete: (r: Ref) => (ops.push(() => docs.delete(r.path)), batch),
        async commit() {
          if (failAfter !== null) {
            if (failAfter === 0) {
              failAfter = null;
              throw err('unavailable', 'The batch did not reach the server');
            }
            failAfter--;
          }
          const before = new Map(docs);
          try {
            ops.forEach((op) => op());
          } catch (e) {
            docs.clear();
            before.forEach((v, k) => docs.set(k, v));
            throw e;
          }
          notify();
        },
      };
      return batch;
    },
    runTransaction<T>(_db: unknown, fn: (tx: unknown) => Promise<T>): Promise<T> {
      const run = lock.then(async () => {
        const writes: Array<() => void> = [];
        const tx = {
          get: async (r: Ref) => docSnap(r.path),
          set: (r: Ref, d: Data) => (writes.push(() => put(r.path, d)), tx),
          update: (r: Ref, d: Data) => (writes.push(() => patch(r.path, d)), tx),
          delete: (r: Ref) => (writes.push(() => docs.delete(r.path)), tx),
        };
        const result = await fn(tx);
        writes.forEach((w) => w());
        if (writes.length) notify();
        return result;
      });
      lock = run.catch(() => {});
      return run;
    },
    serverTimestamp: () => ({ serverTimestamp: true }),
    waitForPendingWrites: async () => {},
    Timestamp,
    GeoPoint,
    Bytes,
  };

  return {
    api: api as unknown as FirestoreApi,
    db: db as never,
    docs,
    /** After this many more batches commit, the next one fails (once). */
    failBatchesAfter(n: number) {
      failAfter = n;
    },
    /** A write to a path this answers for fails with that code. */
    refuseWrites(fn: ((path: string) => string | null) | null) {
      failWrites = fn;
    },
  };
}

/** Lets queued microtasks and timers of 0 ms run. */
export const settle = () => new Promise((r) => setTimeout(r, 0));
