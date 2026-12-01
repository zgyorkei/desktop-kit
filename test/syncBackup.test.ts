import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BACKUP_CHANNELS, BackupFeed, backupBridge, isFirebaseUid, type SyncCopy } from '../src/sync/index.ts';
import { BackupWriter, handleBackupIpc, massDrop } from '../src/sync/desktop/index.ts';

// The local backup on each PC: keyed by store and account, AccountStore's rules underneath, the mass-delete hold, the
// named copies kept for good, and the IPC the page reaches it by.
const UID = '112233445566778899';
const STORE = { projectId: 'gen-lang-client-0703223976', databaseId: 'ai-studio-3518b938' };
const copyOf = (n: number, over: Partial<SyncCopy> = {}): SyncCopy => ({
  format: 'desktop-kit/sync-copy',
  version: 1,
  source: { ...STORE, uid: UID },
  takenAt: '2026-11-16T10:00:00.000Z',
  collections: { [`kitchens/k1/items`]: Object.fromEntries(Array.from({ length: n }, (_, i) => [`i${i}`, { name: `item ${i}` }])) },
  ...over,
});

let root: string;
const warned: string[] = [];
const writer = (store = STORE) => new BackupWriter({ root, store, persistDebounceMs: 5, now: () => new Date('2026-11-16T12:00:00'), warn: (m) => warned.push(m) });
const stateFile = (store = STORE) => path.join(root, `${store.projectId}~${store.databaseId}`, UID, 'state.json');

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dk-backup-'));
  warned.length = 0;
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('the backup on this PC', () => {
  it('keeps the copy in a folder per store and account', async () => {
    const w = writer();
    await w.open(UID);
    expect(w.put(copyOf(5)).error).toBeNull();
    await w.flush();
    expect((JSON.parse(fs.readFileSync(stateFile(), 'utf8')) as SyncCopy).collections['kitchens/k1/items'].i4).toEqual({ name: 'item 4' });
    expect(w.status()).toMatchObject({ store: 'gen-lang-client-0703223976~ai-studio-3518b938', account: UID, count: 5, held: null });
  });

  it('refuses a copy from another database, another account, or not a copy at all', async () => {
    const w = writer();
    await w.open(UID);
    w.put(copyOf(5));
    expect(w.put(copyOf(1, { source: { ...STORE, databaseId: 'ai-studio-8873ad8d', uid: UID } })).error).toMatch('another Firebase project or database');
    expect(w.put(copyOf(1, { source: { ...STORE, uid: '999' } })).error).toMatch('another account');
    expect(w.put({ hello: 1 }).error).toMatch('not one this app made');
    await w.flush();
    expect(w.status().count).toBe(5);
  });

  it('holds a copy that drops many documents until the user confirms, and an emptied account too', async () => {
    const w = writer();
    await w.open(UID);
    w.put(copyOf(40));
    await w.flush();
    expect(w.put(copyOf(36)).held).toBeNull(); // 4 of 40: within max(3, 10%)
    const held = w.put(copyOf(10)).held;
    expect(held).toMatchObject({ removed: 26, total: 36, incoming: 10 });
    await w.flush();
    expect(w.status().count).toBe(36);
    expect(w.dropHeld().held).toBeNull();
    w.put(copyOf(10));
    expect(w.confirmHeld().count).toBe(10);
    await w.flush();
    expect(w.put(copyOf(0)).held).toMatchObject({ removed: 10, incoming: 0 });
    w.confirmHeld();
    await w.flush();
    expect((JSON.parse(fs.readFileSync(stateFile(), 'utf8')) as SyncCopy).collections['kitchens/k1/items']).toEqual({});
  });

  it('holds an empty copy over a small backup instead of refusing it with no way to confirm', () => {
    expect(massDrop(copyOf(2), copyOf(0)).hold).toBe(true);
    expect(massDrop(copyOf(2), copyOf(1)).hold).toBe(false);
    expect(massDrop(copyOf(0), copyOf(0)).hold).toBe(false);
  });

  it('keeps named copies for good, lists every copy with its count, and reads only those', async () => {
    const w = writer();
    await w.open(UID);
    w.put(copyOf(3));
    await w.flush();
    const name = await w.saveNamed('restore', copyOf(7));
    expect(name).toMatch(/^backup\/before-restore-20261116-\d{6}\.json$/);
    await expect(w.saveNamed('../x', copyOf(1))).rejects.toThrow('label');
    const list = await w.list();
    expect(list.map((e) => [e.kind, e.count])).toEqual([
      ['current', 3],
      ['named', 7],
    ]);
    expect((await w.read(name))?.collections['kitchens/k1/items']).toBeDefined();
    expect(await w.read('../../secret.json')).toBeNull();
    expect(await w.read('backup/state-..bak')).toBeNull();
  });

  it('answers the page over IPC, through the bridge the preload exposes', async () => {
    const w = writer();
    await w.open(UID);
    const handlers = new Map<string, (e: unknown, ...a: unknown[]) => unknown>();
    handleBackupIpc({ handle: (c, fn) => void handlers.set(c, fn) }, w);
    expect([...handlers.keys()].sort()).toEqual(Object.values(BACKUP_CHANNELS).sort());
    const bridge = backupBridge((c, ...a) => Promise.resolve(handlers.get(c)!({}, ...a)));
    expect((await bridge.put(copyOf(2))).count).toBe(2);
    expect((await bridge.status()).account).toBe(UID);
  });

  it('keeps the page feed\'s copies when wired as the README shows, under the Firebase Auth uid', async () => {
    // Google sign-in's Firebase uid: 28 letters and digits, not the Google sub
    const FIREBASE_UID = 'Xq3vT9bLmZ0aKp7RsW2yHc5dNe1J';
    const w = writer();
    const handlers = new Map<string, (e: unknown, ...a: unknown[]) => unknown>();
    handleBackupIpc({ handle: (c, fn) => void handlers.set(c, fn) }, w);
    const bridge = backupBridge((c, ...a) => Promise.resolve(handlers.get(c)!({}, ...a)));
    // page: open this account's backup, then feed it from the listeners
    expect((await bridge.open(FIREBASE_UID)).account).toBe(FIREBASE_UID);
    const statuses: Array<{ error: string | null }> = [];
    const feed = new BackupFeed({
      source: { ...STORE, uid: FIREBASE_UID },
      collections: [`users/${FIREBASE_UID}/entries`],
      send: async (copy) => void statuses.push(await bridge.put(copy)),
      debounceMs: 60_000,
    });
    feed.collection(`users/${FIREBASE_UID}/entries`, { docs: [{ id: 'rent', data: () => ({ amount: 500 }) }], metadata: { fromCache: false } });
    await feed.flush();
    feed.stop();
    await w.flush();
    expect(statuses).toEqual([expect.objectContaining({ error: null, count: 1 })]);
    const file = path.join(root, `${STORE.projectId}~${STORE.databaseId}`, FIREBASE_UID, 'state.json');
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as { collections: Record<string, Record<string, unknown>> };
    expect(saved.collections[`users/${FIREBASE_UID}/entries`].rent).toEqual({ amount: 500 });
  });

  it('opens only an account id that is safe as a folder name', async () => {
    const w = writer();
    for (const bad of ['', '../x', 'a/b', 'a.b', 'CON', 'lpt1', 'x'.repeat(129), 42]) {
      expect(isFirebaseUid(bad), String(bad)).toBe(false);
      await expect(w.open(bad as string)).rejects.toThrow('Not a Firebase Auth uid');
    }
    expect(w.status().account).toBeNull();
  });
});
