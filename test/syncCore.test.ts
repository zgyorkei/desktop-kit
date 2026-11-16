import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BackupFeed,
  chunk,
  classifyWriteError,
  commitWrites,
  countCopy,
  fromPlain,
  isCollectionPath,
  isDocPath,
  isSyncCopy,
  OutcomeLog,
  outcomeKey,
  parseFirebaseConfig,
  PendingWrites,
  readCopy,
  restoreBatch,
  restoreSteps,
  sendWrite,
  storeFolder,
  storeKey,
  storeOf,
  toPlain,
  type KeyValueStorage,
  type SyncCopy,
} from '../src/sync/index.ts';
import { Bytes, fakeFirestore, GeoPoint, settle, Timestamp } from './support/fakeFirestore.ts';

const CONFIG = { apiKey: 'AIza-not-a-real-key', authDomain: 'demo.firebaseapp.com', projectId: 'gen-lang-client-0703223976', appId: '1:2:web:3' };
const SOURCE = { projectId: 'demo-project', databaseId: '(default)', uid: '1234' };
const copyOf = (collections: SyncCopy['collections'], source: SyncCopy['source'] = SOURCE): SyncCopy => ({ format: 'desktop-kit/sync-copy', version: 1, source, takenAt: '2026-11-16T10:00:00.000Z', collections });

describe('the Firebase config', () => {
  it('is checked field by field, and an error never shows the api key', () => {
    expect(parseFirebaseConfig({ ...CONFIG, firestoreDatabaseId: 'ai-studio-3518b938-0ba5' })).toMatchObject({ projectId: CONFIG.projectId, firestoreDatabaseId: 'ai-studio-3518b938-0ba5' });
    expect(parseFirebaseConfig({ ...CONFIG, firestoreDatabaseId: '(default)' }).firestoreDatabaseId).toBeUndefined();
    expect(() => parseFirebaseConfig({ ...CONFIG, appId: '' })).toThrow('has no appId');
    expect(() => parseFirebaseConfig({ ...CONFIG, projectId: 'Not A Project' })).toThrow('projectId');
    expect(() => parseFirebaseConfig({ ...CONFIG, firestoreDatabaseId: '../x' })).toThrow('firestoreDatabaseId');
    try {
      parseFirebaseConfig({ ...CONFIG, apiKey: 42 });
    } catch (e) {
      expect(String(e)).not.toContain('42');
    }
    expect(() => parseFirebaseConfig(null)).toThrow('not an object');
  });

  it('keys a store by project AND database, so two apps sharing a project never share a backup', () => {
    const smakmal = storeOf({ projectId: 'gen-lang-client-0703223976', firestoreDatabaseId: 'ai-studio-3518b938' });
    const acn = storeOf({ projectId: 'gen-lang-client-0703223976', firestoreDatabaseId: 'ai-studio-8873ad8d' });
    expect(storeKey(smakmal)).not.toBe(storeKey(acn));
    expect(storeFolder(smakmal)).toBe('gen-lang-client-0703223976~ai-studio-3518b938');
    expect(storeFolder(storeOf({ projectId: 'project-4487989f-6cd2-44af-a40' }))).toBe('project-4487989f-6cd2-44af-a40~default');
  });
});

describe('writes', () => {
  it('knows document and collection paths', () => {
    expect(isDocPath('users/1/entries/a')).toBe(true);
    expect(isDocPath('users/1/entries')).toBe(false);
    expect(isDocPath('users//x')).toBe(false);
    expect(isDocPath('users/..')).toBe(false);
    expect(isCollectionPath('users/1/entries')).toBe(true);
    expect(isCollectionPath('users/1')).toBe(false);
  });

  it('chunks into batches', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 2)).toEqual([]);
    expect(() => chunk([1], 0)).toThrow();
  });

  it('commits in batches, and a failed batch says what was written before it', async () => {
    const f = fakeFirestore();
    const writes = Array.from({ length: 5 }, (_, i) => ({ op: 'set' as const, path: `c/d${i}`, data: { i } }));
    expect(await commitWrites(f.api, f.db, writes, { size: 2 })).toEqual({ batches: 3, written: writes.map((w) => w.path) });
    f.failBatchesAfter(1);
    const e = await commitWrites(f.api, f.db, writes.map((w) => ({ ...w, path: w.path.replace('c/', 'e/') })), { size: 2 }).catch((x) => x);
    expect(e.written).toEqual(['e/d0', 'e/d1']);
    await expect(commitWrites(f.api, f.db, [{ op: 'delete', path: 'c' }])).rejects.toThrow('Not a document path');
  });
});

describe('changes not sent yet', () => {
  const snap = (flags: boolean[]) => ({ docs: flags.map((hasPendingWrites) => ({ metadata: { hasPendingWrites } })), metadata: { hasPendingWrites: flags.some(Boolean) } });

  it('counts the larger of what the listeners show and what this page sent, never both', async () => {
    const p = new PendingWrites();
    const seen: number[] = [];
    p.onChange((n) => seen.push(n));
    p.observe('entries', snap([true, false, true]));
    expect(p.count()).toBe(2);
    let ack!: () => void;
    p.track(new Promise<void>((r) => (ack = r)));
    expect(p.count()).toBe(2); // the tracked write is one of the two documents shown
    p.observe('entries', snap([false, false, false]));
    expect(p.count()).toBe(1); // a delete, say: only the tracked write shows it
    ack();
    await settle();
    expect(p.count()).toBe(0);
    expect(seen).toEqual([2, 1, 0]);
  });

  it('counts writes an earlier session queued until Firestore confirms them, and a refused write settles too', async () => {
    const p = new PendingWrites();
    let confirm!: () => void;
    const api = { waitForPendingWrites: () => new Promise<void>((r) => (confirm = r)) };
    const started = p.start(api as never, {} as never);
    expect(p.count()).toBe(1);
    confirm();
    await started;
    expect(p.count()).toBe(0);
    p.track(Promise.reject(new Error('refused'))).catch(() => {});
    expect(p.count()).toBe(1);
    await settle();
    expect(p.count()).toBe(0);
  });
});

describe('refused changes', () => {
  const memory = (): KeyValueStorage & { data: Map<string, string> } => {
    const data = new Map<string, string>();
    return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
  };

  it('classifies by Firestore code', () => {
    expect(classifyWriteError({ code: 'not-found' }).kind).toBe('deleted-elsewhere');
    expect(classifyWriteError({ code: 'firestore/permission-denied' })).toEqual({ kind: 'refused', code: 'permission-denied' });
    expect(classifyWriteError(new Error('x')).kind).toBe('failed');
  });

  it('keeps the reason on disk, so it survives a reload, per store and account', () => {
    const storage = memory();
    const key = outcomeKey('demo-project/(default)', '1234');
    const log = new OutcomeLog({ key, storage, keep: 2 });
    log.add({ what: 'Amount of Rent, March', path: 'users/1234/entries/rent-03' }, { code: 'not-found' });
    const again = new OutcomeLog({ key, storage });
    expect(again.list()).toMatchObject([{ what: 'Amount of Rent, March', kind: 'deleted-elsewhere' }]);
    expect(new OutcomeLog({ key: outcomeKey('demo-project/(default)', '9999'), storage }).list()).toEqual([]);
    log.add({ what: 'b', path: 'c/b' }, {});
    log.add({ what: 'c', path: 'c/c' }, {});
    expect(log.list().map((o) => o.what)).toEqual(['b', 'c']);
    log.forget(log.list()[0]!.id);
    expect(log.list().map((o) => o.what)).toEqual(['c']);
    storage.data.set(key, 'not json');
    expect(log.list()).toEqual([]);
  });

  it('sends a write without waiting, counts it, and logs its refusal', async () => {
    const f = fakeFirestore();
    const pending = new PendingWrites();
    const outcomes = new OutcomeLog({ key: 'k', storage: memory() });
    sendWrite(f.api.updateDoc(f.api.doc(f.db, 'c/gone'), { a: 1 }), { what: 'Gone', path: 'c/gone' }, { pending, outcomes });
    await settle();
    expect(pending.count()).toBe(0);
    expect(outcomes.list()).toMatchObject([{ path: 'c/gone', kind: 'deleted-elsewhere', code: 'not-found' }]);
  });
});

describe('a copy', () => {
  it('turns Firestore values into plain JSON and back, exactly', () => {
    const f = fakeFirestore();
    const value = { at: new Timestamp(1700000000, 5), where: new GeoPoint(47.5, 19.04), raw: Bytes.fromBase64String('AQI='), ref: f.api.doc(f.db, 'users/1'), list: [new Timestamp(1, 2)], n: 1, s: 'x', none: null };
    const plain = toPlain(value) as Record<string, unknown>;
    expect(JSON.parse(JSON.stringify(plain))).toEqual({ at: { $ts: [1700000000, 5] }, where: { $geo: [47.5, 19.04] }, raw: { $bytes: 'AQI=' }, ref: { $ref: 'users/1' }, list: [{ $ts: [1, 2] }], n: 1, s: 'x', none: null });
    const back = fromPlain(f.api, f.db, plain) as Record<string, unknown>;
    expect(back.at).toBeInstanceOf(Timestamp);
    expect((back.at as Timestamp).nanoseconds).toBe(5);
    expect(back.where).toBeInstanceOf(GeoPoint);
    expect((back.raw as Bytes).toBase64()).toBe('AQI=');
    expect((back.ref as { path: string }).path).toBe('users/1');
    // a field that merely looks tagged, beside other keys, stays as it is
    expect(fromPlain(f.api, f.db, { $ts: [1, 2], other: 1 })).toEqual({ $ts: [1, 2], other: 1 });
  });

  it('is recognised, and anything else is not', () => {
    expect(isSyncCopy(copyOf({ 'users/1234/entries': { a: { x: 1 } } }))).toBe(true);
    expect(isSyncCopy({ ...copyOf({}), format: 'other' })).toBe(false);
    expect(isSyncCopy(copyOf({ 'users/1234': {} }))).toBe(false); // a document path is not a collection
    expect(isSyncCopy(copyOf({ 'users/1234/entries': { a: [1] } } as never))).toBe(false);
  });

  it('is read from the server: whole collections and single documents', async () => {
    const f = fakeFirestore();
    await f.api.setDoc(f.api.doc(f.db, 'users/1234/entries/a'), { amount: 5 });
    await f.api.setDoc(f.api.doc(f.db, 'users/1234/entries/b'), { amount: 7 });
    await f.api.setDoc(f.api.doc(f.db, 'users/1234/entries/b/history/h'), { amount: 1 });
    await f.api.setDoc(f.api.doc(f.db, 'kitchens/k1'), { name: 'Home' });
    const copy = await readCopy(f.api, f.db, { source: SOURCE, collections: ['users/1234/entries'], docs: ['kitchens/k1', 'kitchens/gone'] }, new Date('2026-11-16T10:00:00Z'));
    expect(copy.collections).toEqual({ 'users/1234/entries': { a: { amount: 5 }, b: { amount: 7 } }, kitchens: { k1: { name: 'Home' } } });
    expect(countCopy(copy)).toBe(3);
  });

  it('is restored as exactly the backup: puts whole, deletes what only the store has', async () => {
    const f = fakeFirestore();
    const current = copyOf({ 'u/1/e': { a: { n: 1 }, b: { n: 2 } }, 'u/1/w': { x: {} } });
    const backup = copyOf({ 'u/1/e': { a: { n: 9, at: { $ts: [5, 0] } } } });
    expect(restoreSteps(current, backup)).toEqual([
      { op: 'put', path: 'u/1/e/a', plain: { n: 9, at: { $ts: [5, 0] } } },
      { op: 'delete', path: 'u/1/e/b' },
      { op: 'delete', path: 'u/1/w/x' },
    ]);
    const writes = restoreBatch(f.api, f.db, current, backup);
    expect(writes[0]).toMatchObject({ op: 'set', path: 'u/1/e/a', data: { n: 9 } });
    expect((writes[0] as Extract<(typeof writes)[number], { op: 'set' }>).data.at).toBeInstanceOf(Timestamp);
    // the rules want updatedAt to be the server's time: restamped where the document has it, and only there
    const stampedBackup = copyOf({ 'u/1/e': { a: { n: 9, updatedAt: { $ts: [5, 0] } } } });
    expect(restoreBatch(f.api, f.db, current, stampedBackup)[0]).toMatchObject({ data: { n: 9, updatedAt: { serverTimestamp: true } } });
    expect(restoreBatch(f.api, f.db, current, stampedBackup, { restamp: [] })[0]).toMatchObject({ data: { updatedAt: expect.any(Timestamp) } });
  });
});

describe('the backup feed', () => {
  afterEach(() => vi.useRealTimers());
  const q = (docs: Record<string, object>, fromCache = false) => ({ docs: Object.entries(docs).map(([id, d]) => ({ id, data: () => d })), metadata: { fromCache } });
  const d = (data: object | null, fromCache = false) => ({ exists: () => data !== null, data: () => data ?? undefined, metadata: { fromCache } });

  it('sends nothing until every named source had a server answer, ignores the offline copy, then sends after a quiet moment', async () => {
    vi.useFakeTimers();
    const sent: SyncCopy[] = [];
    const feed = new BackupFeed({ source: SOURCE, collections: ['u/1234/e'], docs: ['k/home'], send: (c) => void sent.push(c), debounceMs: 1000, now: () => new Date('2026-11-16T10:00:00Z') });
    feed.collection('u/1234/e', q({ a: { n: 1 } }));
    feed.doc('k/home', d({ name: 'Home' }, true)); // the offline copy: not an answer
    expect(feed.ready()).toBe(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent).toEqual([]);
    feed.doc('k/home', d({ name: 'Home' }));
    feed.collection('u/1234/e', q({}, true)); // an empty offline answer never replaces the server's
    feed.collection('u/1234/e', q({ a: { n: 1 }, b: { n: 2 } }));
    await vi.advanceTimersByTimeAsync(999);
    expect(sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.collections).toEqual({ 'u/1234/e': { a: { n: 1 }, b: { n: 2 } }, k: { home: { name: 'Home' } } });
    expect(sent[0]!.source).toEqual(SOURCE);
    feed.stop();
    feed.collection('u/1234/e', q({}));
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent).toHaveLength(1);
  });

  it('refuses paths that are not what they claim', () => {
    expect(() => new BackupFeed({ source: SOURCE, collections: ['u/1'], send: () => {} })).toThrow('Not a collection path');
    expect(() => new BackupFeed({ source: SOURCE, send: () => {} })).toThrow('needs a collection');
  });
});
