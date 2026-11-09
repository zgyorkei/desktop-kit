import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AccountStore, type StoreChange } from '../src/store/index.ts';

// The account store (lego-tracker's desktop/src/store/localStore.test.ts, its generic cases): one folder per Google
// account, written after a quiet moment, the guard against an empty copy over a full one, yesterday backed up, changes
// coalesced, the write on quit. A toy app: a map of notes.
const SUB = '112233445566778899';
type Notes = { version: 1; notes: Record<string, string> };

let root: string;
let day: string;
const warned: string[] = [];
const store = () =>
  new AccountStore<Notes>({
    root,
    empty: () => ({ version: 1, notes: {} }),
    load: (raw) => ((raw as Notes | null)?.version === 1 ? (raw as Notes) : null),
    count: (s) => Object.keys(s.notes).length,
    noun: 'notes',
    now: () => new Date(`${day}T12:00:00`),
    warn: (m) => warned.push(m),
    persistDebounceMs: 20,
    changeCoalesceMs: 30,
  });
const put = (s: AccountStore<Notes>, notes: Record<string, string>) => s.commit({ state: { version: 1, notes }, changed: Object.keys(notes) });
const stateOnDisk = () => JSON.parse(fs.readFileSync(path.join(root, SUB, 'state.json'), 'utf8')) as Notes;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dk-store-'));
  day = '2026-11-04';
  warned.length = 0;
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('the account store', () => {
  it('refuses anything but a Google account id as the folder', async () => {
    for (const bad of ['../x', 'abc', '', '1/2']) await expect(store().open(bad)).rejects.toThrow('Not a Google account id');
  });

  it('keeps the state on disk after a quiet moment, and reads it back', async () => {
    const s = store();
    const opened: string[] = [];
    s.on('opened', (a: string) => opened.push(a));
    await s.open(SUB);
    put(s, { a: 'one', b: 'two' });
    await s.flush();
    expect(stateOnDisk().notes).toEqual({ a: 'one', b: 'two' });
    expect(opened).toEqual([SUB]);
    expect(s.accountDir()).toBe(path.join(root, SUB));
    const again = store();
    expect((await again.open(SUB)).count).toBe(2);
    expect(again.state.notes.b).toBe('two');
  });

  it('tells the page when the copy has been written, and when a write was refused', async () => {
    const s = store();
    await s.open(SUB);
    const statuses: StoreChange['status'][] = [];
    s.on('change', (c: StoreChange) => statuses.push(c.status));
    put(s, { a: 'one' });
    await s.flush();
    await wait(100);
    expect(statuses.at(-1)?.lastWrittenAt).toBe(new Date(`${day}T12:00:00`).toISOString());
    put(s, {});
    await s.flush();
    await wait(100);
    expect(statuses.at(-1)?.error).toBe('Did not replace the copy of 1 notes on this PC with an empty one.');
  });

  it('never writes an empty copy over a non-empty one by itself, and does when the user emptied it', async () => {
    const s = store();
    await s.open(SUB);
    put(s, { a: 'one', b: 'two' });
    await s.flush();
    put(s, {});
    await s.flush();
    expect(Object.keys(stateOnDisk().notes)).toEqual(['a', 'b']);
    expect(s.status().error).toMatch(/Did not replace the copy of 2 notes/);
    expect(warned.at(-1)).toMatch(/Did not replace/);
    s.commit({ state: { version: 1, notes: {} }, removed: ['a', 'b'] }, { emptied: true });
    await s.flush();
    expect(stateOnDisk().notes).toEqual({});
    expect(s.status().error).toBeNull();
  });

  it("backs yesterday's copy up before the day's first write", async () => {
    const s = store();
    await s.open(SUB);
    put(s, { a: 'one' });
    await s.flush();
    day = '2026-11-05';
    put(s, { a: 'one', b: 'two' });
    await s.flush();
    const bak = JSON.parse(fs.readFileSync(path.join(root, SUB, 'backup', 'state-2026-11-05.bak'), 'utf8')) as Notes;
    expect(Object.keys(bak.notes)).toEqual(['a']);
    expect(Object.keys(stateOnDisk().notes).sort()).toEqual(['a', 'b']);
    expect(s.status().lastBackupDay).toBe('2026-11-05');
  });

  it('tells the page about changes, coalesced', async () => {
    const s = store();
    await s.open(SUB);
    const events: StoreChange[] = [];
    s.on('change', (c: StoreChange) => events.push(c));
    put(s, { a: 'one' });
    put(s, { a: 'one', b: 'two' });
    await wait(10);
    s.commit({ state: { version: 1, notes: { b: 'two' } }, removed: ['a'] });
    await wait(80);
    expect(events[0]!.changed.sort()).toEqual(['a', 'b']);
    expect(events[0]!.removed).toEqual(['a']);
    expect(events[0]!.status.count).toBe(1);
  });

  it('writes what is pending synchronously as the app quits', async () => {
    const s = store();
    await s.open(SUB);
    put(s, { a: 'one' });
    s.flushSync();
    expect(Object.keys(stateOnDisk().notes)).toEqual(['a']);
  });

  it('keeps side files in the account folder, one task at a time, and sets a removed one aside', async () => {
    const s = store();
    await s.open(SUB);
    const order: number[] = [];
    await Promise.all([
      s.run(async () => { await wait(20); order.push(1); }),
      s.run(async () => { order.push(2); }),
    ]);
    expect(order).toEqual([1, 2]);
    await s.writeSide([{ id: 'h1' }], 'history', 'a.json');
    expect(await s.readSide('history', 'a.json')).toEqual([{ id: 'h1' }]);
    // a failed task does not stop the next
    await expect(s.run(async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(await s.run(async () => 'next')).toBe('next');
    expect(() => s.file('..', 'other', 'x.json')).toThrow('A side file must stay in the account folder');
    expect(() => s.file('..', `${SUB}-evil`, 'x.json')).toThrow('A side file must stay in the account folder');
    expect(await s.setAside('history', 'a.json')).toBe(true);
    expect(fs.existsSync(path.join(root, SUB, 'history', 'a.json'))).toBe(false);
    expect(fs.readdirSync(path.join(root, SUB, 'history', 'removed'))[0]).toMatch(/^a-\d+\.json$/);
    expect(await s.setAside('history', 'none.json')).toBe(false);
  });

  it('switches account, writing out the one open before', async () => {
    const s = store();
    await s.open(SUB);
    put(s, { a: 'one' });
    await s.open('998877665544332211');
    expect(stateOnDisk().notes).toEqual({ a: 'one' });
    expect(s.status()).toMatchObject({ account: '998877665544332211', count: 0 });
  });
});
