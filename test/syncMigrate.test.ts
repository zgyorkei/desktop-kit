import { describe, expect, it } from 'vitest';
import { firestorePorts, migrateOnce, sameDocs, sha256, stableJson, type MigrationPorts } from '../src/sync/migrate.ts';
import { fakeFirestore } from './support/fakeFirestore.ts';

// The one-time move, against the in-memory Firestore: a toy old store (BrickBudget-like months of entries in a
// localStorage-ish object) moved into users/<uid>/entries, the copy as it was kept in memory.
type Old = { months: Record<string, Array<{ id: string; amount: number }>> };
const OLD: Old = { months: { '2026-10': [{ id: 'rent-10', amount: 500 }], '2026-11': [{ id: 'rent-11', amount: 500 }, { id: 'food-11', amount: 120 }] } };
const MARKER = 'users/1234/meta/migration';

function setup(old: Old = OLD, opts: { badCopy?: boolean; check?: MigrationPorts<Old>['check'] } = {}) {
  const f = fakeFirestore();
  const copies = new Map<string, unknown>();
  const ports: MigrationPorts<Old> = {
    ...(firestorePorts(f.api, f.db, { markerPath: MARKER, batchSize: 2 }) as Pick<MigrationPorts<Old>, 'marker' | 'setMarker' | 'write' | 'readBack' | 'remove'>),
    readSource: () => Promise.resolve(structuredClone(old)),
    saveCopy: (src) => {
      copies.set('before-firestore.json', opts.badCopy ? { months: {} } : structuredClone(src));
      return Promise.resolve('backup/before-firestore.json');
    },
    readCopy: (where) => Promise.resolve(copies.get(where.replace('backup/', ''))),
    toDocs: (src) => Object.entries(src.months).flatMap(([month, list]) => list.map((e) => ({ path: `users/1234/entries/${e.id}`, data: { month, amount: e.amount } }))),
    check: opts.check ?? ((src, docs, back) => {
      const problems = sameDocs(docs, back);
      const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
      const want = sum(Object.values(src.months).flat().map((e) => e.amount));
      const got = sum([...back.values()].map((d) => Number(d?.amount ?? 0)));
      if (want !== got) problems.push(`the amounts add up to ${got}, not ${want}`);
      return problems;
    }),
  };
  return { f, ports, copies };
}
const entries = (f: ReturnType<typeof fakeFirestore>) => [...f.docs.keys()].filter((k) => k.startsWith('users/1234/entries/')).sort();

describe('the one-time move', () => {
  it('copies the data as it was, uploads in batches, checks, then marks it done; a second run does nothing', async () => {
    const { f, ports, copies } = setup();
    const result = await migrateOnce('localStorage-to-firestore', ports, () => new Date('2026-11-16T10:00:00Z'));
    expect(result.outcome).toBe('done');
    expect(copies.size).toBe(1);
    expect(entries(f)).toEqual(['users/1234/entries/food-11', 'users/1234/entries/rent-10', 'users/1234/entries/rent-11']);
    expect(f.docs.get(MARKER)).toEqual({ name: 'localStorage-to-firestore', at: '2026-11-16T10:00:00.000Z', documents: 3, sourceHash: await sha256(stableJson(OLD)), copy: 'backup/before-firestore.json' });
    const again = await migrateOnce('localStorage-to-firestore', ports);
    expect(again.outcome).toBe('already');
  });

  it('writes nothing when the copy as it was cannot be read back equal', async () => {
    const { f, ports } = setup(OLD, { badCopy: true });
    const result = await migrateOnce('m', ports);
    expect(result).toMatchObject({ outcome: 'failed', step: 'copy' });
    expect(f.docs.size).toBe(0);
  });

  it('undoes a half-written upload', async () => {
    const { f, ports } = setup();
    f.failBatchesAfter(1);
    const result = await migrateOnce('m', ports);
    expect(result).toMatchObject({ outcome: 'failed', step: 'upload', undone: true });
    expect(entries(f)).toEqual([]);
    expect(f.docs.has(MARKER)).toBe(false);
  });

  it('undoes everything when the check finds a difference, and says what', async () => {
    const { f, ports } = setup(OLD, { check: () => ['the amounts add up to 1, not 1120'] });
    const result = await migrateOnce('m', ports);
    expect(result).toEqual({ outcome: 'failed', step: 'check', reason: 'the amounts add up to 1, not 1120', undone: true });
    expect(entries(f)).toEqual([]);
  });

  it('leaves the data alone when another PC marks the same move done between this upload and this marker', async () => {
    const { f, ports } = setup();
    const other = { name: 'm', at: '2026-11-16T09:59:59.000Z', documents: 3, sourceHash: 'other-pc', copy: 'backup/before-firestore.json' };
    const original = { ...ports };
    // the other PC uploads the same paths and writes its marker while this one reads back
    ports.readBack = async (paths) => {
      const back = await original.readBack(paths);
      f.docs.set(MARKER, { ...other });
      return back;
    };
    // the rules: the marker is created once, never changed
    ports.setMarker = async (m) => {
      if (f.docs.has(MARKER)) throw new Error('Missing or insufficient permissions.');
      return original.setMarker(m);
    };
    const result = await migrateOnce('m', ports);
    expect(result).toEqual({ outcome: 'already', marker: other });
    expect(entries(f)).toEqual(['users/1234/entries/food-11', 'users/1234/entries/rent-10', 'users/1234/entries/rent-11']);
    expect(f.docs.get(MARKER)).toEqual(other);
  });

  it('undoes the upload when the marker cannot be written and none is there', async () => {
    const { f, ports } = setup();
    ports.setMarker = () => Promise.reject(new Error('unavailable'));
    expect(await migrateOnce('m', ports)).toEqual({ outcome: 'failed', step: 'marker', reason: 'unavailable', undone: true });
    expect(entries(f)).toEqual([]);
  });

  it('removes nothing when the marker cannot be written and cannot be read again', async () => {
    const { f, ports } = setup();
    const original = { ...ports };
    let reads = 0;
    ports.marker = async () => {
      if (++reads > 1) throw new Error('offline');
      return original.marker();
    };
    ports.setMarker = () => Promise.reject(new Error('unavailable'));
    const result = await migrateOnce('m', ports);
    expect(result).toMatchObject({ outcome: 'failed', step: 'marker', undone: false });
    expect((result as { reason: string }).reason).toMatch(/^unavailable; nothing was removed.*offline$/);
    expect(entries(f)).toHaveLength(3);
  });

  it('refuses two documents with one path before writing anything', async () => {
    const dup: Old = { months: { a: [{ id: 'x', amount: 1 }], b: [{ id: 'x', amount: 2 }] } };
    const { f, ports } = setup(dup);
    expect(await migrateOnce('m', ports)).toMatchObject({ outcome: 'failed', step: 'upload', reason: 'Two documents have the same path' });
    expect(f.docs.size).toBe(0);
  });

  it('compares documents by content, whatever the key order', () => {
    expect(stableJson({ b: 1, a: { d: 2, c: 3 } })).toBe(stableJson({ a: { c: 3, d: 2 }, b: 1 }));
    const back = new Map([['c/a', { x: 1 }], ['c/b', null]]);
    expect(sameDocs([{ path: 'c/a', data: { x: 1 } }, { path: 'c/b', data: {} }], back)).toEqual(['c/b is missing']);
    // the server's own time fields are left out when asked
    const stamped = new Map([['c/a', { x: 1, updatedAt: { seconds: 5 } }]]);
    expect(sameDocs([{ path: 'c/a', data: { x: 1, updatedAt: { serverTimestamp: true } } }], stamped)).toEqual(['c/a differs']);
    expect(sameDocs([{ path: 'c/a', data: { x: 1, updatedAt: { serverTimestamp: true } } }], stamped, { ignore: ['updatedAt'] })).toEqual([]);
  });
});
