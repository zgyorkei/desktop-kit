import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DriveError, type DriveClient, type DriveFile } from '../src/drive/client.ts';
import type { MailboxRequest } from '../src/drive/bridge.ts';
import { decodeJson, decodeJsonGz, detailFile, encodeJson, opsFile, SNAPSHOT_FILE, STATUS_FILE, type MailboxSnapshotBase, type RejectedOp } from '../src/drive/layout.ts';
import { Inbox, MailboxState, Publisher, type BatchCheck, type MailboxSource, type PublisherEvents } from '../src/drive/desktop/index.ts';
import { AccountStore } from '../src/store/index.ts';

// The desktop's side of the mailbox (moved from lego-tracker's desktop/src/drive/drive.test.ts), against a toy app:
// notes on an AccountStore, each note's history a side file, and a validator and reducer of the app's own. Its options
// are lego-tracker's (detail files 'history-', the snapshot's 'history').
const SUB = '112233445566778899';
const ID = 'A'.repeat(20);
const PREFIX = 'history-';

type Note = { text: string; priority: string };
type Notes = { version: 1; notes: Record<string, Note> };
type Op = { type: 'update'; id: string; fields: Partial<Note> } | { type: 'refresh'; requestId: string; kind: string };
type Batch = { batchId: string; ops: Op[] };
type Payload = { notes: (Note & { id: string })[] };
type Snapshot = MailboxSnapshotBase & Payload & { history: Record<string, { rows: number; lastId: string | null }> };

/** The toy app's validator: a batch is an object with an id and ops; an update may change only text and priority. */
const validate: BatchCheck<Batch> = (raw) => {
  if (!raw || typeof raw !== 'object') return { error: 'A batch must be an object' };
  const b = raw as { batchId?: unknown; ops?: unknown };
  if (typeof b.batchId !== 'string' || !Array.isArray(b.ops)) return { error: 'A batch needs a batchId and ops' };
  const ops: Op[] = [];
  const rejected: RejectedOp[] = [];
  b.ops.forEach((op: Op, index) => {
    const bad = op.type === 'update' ? Object.keys(op.fields).filter((k) => k !== 'text' && k !== 'priority') : [];
    if (bad.length) rejected.push({ index, reason: `These fields cannot be changed: ${bad.join(', ')}` });
    else ops.push(op);
  });
  return { batch: { batchId: b.batchId, ops }, batchId: b.batchId, rejected };
};

/** The toy app's copy as the mailbox sees it. */
class NotesSource implements MailboxSource<Payload, Batch> {
  private readonly details = new EventEmitter();
  constructor(readonly store: AccountStore<Notes>) {}
  isOpen = () => this.store.isOpen();
  accountId = () => this.store.accountId();
  accountDir = () => this.store.accountDir();
  snapshot = (): Payload => ({ notes: Object.entries(this.store.state.notes).map(([id, n]) => ({ id, ...n })) });
  detailIds = () => Object.keys(this.store.state.notes);
  detail = async (id: string) => (await this.store.readSide<unknown[]>('history', `${id}.json`)) ?? [];
  async addHistory(id: string, row: { id: string; date: string }): Promise<void> {
    await this.store.run(async () => this.store.writeSide([...(await this.detail(id)), row], 'history', `${id}.json`));
    this.details.emit('detail', id);
  }
  async applyBatch(batch: Batch): Promise<{ rejected: RejectedOp[]; requests: MailboxRequest[] }> {
    const notes = { ...this.store.state.notes };
    const rejected: RejectedOp[] = [];
    const requests: MailboxRequest[] = [];
    batch.ops.forEach((op) => {
      if (op.type === 'refresh') requests.push(op);
      else if (!notes[op.id]) rejected.push({ index: batch.ops.indexOf(op), reason: 'No such note' });
      else notes[op.id] = { ...notes[op.id]!, ...op.fields };
    });
    this.store.commit({ state: { version: 1, notes }, changed: Object.keys(notes) });
    return { rejected, requests };
  }
  onChange(l: () => void) {
    this.store.on('change', l);
    return () => void this.store.off('change', l);
  }
  onDetail(l: (id: string) => void) {
    this.details.on('detail', l);
    return () => void this.details.off('detail', l);
  }
  onOpened(l: (account: string) => void) {
    this.store.on('opened', l);
    return () => void this.store.off('opened', l);
  }
}

/** An app-data folder in memory. */
function fakeDrive() {
  const files = new Map<string, { name: string; bytes: Uint8Array }>();
  let n = 0;
  const bytes = (b: Uint8Array | string) => (typeof b === 'string' ? new TextEncoder().encode(b) : b);
  const drive: DriveClient = {
    list: async (prefix) => [...files.entries()].filter(([, f]) => !prefix || f.name.startsWith(prefix)).map(([id, f]): DriveFile => ({ id, name: f.name })),
    download: async (id) => {
      const f = files.get(id);
      if (!f) throw new DriveError(404, 'gone');
      return f.bytes;
    },
    create: async (name, body) => {
      const id = `f${++n}`;
      files.set(id, { name, bytes: bytes(body) });
      return { id, name };
    },
    update: async (id, body) => {
      const f = files.get(id);
      if (!f) throw new DriveError(404, 'gone');
      f.bytes = bytes(body);
      return { id, name: f.name };
    },
    remove: async (id) => {
      files.delete(id);
    },
  };
  const byName = (name: string) => [...files.values()].find((f) => f.name === name);
  return { drive, files, byName };
}

let root: string;
const events = (): PublisherEvents & { log: string[] } => {
  const log: string[] = [];
  return { log, published: () => log.push('published'), paused: (name) => log.push(`paused:${name}`), failed: (err) => log.push(`failed:${String(err)}`) };
};

async function setup(appPayload: Record<string, unknown> = {}) {
  const store = new AccountStore<Notes>({
    root,
    empty: () => ({ version: 1, notes: {} }),
    load: (raw) => raw as Notes,
    count: (s) => Object.keys(s.notes).length,
    persistDebounceMs: 5,
    changeCoalesceMs: 5,
  });
  await store.open(SUB);
  store.commit({ state: { version: 1, notes: { [ID]: { text: 'Barad-dur', priority: 'high' } } }, changed: [ID] });
  const source = new NotesSource(store);
  if (Object.keys(appPayload).length) source.snapshot = () => ({ ...appPayload, notes: [] }) as Payload;
  await source.addHistory(ID, { id: 'h'.repeat(20), date: '2026-11-01' });
  const state = await MailboxState.load(path.join(root, SUB));
  const f = fakeDrive();
  const ev = events();
  const publisher = new Publisher<Payload, Batch>(f.drive, source, state, { self: { id: 'me', name: 'PC-1' }, mode: 'local', appVersion: '0.1.0', detailPrefix: PREFIX, detailsKey: 'history' }, ev);
  return { store, source, state, f, ev, publisher };
}

const snapshotOf = async (f: ReturnType<typeof fakeDrive>) => (await decodeJsonGz(f.byName(SNAPSHOT_FILE)!.bytes)) as Snapshot;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dk-drive-'));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await new Promise((r) => setTimeout(r, 20));
  fs.rmSync(root, { recursive: true, force: true });
});

describe('Publisher', () => {
  it('publishes the heartbeat, the snapshot and each detail file', async () => {
    const { f, ev, publisher } = await setup();
    await publisher.start();
    await publisher.drainDetails();
    await publisher.publishNow();
    publisher.stop();
    const status = decodeJson(f.byName(STATUS_FILE)!.bytes) as { publisher: string; mode: string };
    expect(status).toMatchObject({ publisher: 'me', publisherName: 'PC-1', mode: 'local', appVersion: '0.1.0' });
    const snap = await snapshotOf(f);
    expect(snap.notes.map((s) => s.id)).toEqual([ID]);
    expect(snap).toMatchObject({ version: 1, publisher: 'me', mode: 'local', applied: [], rejected: {} });
    expect(snap.history[ID]).toEqual({ rows: 1, lastId: 'h'.repeat(20) });
    expect(await decodeJsonGz(f.byName(detailFile(PREFIX, ID))!.bytes)).toEqual([{ id: 'h'.repeat(20), date: '2026-11-01' }]);
    expect(ev.log).toContain('published');
  });

  it("never lets the app's payload stand in for the protocol's fields", async () => {
    const { f, publisher } = await setup({ applied: ['forged-batch'], publisher: 'someone', version: 9 });
    await publisher.start();
    publisher.stop();
    expect(await snapshotOf(f)).toMatchObject({ applied: [], publisher: 'me', version: 1 });
  });

  it('sends a detail file again only when it changed', async () => {
    const { source, f, publisher } = await setup();
    await publisher.start();
    await publisher.drainDetails();
    const update = vi.spyOn(f.drive, 'update');
    const create = vi.spyOn(f.drive, 'create');
    // Nothing new: nothing sent.
    publisher.queueAllDetails();
    await publisher.drainDetails();
    expect(update).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    await source.addHistory(ID, { id: 'i'.repeat(20), date: '2026-11-02' });
    await publisher.drainDetails();
    publisher.stop();
    expect(await decodeJsonGz(f.byName(detailFile(PREFIX, ID))!.bytes)).toHaveLength(2);
  });

  it('waits while another PC publishes, and takes over when it is gone', async () => {
    const { f, ev, publisher } = await setup();
    const other = { version: 1, publisher: 'other', publisherName: 'PC-2', heartbeatAt: new Date().toISOString(), mode: 'local', appVersion: '1' };
    await f.drive.create(STATUS_FILE, JSON.stringify(other), 'application/json');
    await publisher.start();
    expect(publisher.paused).toBe(true);
    expect(ev.log).toContain('paused:PC-2');
    expect(f.byName(SNAPSHOT_FILE)).toBeUndefined();
    // Its heartbeat goes stale: this PC publishes.
    f.byName(STATUS_FILE)!.bytes = encodeJson({ ...other, heartbeatAt: '2020-01-01T00:00:00.000Z' });
    await publisher.heartbeat();
    publisher.stop();
    expect(publisher.paused).toBe(false);
    expect(f.byName(SNAPSHOT_FILE)).toBeDefined();
  });

  it('publishes everything again when the folder was wiped', async () => {
    const { f, publisher } = await setup();
    await publisher.start();
    await publisher.drainDetails();
    f.files.clear();
    await publisher.heartbeat();
    await publisher.drainDetails();
    publisher.stop();
    expect(f.byName(SNAPSHOT_FILE)).toBeDefined();
    expect(f.byName(STATUS_FILE)).toBeDefined();
    expect(f.byName(detailFile(PREFIX, ID))).toBeDefined();
  });
});

describe('Inbox', () => {
  const batch = (batchId: string, ops: unknown[]) => ({ batchId, createdAt: '2026-11-05T10:00:00.000Z', ops });

  it('applies a batch, names it in the snapshot, then deletes its file; never twice', async () => {
    const { store, state, f, publisher } = await setup();
    await publisher.start();
    const requests: unknown[] = [];
    const inbox = new Inbox<Payload, Batch>(f.drive, new NotesSource(store), validate, state, publisher, {
      request: (r) => requests.push(r),
      failed: (err) => {
        throw err;
      },
    });
    const name = opsFile(Date.now(), 'batch-0001');
    await f.drive.create(
      name,
      JSON.stringify(
        batch('batch-0001', [
          { type: 'update', id: ID, fields: { priority: 'low' } },
          { type: 'update', id: ID, fields: { userId: 'x' } },
          { type: 'refresh', requestId: 'req-00000001', kind: 'prices' },
          { type: 'update', id: 'B'.repeat(20), fields: { text: 'x' } },
        ]),
      ),
      'application/json',
    );
    await inbox.poll();
    expect(store.state.notes[ID]).toMatchObject({ priority: 'low' });
    const snap = await snapshotOf(f);
    expect(snap.applied).toEqual(['batch-0001']);
    // What the validator refused and what the reducer refused, in the batch's order.
    expect(snap.rejected['batch-0001']).toEqual([
      { index: 1, reason: 'These fields cannot be changed: userId' },
      { index: 2, reason: 'No such note' },
    ]);
    expect(snap.notes[0]).toMatchObject({ priority: 'low' });
    expect(f.byName(name)).toBeUndefined();
    expect(requests).toEqual([{ type: 'refresh', requestId: 'req-00000001', kind: 'prices' }]);

    // The same batch again (a website retried): only its file goes.
    await f.drive.create(opsFile(Date.now(), 'batch-0001'), JSON.stringify(batch('batch-0001', [{ type: 'update', id: ID, fields: { priority: 'high' } }])), 'application/json');
    await inbox.poll();
    expect(store.state.notes[ID]).toMatchObject({ priority: 'low' });
    expect(await f.drive.list('ops-')).toEqual([]);

    // A file that is no batch is refused whole, and removed.
    await f.drive.create(opsFile(Date.now(), 'batch-0002'), 'not json', 'application/json');
    await inbox.poll();
    expect((await snapshotOf(f)).rejected['batch-0002']).toEqual([{ index: -1, reason: 'A batch must be an object' }]);

    // A batch whose id is not its file's is refused whole.
    await f.drive.create(opsFile(Date.now(), 'batch-0003'), JSON.stringify(batch('batch-9999', [])), 'application/json');
    await inbox.poll();
    expect((await snapshotOf(f)).rejected['batch-0003']).toEqual([{ index: -1, reason: 'The batch id does not match its file' }]);

    await inbox.reply('req-00000001', 'done');
    expect(decodeJson(f.byName('reply-req-00000001.json')!.bytes)).toMatchObject({ requestId: 'req-00000001', status: 'done' });
    inbox.stop();
    publisher.stop();
    // Kept across a restart, so a batch is never applied twice.
    expect((await MailboxState.load(path.join(root, SUB))).data.applied).toEqual(['batch-0001', 'batch-0002', 'batch-0003']);
  });

  it('leaves the batches to the PC that publishes', async () => {
    const { store, state, f, publisher } = await setup();
    publisher.paused = true;
    const inbox = new Inbox<Payload, Batch>(f.drive, new NotesSource(store), validate, state, publisher, { request: () => {}, failed: () => {} });
    await f.drive.create(opsFile(Date.now(), 'batch-0001'), JSON.stringify(batch('batch-0001', [])), 'application/json');
    await inbox.poll();
    expect(await f.drive.list('ops-')).toHaveLength(1);
    expect(state.data.applied).toEqual([]);
  });
});

describe('MailboxState', () => {
  it("reads lego-tracker's own drive.json, its history as the details", async () => {
    const dir = path.join(root, SUB);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'drive.json'), JSON.stringify({ fileIds: { 'status.json': 'f1' }, applied: ['batch-0001'], rejected: {}, history: { [ID]: '1:h' } }));
    const state = await MailboxState.load(dir);
    expect(state.data).toEqual({ fileIds: { 'status.json': 'f1' }, applied: ['batch-0001'], rejected: {}, details: { [ID]: '1:h' } });
  });

  it('keeps the refusals of the newest batches only', async () => {
    const state = await MailboxState.load(path.join(root, SUB));
    for (let i = 0; i < 60; i++) state.noteRejected(`batch-${String(i).padStart(4, '0')}`, [{ index: 0, reason: 'x' }]);
    state.noteRejected('batch-none', []);
    const kept = Object.keys(state.data.rejected);
    expect(kept).toHaveLength(50);
    expect(kept[0]).toBe('batch-0010');
    expect(kept).not.toContain('batch-none');
  });
});
