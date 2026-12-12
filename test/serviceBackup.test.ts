import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import type http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BACKUP_NOT_SET_UP, assertBackupRoot, firestoreReader, leaseFirestoreOf, memoryLogger, readCopyRest, restToPlain, startServiceBackup,
  timestampParts, timestampText, type RestCopySpec, type ServiceBackupOptions,
} from '../src/service/index.ts';
import { isSyncCopy, type SyncCopy } from '../src/sync/index.ts';
import { DB, FakeFirestoreRest, PROJECT } from './support/fakeFirestoreRest';

// The service's daily backup of an account's Firestore data: the REST reader, the copy it makes (the desktop's
// backup format), price history read once and then only its new rows within a budget, and the daily run on this PC
// with the desktop's layout (state.json and 7 daily files), its retries and the copy kept before a mass drop.

const UID = 'u1Hq0bS4t2XyZ9aB7cD3eF5gH6iJ';
const OTHER = 'zZ9yY8xX7wW6vV5uU4tT3sS2rR1q';
const STORE = { projectId: PROJECT, databaseId: '(default)' };
const TOKEN = 'ya29.secret-access-token-never-shown';
const token = async () => TOKEN;

const spec = (uid: string): Omit<RestCopySpec, 'source'> => ({
  docs: [`userSettings/${uid}`, `users/${uid}`],
  queries: [
    { collection: 'sets', where: { userId: uid }, subcollections: [{ id: 'priceHistory', appendOnly: 'createdAt' }] },
    { collection: 'registries', where: { userId: uid }, subcollections: ['reservations'] },
  ],
});
const fullSpec = (uid = UID): RestCopySpec => ({ source: { ...STORE, uid }, ...spec(uid) });

/** An account with `sets` sets, each with `rows` price rows a day apart. */
function account(db: FakeFirestoreRest, sets = 2, rows = 3) {
  db.put(`userSettings/${UID}`, { priceSources: [{ id: 'bricklink', enabled: true }], updatedAt: '2026-11-01T00:00:00.000Z' });
  for (let s = 1; s <= sets; s++) {
    db.put(`sets/s${s}`, { userId: UID, setNumber: `1049${s}`, status: 'planned', createdAt: { ts: '2026-10-01T08:00:00.123456789Z' } });
    for (let r = 1; r <= rows; r++) {
      db.put(`sets/s${s}/priceHistory/r${r}`, { date: `2026-11-0${r}`, bricklinkPriceHuf: 10000 + r, createdAt: { ts: `2026-11-0${r}T04:00:00.000001Z` } });
    }
  }
  db.put('sets/theirs', { userId: OTHER, setNumber: '99999', status: 'planned' });
  db.put('registries/reg1', { userId: UID, title: 'Birthday', sets: [{ setNumber: '10491' }] });
  db.put('registries/reg1/reservations/10491', { setId: '10491', reservedBy: 'Anna', createdAt: new Date('2026-11-02T10:00:00Z') });
}

describe('Firestore REST values as the copy keeps them', () => {
  it('reads every kind, with the copy\'s tags for times, references, places and bytes', () => {
    expect(restToPlain({
      mapValue: {
        fields: {
          s: { stringValue: 'x' }, i: { integerValue: '42' }, d: { doubleValue: 1.5 }, b: { booleanValue: true }, n: { nullValue: null },
          t: { timestampValue: '2026-11-16T10:00:00.123456789Z' },
          r: { referenceValue: `${DB}/documents/sets/s1` },
          g: { geoPointValue: { latitude: 47.5, longitude: 19.04 } },
          y: { bytesValue: 'AAEC' },
          a: { arrayValue: { values: [{ integerValue: '1' }, { mapValue: {} }] } },
          e: { arrayValue: {} },
        },
      },
    })).toEqual({
      s: 'x', i: 42, d: 1.5, b: true, n: null,
      t: { $ts: [Date.parse('2026-11-16T10:00:00Z') / 1000, 123456789] },
      r: { $ref: 'sets/s1' },
      g: { $geo: [47.5, 19.04] },
      y: { $bytes: 'AAEC' },
      a: [1, {}],
      e: [],
    });
  });

  it('says so for a kind it does not know rather than leave the value out', () => {
    expect(() => restToPlain({ vectorValue: { values: [1] } })).toThrow(/cannot read \(vectorValue\)/);
  });

  it('keeps a time to the nanosecond both ways', () => {
    const parts = timestampParts('2026-11-16T10:00:00.000000123Z');
    expect(parts).toEqual([Date.parse('2026-11-16T10:00:00Z') / 1000, 123]);
    expect(timestampText(parts)).toBe('2026-11-16T10:00:00.000000123Z');
    expect(timestampParts('2026-11-16T11:00:00+01:00')).toEqual([Date.parse('2026-11-16T10:00:00Z') / 1000, 0]);
  });
});

describe('the REST reader', () => {
  let f: FakeFirestoreRest;
  beforeEach(() => {
    f = new FakeFirestoreRest();
    account(f, 3, 5);
  });
  const reader = (pageSize = 300) => firestoreReader({ projectId: PROJECT, token, fetch: f.fetch, pageSize });

  it('gets a document, and null for one that does not exist', async () => {
    const r = reader();
    expect(await r.get(`userSettings/${UID}`)).toMatchObject({ priceSources: [{ id: 'bricklink', enabled: true }] });
    expect(await r.get(`users/${UID}`)).toBeNull();
    expect(r.reads).toBe(2);
    expect(f.requests.every((q) => q.auth === `Bearer ${TOKEN}`)).toBe(true);
  });

  it('lists a collection page by page', async () => {
    const r = reader(2);
    const rows = await r.list('sets/s1/priceHistory');
    expect(rows.map((d) => d.id)).toEqual(['r1', 'r2', 'r3', 'r4', 'r5']);
    expect(f.requests).toHaveLength(3);
    expect(r.reads).toBe(5);
  });

  it('queries with equality filters and pages by the name, never reading another account\'s documents', async () => {
    const r = reader(2);
    const sets = await r.query('sets', { where: { userId: UID } });
    expect(sets.map((d) => d.path)).toEqual(['sets/s1', 'sets/s2', 'sets/s3']);
    const first = f.requests[0]!.body as { structuredQuery: Record<string, unknown> };
    expect(first.structuredQuery).toEqual({
      from: [{ collectionId: 'sets' }],
      where: { fieldFilter: { field: { fieldPath: 'userId' }, op: 'EQUAL', value: { stringValue: UID } } },
      orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
      limit: 2,
    });
    expect((f.requests[1]!.body as { structuredQuery: { startAt: unknown } }).structuredQuery.startAt).toEqual({ values: [{ referenceValue: `${DB}/documents/sets/s2` }], before: false });
    await r.query('sets', { where: { userId: UID, status: 'planned' } });
    expect((f.requests.at(-1)!.body as { structuredQuery: { where: { compositeFilter: { op: string; filters: unknown[] } } } }).structuredQuery.where.compositeFilter).toMatchObject({ op: 'AND', filters: [{}, {}] });
  });

  it('reads only the rows after a time, ordered by it first, in a subcollection', async () => {
    const r = reader(1);
    const rows = await r.query('sets/s2/priceHistory', { after: { field: 'createdAt', ts: timestampParts('2026-11-03T04:00:00.000001Z') } });
    expect(rows.map((d) => d.id)).toEqual(['r4', 'r5']);
    expect(f.requests[0]!.url).toMatch(/\/documents\/sets\/s2:runQuery$/);
    expect((f.requests[0]!.body as { structuredQuery: { orderBy: Array<{ field: { fieldPath: string } }> } }).structuredQuery.orderBy.map((o) => o.field.fieldPath)).toEqual(['createdAt', '__name__']);
  });

  it('counts a query that finds nothing as one read', async () => {
    const r = reader();
    expect(await r.query('sets', { where: { userId: 'nobody' } })).toEqual([]);
    expect(r.reads).toBe(1);
  });

  it('throws on a refusal or a missing database, in words that never carry the token', async () => {
    f.failWith = { status: 403, error: { status: 'PERMISSION_DENIED', message: 'Missing or insufficient permissions.' } };
    const err = await reader().get(`userSettings/${UID}`).catch((e: Error) => e);
    expect(String(err)).toMatch(/refused the read of userSettings\/.+ \(403 PERMISSION_DENIED: Missing or insufficient permissions\.\)/);
    expect(String(err)).not.toContain(TOKEN);
    f.failWith = null;
    const missing = firestoreReader({ projectId: 'other-project', token, fetch: f.fetch });
    await expect(missing.get(`userSettings/${UID}`)).rejects.toThrow(/404 NOT_FOUND: The database/);
  });

  describe('a 200 answer whose body cannot be read is an error, never an empty page', () => {
    const laterPage = /pageToken=/;
    for (const kind of ['not-json', 'reset'] as const) {
      const why = kind === 'not-json' ? 'not JSON' : 'the read broke off ECONNRESET';

      it(`list: a page that is ${kind} throws, naming what was read, and nothing of the answer`, async () => {
        f.unreadable = { url: /priceHistory/, kind };
        const message = await reader()
          .list('sets/s1/priceHistory')
          .then(() => 'did not throw', (e: unknown) => (e instanceof Error ? e.message : 'not an Error'));
        expect(message).toBe(`Firestore's answer to the read of sets/s1/priceHistory could not be read (200, ${why})`);
        expect(message).not.toMatch(/Bad gateway|documents/);
        expect(message).not.toContain(TOKEN);
      });

      it(`list: a later page that is ${kind} fails the whole read, with no partial list`, async () => {
        f.unreadable = { url: laterPage, kind };
        await expect(reader(2).list('sets/s1/priceHistory')).rejects.toThrow(/read of sets\/s1\/priceHistory could not be read \(200, /);
      });

      it(`query: a page that is ${kind} throws`, async () => {
        f.unreadable = { url: /:runQuery$/, kind };
        await expect(reader().query('sets', { where: { userId: UID } })).rejects.toThrow(`read of sets could not be read (200, ${why})`);
        f.unreadable = { url: /:runQuery$/, kind };
        await expect(reader(2).query('sets/s1/priceHistory', { after: { field: 'createdAt', ts: [0, 0] } })).rejects.toThrow(/could not be read \(200, /);
      });

      it(`get: a document that is ${kind} throws`, async () => {
        f.unreadable = { url: /userSettings/, kind };
        await expect(reader().get(`userSettings/${UID}`)).rejects.toThrow(`read of userSettings/${UID} could not be read (200, ${why})`);
      });
    }

    it('only a document\'s own 404 NOT_FOUND is "no document": the same on a list or query, or without Firestore\'s body, is an error', async () => {
      expect(await reader().get(`users/${UID}`)).toBeNull();
      // a proxy's 404 page for a document is not Firestore saying the document is missing
      f.unreadable = { url: /users\//, kind: 'not-json', status: 404 };
      await expect(reader().get(`users/${UID}`)).rejects.toThrow(/refused the read of users\/.+ \(404\)/);
      f.unreadable = null;
      f.failWith = { status: 404, error: { status: 'NOT_FOUND', message: 'Document not found.' } };
      await expect(reader().list('sets')).rejects.toThrow(/refused the read of sets \(404 NOT_FOUND/);
      await expect(reader().query('sets', { where: { userId: UID } })).rejects.toThrow(/refused the read of sets \(404 NOT_FOUND/);
      expect(await reader().get(`users/${UID}`)).toBeNull();
    });

    it('a 200 that is JSON of the wrong shape is an error too', async () => {
      const answering = (text: string) => firestoreReader({ projectId: PROJECT, token, fetch: () => Promise.resolve(new Response(text, { status: 200 })) });
      await expect(answering('[]').list('sets')).rejects.toThrow(/read of sets is not in the shape/);
      await expect(answering('{}').query('sets', { where: { userId: UID } })).rejects.toThrow(/read of sets is not in the shape/);
      await expect(answering('[]').get(`userSettings/${UID}`)).rejects.toThrow(/is not in the shape/);
      await expect(answering('null').list('sets')).rejects.toThrow(/is not in the shape/);
    });
  });
});

describe('the account\'s copy', () => {
  let f: FakeFirestoreRest;
  beforeEach(() => {
    f = new FakeFirestoreRest();
    account(f);
  });
  const reader = () => firestoreReader({ projectId: PROJECT, token, fetch: f.fetch });

  it('holds the account\'s documents and their subcollections, in desktop-kit/sync\'s format', async () => {
    const { copy, pending } = await readCopyRest(reader(), fullSpec(), { now: new Date('2026-11-16T05:00:00Z') });
    expect(isSyncCopy(copy)).toBe(true);
    expect(copy.source).toEqual({ ...STORE, uid: UID });
    expect(Object.keys(copy.collections).sort()).toEqual([
      'registries', 'registries/reg1/reservations', 'sets', 'sets/s1/priceHistory', 'sets/s2/priceHistory', 'userSettings', 'users',
    ]);
    expect(Object.keys(copy.collections.sets!)).toEqual(['s1', 's2']);
    expect(copy.collections.users).toEqual({});
    expect(copy.collections['sets/s1/priceHistory']!.r2).toMatchObject({ date: '2026-11-02', bricklinkPriceHuf: 10002 });
    expect(copy.collections['registries/reg1/reservations']!['10491']).toMatchObject({ reservedBy: 'Anna', createdAt: { $ts: [Date.parse('2026-11-02T10:00:00Z') / 1000, 0] } });
    expect(pending).toEqual([]);
  });

  it('reads only the new price rows the next time, and a new set\'s history whole', async () => {
    const first = await readCopyRest(reader(), fullSpec());
    f.put('sets/s1/priceHistory/r9', { date: '2026-11-16', bricklinkPriceHuf: 9000, createdAt: { ts: '2026-11-16T04:00:00.5Z' } });
    f.put('sets/s3', { userId: UID, setNumber: '10493', status: 'planned' });
    f.put('sets/s3/priceHistory/x1', { date: '2026-11-15', createdAt: { ts: '2026-11-15T04:00:00Z' } });
    f.requests.length = 0;
    const r = reader();
    const next = await readCopyRest(r, fullSpec(), { previous: first.copy });
    expect(Object.keys(next.copy.collections['sets/s1/priceHistory']!).sort()).toEqual(['r1', 'r2', 'r3', 'r9']);
    expect(Object.keys(next.copy.collections['sets/s3/priceHistory']!)).toEqual(['x1']);
    const asked = f.requests.map((q) => q.url.replace(/^.*\/documents/, ''));
    expect(asked.filter((u) => u.includes('priceHistory'))).toEqual(['/sets/s3/priceHistory?pageSize=300']);
    expect(asked.filter((u) => u.startsWith('/sets/s1:runQuery') || u.startsWith('/sets/s2:runQuery'))).toHaveLength(2);
    // 2 settings and users, 3 sets, 1 new row and 1 for the empty s2 query, s3's row, the registry and its reservation
    expect(next.reads).toBe(2 + 3 + 1 + 1 + 1 + 1 + 1);
    // a deleted set's history leaves the copy with it
    f.delete('sets/s2');
    const after = await readCopyRest(reader(), fullSpec(), { previous: next.copy });
    expect(after.copy.collections['sets/s2/priceHistory']).toBeUndefined();
  });

  it('stops starting first reads when the budget is spent: the rest wait, a copied one stands in', async () => {
    const first = await readCopyRest(reader(), fullSpec(), { budget: 1 });
    expect(Object.keys(first.copy.collections)).toContain('sets/s1/priceHistory');
    expect(first.pending).toEqual(['sets/s2/priceHistory', 'registries/reg1/reservations']);
    const second = await readCopyRest(reader(), fullSpec(), { previous: first.copy, budget: 1 });
    expect(second.copy.collections['sets/s1/priceHistory']).toEqual(first.copy.collections['sets/s1/priceHistory']);
    expect(second.pending).toEqual(['sets/s2/priceHistory', 'registries/reg1/reservations']);
    const third = await readCopyRest(reader(), fullSpec(), { previous: second.copy });
    expect(third.pending).toEqual([]);
    expect(Object.keys(third.copy.collections['sets/s2/priceHistory']!)).toHaveLength(3);
  });

  it('ignores a last copy of another account or project', async () => {
    const first = await readCopyRest(reader(), fullSpec());
    const theirs: SyncCopy = { ...first.copy, source: { ...STORE, uid: OTHER } };
    f.requests.length = 0;
    await readCopyRest(reader(), fullSpec(), { previous: theirs });
    expect(f.requests.filter((q) => q.url.includes('priceHistory?'))).toHaveLength(2);
  });
});

describe('the daily backup on this PC', () => {
  let dataDir: string;
  let root: string;
  let f: FakeFirestoreRest;
  let clock: Date;
  let job: ((signal: AbortSignal) => unknown) | undefined;
  let log: ReturnType<typeof memoryLogger>;

  beforeEach(() => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dk-service-backup-'));
    dataDir = path.join(tmp, 'data', 'lt-backup');
    root = path.join(tmp, 'backups');
    f = new FakeFirestoreRest();
    account(f);
    clock = new Date(2026, 10, 16, 4, 0);
    job = undefined;
    log = memoryLogger();
  });
  afterEach(() => fs.rmSync(path.dirname(path.dirname(dataDir)), { recursive: true, force: true }));

  const signal = new AbortController().signal;
  const start = (over: Partial<ServiceBackupOptions> = {}) =>
    startServiceBackup(
      { dataDir, log, signal, every: (_ms, j) => { job = j; } },
      { firestore: { projectId: PROJECT, token }, account: () => UID, spec, root, fetch: f.fetch, now: () => clock, ...over },
    );
  const tick = async () => { await job!(signal); };
  const at = (day: number, h = 5, m = 10) => { clock = new Date(2026, 10, day, h, m); };
  const folder = () => path.join(root, `${PROJECT}~default`, UID);
  const state = () => JSON.parse(fs.readFileSync(path.join(folder(), 'state.json'), 'utf8')) as SyncCopy;
  const daily = () => fs.readdirSync(path.join(folder(), 'backup')).filter((n) => n.endsWith('.bak')).sort();

  it('backs the account up once a day at or after its time, into the desktop\'s layout', async () => {
    const b = start();
    await tick();
    expect(fs.existsSync(folder())).toBe(false);
    at(16);
    await tick();
    expect(state().collections.sets).toHaveProperty('s1');
    expect(b.status()).toMatchObject({ configured: true, store: `${PROJECT}~default`, account: UID, kept: 7, at: '05:00', lastDone: { outcome: 'done' } });
    const requests = f.requests.length;
    at(16, 22);
    await tick();
    expect(f.requests).toHaveLength(requests);
  });

  it('keeps one file a day, the newest 7, beside the newest copy', async () => {
    const b = start();
    for (let day = 16; day <= 25; day++) {
      at(day);
      f.put(`sets/day${day}`, { userId: UID, setNumber: `7${day}`, status: 'planned' });
      await tick();
    }
    expect(daily()).toEqual(['19', '20', '21', '22', '23', '24', '25'].map((d) => `state-2026-11-${d}.bak`));
    // a day's file is the copy as the day began: the day before's
    const bak = JSON.parse(fs.readFileSync(path.join(folder(), 'backup', 'state-2026-11-25.bak'), 'utf8')) as SyncCopy;
    expect(bak.collections.sets).toHaveProperty('day24');
    expect(bak.collections.sets).not.toHaveProperty('day25');
    expect(state().collections.sets).toHaveProperty('day25');
    expect(b.status().lastBackupDay).toBe('2026-11-25');
    expect((await b.files()).map((e) => e.kind)).toEqual(['current', ...Array(7).fill('daily')]);
  });

  it('says when Firestore is not set up or no account is named, and asks again only after a while', async () => {
    const off = start({ firestore: null });
    at(16);
    await tick();
    expect(off.status()).toMatchObject({ configured: false, lastRun: { outcome: 'skipped', note: BACKUP_NOT_SET_UP }, lastDone: null });
    let asked = 0;
    const none = start({ account: () => { asked++; return null; }, noAccount: 'Set BRICK_TRACKER_UID' });
    await tick();
    expect(none.status().lastRun).toMatchObject({ outcome: 'skipped', note: 'Set BRICK_TRACKER_UID' });
    at(16, 5, 20);
    await tick();
    expect(asked).toBe(1);
    at(16, 5, 41);
    await tick();
    expect(asked).toBe(2);
  });

  it('tries a failed run again after retryMs, and its note never carries the token', async () => {
    const b = start();
    at(16);
    f.failWith = { status: 503, error: { status: 'UNAVAILABLE', message: 'The service is currently unavailable.' } };
    await tick();
    expect(b.status().lastRun).toMatchObject({ outcome: 'failed' });
    expect(JSON.stringify(b.status())).not.toContain(TOKEN);
    expect(log.lines.join('\n')).not.toContain(TOKEN);
    f.failWith = null;
    at(16, 5, 30);
    await tick();
    expect(b.status().lastRun!.outcome).toBe('failed');
    at(16, 5, 41);
    await tick();
    expect(b.status().lastRun!.outcome).toBe('done');
  });

  it('fails a run whose answer cannot be read, and leaves the earlier copy and the daily files as they were', async () => {
    const b = start();
    at(16);
    await tick();
    at(17);
    await tick();
    const backupFolder = path.join(folder(), 'backup');
    const stateText = () => fs.readFileSync(path.join(folder(), 'state.json'), 'utf8');
    const before = { state: stateText(), files: fs.readdirSync(backupFolder).sort(), daily: daily() };
    expect(before.daily).toEqual(['state-2026-11-17.bak']);
    f.put('sets/s9', { userId: UID, setNumber: '10499', status: 'planned' });

    // a history read, a collection read and the query for the sets: each answers 200 with a body that cannot be read
    const breaks: Array<NonNullable<FakeFirestoreRest['unreadable']>> = [
      { url: /sets\/s\d:runQuery$/, kind: 'reset' },
      { url: /reservations\?/, kind: 'not-json' },
      { url: /documents:runQuery$/, kind: 'not-json' },
    ];
    let day = 18;
    for (const broken of breaks) {
      f.unreadable = broken;
      at(day++);
      await tick();
      await b.idle();
      expect(b.status().lastRun).toMatchObject({ outcome: 'failed' });
      expect(b.status().lastRun!.note).toMatch(/Firestore's answer to the read of .+ could not be read \(200, (not JSON|the read broke off ECONNRESET)\)/);
      expect(stateText()).toBe(before.state);
      expect(fs.readdirSync(backupFolder).sort()).toEqual(before.files);
      expect(daily()).toEqual(before.daily);
      expect(b.status().lastDone).toMatchObject({ outcome: 'done' });
      expect(b.status().lastBackupDay).toBe('2026-11-17');
    }
    expect(JSON.stringify(b.status())).not.toContain(TOKEN);
    expect(log.lines.join('\n')).not.toContain(TOKEN);
    expect(log.lines.filter((l) => l.includes('the backup failed'))).toHaveLength(3);

    // once the answers can be read, the next run is whole and rolls the files on as usual
    f.unreadable = null;
    at(day);
    await tick();
    await b.idle();
    expect(b.status().lastRun).toMatchObject({ outcome: 'done' });
    expect(state().collections.sets).toHaveProperty('s9');
    expect(daily()).toContain(`state-2026-11-${day}.bak`);
  });

  it('keeps the copy before a mass drop for good, and goes on with the new one', async () => {
    for (let s = 3; s <= 8; s++) f.put(`sets/s${s}`, { userId: UID, setNumber: `1049${s}`, status: 'planned' });
    const b = start();
    at(16);
    await tick();
    for (let s = 2; s <= 8; s++) f.delete(`sets/s${s}`);
    at(17);
    await tick();
    const kept = b.status().lastDone!.keptBeforeDrop!;
    expect(kept).toMatch(/^backup\/before-drop-\d{8}-\d{6}\.json$/);
    expect(Object.keys((JSON.parse(fs.readFileSync(path.join(folder(), kept), 'utf8')) as SyncCopy).collections.sets!)).toHaveLength(8);
    expect(Object.keys(state().collections.sets!)).toEqual(['s1']);
    expect(log.lines.some((l) => l.includes('dropped'))).toBe(true);
  });

  it('keeps the copy before a mass drop in a collection the spec reads whole by its nested path', async () => {
    const entries = `users/${UID}/entries`;
    for (let e = 1; e <= 8; e++) f.put(`${entries}/e${e}`, { text: `entry ${e}` });
    const b = start({ spec: (uid) => ({ collections: [`users/${uid}/entries`] }) });
    at(16);
    await tick();
    expect(Object.keys(state().collections[entries])).toHaveLength(8);
    for (let e = 2; e <= 8; e++) f.delete(`${entries}/e${e}`);
    at(17);
    await tick();
    const kept = b.status().lastDone!.keptBeforeDrop!;
    expect(kept).toMatch(/^backup\/before-drop-/);
    expect(Object.keys((JSON.parse(fs.readFileSync(path.join(folder(), kept), 'utf8')) as SyncCopy).collections[entries])).toHaveLength(8);
    expect(Object.keys(state().collections[entries])).toEqual(['e1']);
  });

  it('keeps the copy before a mass drop of the account\'s own documents a large price history hides from the writer\'s count', async () => {
    for (let s = 3; s <= 8; s++) f.put(`sets/s${s}`, { userId: UID, setNumber: `1049${s}`, status: 'planned' });
    for (let r = 4; r <= 150; r++) f.put(`sets/s1/priceHistory/r${r}`, { date: '2026-11-10', createdAt: { ts: '2026-11-10T04:00:00Z' } });
    const b = start();
    at(16);
    await tick();
    expect(Object.keys(state().collections.sets)).toHaveLength(8);
    // 6 of the 8 sets leave: a mass drop of the own documents, but about 6 of 160 documents, under the writer's own threshold
    for (let s = 3; s <= 8; s++) f.delete(`sets/s${s}`);
    at(17);
    await tick();
    const kept = b.status().lastDone!.keptBeforeDrop!;
    expect(kept).toMatch(/^backup\/before-drop-\d{8}-\d{6}\.json$/);
    expect(Object.keys((JSON.parse(fs.readFileSync(path.join(folder(), kept), 'utf8')) as SyncCopy).collections.sets)).toHaveLength(8);
    expect(Object.keys(state().collections.sets)).toEqual(['s1', 's2']);
    expect(log.lines.some((l) => l.includes('dropped 6 of'))).toBe(true);
  });

  it('counts only the account\'s own documents for that: a set leaving with its history is no mass drop', async () => {
    for (let r = 4; r <= 30; r++) f.put(`sets/s2/priceHistory/r${r}`, { date: '2026-11-10', createdAt: { ts: '2026-11-10T04:00:00Z' } });
    const b = start();
    at(16);
    await tick();
    f.delete('sets/s2');
    at(17);
    await tick();
    expect(b.status().lastDone).toMatchObject({ outcome: 'done' });
    expect(b.status().lastDone!.keptBeforeDrop).toBeUndefined();
    expect(state().collections['sets/s2/priceHistory']).toBeUndefined();
  });

  it('answers its routes: the status, a run now (one at a time) and the files', async () => {
    const b = start();
    const call = (method: string, url: string) =>
      new Promise<{ status: number; body: unknown }>((resolve) => {
        const res = {
          writeHead(status: number) { this.status = status; },
          end(text: string) { resolve({ status: this.status, body: JSON.parse(text) }); },
          status: 0,
        };
        b.http({ method, url } as http.IncomingMessage, res as unknown as http.ServerResponse, () => resolve({ status: 404, body: null }));
      });
    expect(await call('GET', '/status')).toMatchObject({ status: 200, body: { configured: true, running: false } });
    const first = await call('POST', '/run');
    const second = await call('POST', '/run');
    expect([first.status, second.status]).toEqual([202, 409]);
    await b.idle();
    expect((await call('GET', '/files')).body).toMatchObject([{ name: 'state.json', kind: 'current' }]);
    expect((await call('GET', '/other')).status).toBe(404);
  });

  it('keeps the backups out of any repository', () => {
    expect(() => assertBackupRoot(path.join(process.cwd(), 'backups'))).toThrow(/inside the repository/);
    expect(() => assertBackupRoot('backups')).toThrow(/absolute path/);
    expect(() => start({ root: path.join(process.cwd(), 'backups') })).toThrow(/inside the repository/);
  });

  it('finds the app\'s Firestore in the shared lease\'s settings, and nothing with a solo lease', () => {
    const home = path.dirname(path.dirname(dataDir));
    const write = (lease: unknown) => fs.writeFileSync(path.join(home, 'service.json'), JSON.stringify({ machine: { id: 'm1', name: 'laptop' }, lease }));
    expect(leaseFirestoreOf({ app: 'lego-tracker', dataDir })).toBeNull();
    fs.writeFileSync(path.join(home, 'service.json'), '{"lease":"solo"}');
    expect(leaseFirestoreOf({ app: 'lego-tracker', dataDir })).toBeNull();
    write('solo');
    expect(leaseFirestoreOf({ app: 'lego-tracker', dataDir })).toBeNull();
    write({ firestore: { preferred: false, apps: { 'lego-tracker': { projectId: PROJECT, keyFile: path.join(home, 'key.json'), databaseId: 'bricks-db' } } } });
    expect(leaseFirestoreOf({ app: 'lego-tracker', dataDir })).toMatchObject({ projectId: PROJECT, databaseId: 'bricks-db' });
    expect(leaseFirestoreOf({ app: 'smakmal', dataDir })).toBeNull();
  });

  describe('the key from an environment variable the user sets', () => {
    const VAR = 'LT_TEST_FIRESTORE_KEY_FILE';
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
    const home = () => path.dirname(path.dirname(dataDir));
    const emailOf = (who: string) => `${who}@made-up.iam.gserviceaccount.com`;
    /** A service account key made up for the test (a key pair made at run time, for no account). */
    const writeKey = (name: string, who: string, over: Record<string, unknown> = {}) => {
      const file = path.join(home(), name);
      fs.writeFileSync(file, JSON.stringify({ type: 'service_account', project_id: 'key-project', private_key: privateKey, client_email: emailOf(who), ...over }));
      return file;
    };
    const lease = (keyFile: string) =>
      fs.writeFileSync(path.join(home(), 'service.json'), JSON.stringify({ machine: { id: 'm1', name: 'laptop' }, lease: { firestore: { preferred: false, apps: { 'lego-tracker': { projectId: PROJECT, keyFile, databaseId: 'bricks-db' } } } } }));
    /** A token endpoint that names the account whose key signed the request. */
    const signIn = (status = 200) => {
      const calls: string[] = [];
      const fetch = ((_input: string | URL | Request, init?: RequestInit) => {
        const assertion = new URLSearchParams(typeof init?.body === 'string' ? init.body : '').get('assertion') ?? '';
        const claims = JSON.parse(Buffer.from(assertion.split('.')[1] ?? '', 'base64url').toString()) as { iss: string };
        calls.push(claims.iss);
        const body = status === 200 ? { access_token: `tok-${claims.iss}`, expires_in: 3600 } : { error: 'invalid_grant', error_description: 'Invalid JWT Signature.' };
        return Promise.resolve(new Response(JSON.stringify(body), { status }));
      }) as typeof globalThis.fetch;
      return { fetch, calls };
    };
    const ctx = () => ({ app: 'lego-tracker', dataDir });

    it('signs in with the key file the variable names, whatever key the lease has', async () => {
      lease(writeKey('lease-key.json', 'lease'));
      const mine = writeKey('mine.json', 'mine');
      const { fetch, calls } = signIn();
      const got = leaseFirestoreOf(ctx(), { keyFileVariable: VAR, env: { [VAR]: mine }, fetch });
      // the lease still names the project and database; the key is the user's
      expect(got).toMatchObject({ projectId: PROJECT, databaseId: 'bricks-db' });
      expect(await got!.token()).toBe(`tok-${emailOf('mine')}`);
      expect(calls).toEqual([emailOf('mine')]);
    });

    it('works with no lease at all: the project is the key\'s own, the database the default one', async () => {
      const mine = writeKey('mine.json', 'mine');
      const { fetch } = signIn();
      const got = leaseFirestoreOf(ctx(), { keyFileVariable: VAR, env: { [VAR]: `  ${mine}  ` }, fetch });
      expect(got).toMatchObject({ projectId: 'key-project', databaseId: '(default)' });
      expect(await got!.token()).toBe(`tok-${emailOf('mine')}`);
      // a solo lease has no apps either
      fs.writeFileSync(path.join(home(), 'service.json'), JSON.stringify({ lease: 'solo' }));
      expect(leaseFirestoreOf(ctx(), { keyFileVariable: VAR, env: { [VAR]: mine }, fetch })).toMatchObject({ projectId: 'key-project' });
    });

    it('is null with no lease entry and a key file that cannot be read or names no project', () => {
      const env = (file: string) => ({ [VAR]: file });
      expect(leaseFirestoreOf(ctx(), { keyFileVariable: VAR, env: env(path.join(home(), 'gone.json')) })).toBeNull();
      fs.writeFileSync(path.join(home(), 'notjson.json'), 'not json');
      expect(leaseFirestoreOf(ctx(), { keyFileVariable: VAR, env: env(path.join(home(), 'notjson.json')) })).toBeNull();
      expect(leaseFirestoreOf(ctx(), { keyFileVariable: VAR, env: env(writeKey('noproject.json', 'x', { project_id: undefined })) })).toBeNull();
      expect(leaseFirestoreOf(ctx(), { keyFileVariable: VAR, env: env('relative/key.json') })).toBeNull();
    });

    it('uses the lease\'s key file only while the variable is not set (or is empty)', async () => {
      lease(writeKey('lease-key.json', 'lease'));
      const { fetch } = signIn();
      for (const env of [{}, { [VAR]: undefined }, { [VAR]: '' }, { [VAR]: '   ' }, { OTHER_VARIABLE: writeKey('mine.json', 'mine') }]) {
        const got = leaseFirestoreOf(ctx(), { keyFileVariable: VAR, env, fetch });
        expect(await got!.token()).toBe(`tok-${emailOf('lease')}`);
      }
      // and with no variable named at all, as before
      expect(await leaseFirestoreOf(ctx(), { fetch })!.token()).toBe(`tok-${emailOf('lease')}`);
    });

    it('names the variable in a sign-in failure, never the key or its path', async () => {
      lease(writeKey('lease-key.json', 'lease'));
      const mine = writeKey('mine.json', 'mine');
      const refused = await leaseFirestoreOf(ctx(), { keyFileVariable: VAR, env: { [VAR]: mine }, fetch: signIn(400).fetch })!.token().catch((e: Error) => e);
      expect(String(refused)).toBe(`Error: ${VAR}: Google refused the service account's sign-in (400 invalid_grant: Invalid JWT Signature.)`);
      const gone = path.join(home(), 'gone.json');
      const unreadable = await leaseFirestoreOf(ctx(), { keyFileVariable: VAR, env: { [VAR]: gone }, fetch: signIn().fetch })!.token().catch((e: Error) => e);
      expect(String(unreadable)).toBe(`Error: ${VAR}: the key file could not be read (ENOENT)`);
      for (const text of [String(refused), String(unreadable)]) {
        expect(text).not.toContain('PRIVATE KEY');
        expect(text).not.toContain(home());
      }
    });

    it('a backup run with the variable\'s key reads Firestore as that account, and a refusal names the variable', async () => {
      const mine = writeKey('mine.json', 'mine', { project_id: PROJECT });
      const { fetch: tokenFetch, calls } = signIn();
      const env = { [VAR]: mine };
      const firestore = leaseFirestoreOf(ctx(), { keyFileVariable: VAR, env, fetch: tokenFetch })!;
      const b = start({ firestore });
      at(16);
      await tick();
      await b.idle();
      expect(b.status().lastRun).toMatchObject({ outcome: 'done' });
      expect(calls).toEqual([emailOf('mine')]);
      expect(f.requests.every((q) => q.auth === `Bearer tok-${emailOf('mine')}`)).toBe(true);

      const refused = leaseFirestoreOf(ctx(), { keyFileVariable: VAR, env, fetch: signIn(400).fetch })!;
      const c = start({ firestore: refused });
      at(17);
      await tick();
      await c.idle();
      expect(c.status().lastRun).toMatchObject({ outcome: 'failed' });
      expect(c.status().lastRun!.note).toContain(`${VAR}: Google refused`);
    });
  });
});
