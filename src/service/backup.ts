import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import { writeFileAtomic } from '../store/files';
import type { ApiHandler } from '../shell/server';
import type { BackupEntry } from '../sync/channels';
import { DEFAULT_DATABASE, isFirebaseUid, storeFolder, type StoreId } from '../sync/config';
import type { SyncCopy } from '../sync/copy';
import { BackupWriter, massDrop } from '../sync/desktop/backupWriter';
import { assertTimeOfDay, dueDay, localDay, type ServiceContext } from './define';
import { firestoreReader, readCopyRest, type FirestoreReader, type FirestoreReaderOptions, type RestCopySpec } from './firestore-copy';
import { publicMessage } from './log';
import { repositoryOf } from './profile';

// The daily backup a service keeps of an account's Firestore data on this PC: the Chrome app's counterpart of the
// desktop's local backup (desktop-kit/sync/desktop's BackupWriter), in the same format and layout, with the same
// AccountStore rules underneath:
//
//   <root>/<project>~<database>/<uid>/state.json                   the newest copy
//   <root>/<project>~<database>/<uid>/backup/state-<day>.bak       one a day, the newest `keep` (7)
//   <root>/<project>~<database>/<uid>/backup/before-drop-<stamp>.json   kept for good: the copy before a mass drop
//
// It runs once a day at or after `at`, on each PC where the service is on (a 'local' service: every PC keeps its own,
// as every desktop did), and a run that fails is tried again after `retryMs`. Nobody is there to answer the desktop's
// "keep it?" for a copy that drops more than max(3, 10%) of the account's documents, so the copy before it is kept for
// good and the new one written: the backups go on, and nothing is lost without a file that has it. Only the account's
// own documents count for that, in the collections the app's spec names: the parent collection of each `docs` path,
// each `collections` path (a nested one such as users/<uid>/entries too) and each query's collection. The
// subcollections of a queried document do not count (a set's price history goes with its set).

export const BACKUP_KEPT = 7;
export const BACKUP_AT = '05:00';
export const BACKUP_RETRY_MS = 30 * 60_000;
export const BACKUP_CHECK_MS = 5 * 60_000;
/** The reads a run may spend on subcollections it has not copied yet, as the desktop's history copy (Spark: 50,000 a day for everything). */
export const BACKUP_READ_BUDGET = 10_000;
export const BACKUP_NOT_SET_UP = "Firestore is not set up for this app in this PC's service (desktop-kit-service lease app add ...)";
export const BACKUP_NO_ACCOUNT = 'No account is named for the backup yet';
const STATUS_FILE = 'backup-status.json';

/** How the service reaches the app's Firestore: its project and an access token (leaseFirestoreOf). */
export type BackupFirestore = Pick<FirestoreReaderOptions, 'projectId' | 'databaseId' | 'token'>;

export interface BackupRun {
  startedAt: string;
  finishedAt: string;
  /** done: written. skipped: not set up or no account. failed: tried again after retryMs. */
  outcome: 'done' | 'failed' | 'skipped';
  /** Documents in the copy now. */
  documents: number;
  /** Firestore reads the run spent. */
  reads: number;
  /** Subcollections that wait for a later run's budget. */
  pending: number;
  note?: string;
  /** The copy kept for good before a mass drop (its name in the account's folder). */
  keptBeforeDrop?: string;
}

export interface ServiceBackupStatus {
  /** False: the app's Firestore is not set up in this PC's service. */
  configured: boolean;
  /** "<project>~<database>". */
  store: string | null;
  account: string | null;
  at: string;
  kept: number;
  running: boolean;
  /** The newest daily file's day. */
  lastBackupDay: string | null;
  /** The last run that wrote a copy, and the last run. */
  lastDone: BackupRun | null;
  lastRun: BackupRun | null;
}

export interface ServiceBackupOptions {
  /** The app's Firestore (leaseFirestoreOf), or null: not set up on this PC. */
  firestore: BackupFirestore | null;
  /** The account's Firebase Auth uid, or null when none is named; the reader can look one up. */
  account: (reader: FirestoreReader) => string | null | Promise<string | null>;
  /** What belongs to the account. */
  spec: (uid: string) => Omit<RestCopySpec, 'source'>;
  /** The folder for the backups (absolute, outside every repository); default <dataDir>/backup. */
  root?: string;
  /** Local "HH:MM" (05:00). */
  at?: string;
  keep?: number;
  budget?: number;
  retryMs?: number;
  checkMs?: number;
  /** Words for "no account yet", saying where this app names it. */
  noAccount?: string;
  fetch?: typeof fetch;
  now?: () => Date;
}

export interface ServiceBackup {
  status(): ServiceBackupStatus;
  /** Starts a run now: false while one runs. */
  runNow(): boolean;
  /** Resolves when the run in progress (if any) ends. */
  idle(): Promise<void>;
  /** The copies on this PC, newest first. */
  files(): Promise<BackupEntry[]>;
  /** GET /status, POST /run (202, or 409 while one runs), GET /files. */
  http: ApiHandler;
  stop(): void;
}

interface Saved {
  lastOkDay?: string;
  account?: string;
  lastBackupDay?: string | null;
  lastDone?: BackupRun | null;
  lastRun?: BackupRun | null;
}

/**
 * The collections of the account's own documents, as the spec names them (by their full paths, as readCopyRest keys
 * them in the copy): the parent collection of each `docs` path (the part before its last '/'), each `collections`
 * path and each query's collection. A queried document's subcollections are not among them.
 */
const ownCollections = (spec: Omit<RestCopySpec, 'source'>): Set<string> =>
  new Set([
    ...(spec.docs ?? []).filter((p) => p.includes('/')).map((p) => p.slice(0, p.lastIndexOf('/'))),
    ...(spec.collections ?? []),
    ...(spec.queries ?? []).map((q) => q.collection),
  ]);

/** The copy with the documents of those collections only (a mass drop counts those). */
const inCollections = (copy: SyncCopy, collections: ReadonlySet<string>): SyncCopy => ({
  ...copy,
  collections: Object.fromEntries(Object.entries(copy.collections).filter(([p]) => collections.has(p))),
});

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(text), 'Cache-Control': 'no-store' });
  res.end(text);
}

/** Throws unless the backup folder is absolute and outside every repository (the account's data is never committed). */
export function assertBackupRoot(root: string): void {
  if (!path.isAbsolute(root)) throw new Error('desktop-kit/service: the backup folder is given by its absolute path');
  const repo = repositoryOf(root);
  if (repo) throw new Error(`desktop-kit/service: the backup folder is inside the repository ${repo}; it belongs outside any repository`);
}

/** Keeps the account's daily backup (see the top of this file); started from a service's start(). */
export function startServiceBackup(ctx: Pick<ServiceContext, 'dataDir' | 'every' | 'log' | 'signal'>, o: ServiceBackupOptions): ServiceBackup {
  const at = o.at ?? BACKUP_AT;
  assertTimeOfDay(at);
  const keep = o.keep ?? BACKUP_KEPT;
  const root = o.root ?? path.join(ctx.dataDir, 'backup');
  assertBackupRoot(root);
  const now = o.now ?? (() => new Date());
  const retryMs = o.retryMs ?? BACKUP_RETRY_MS;
  const statusFile = path.join(ctx.dataDir, STATUS_FILE);
  const store: StoreId | null = o.firestore ? { projectId: o.firestore.projectId, databaseId: o.firestore.databaseId ?? DEFAULT_DATABASE } : null;

  let saved: Saved = {};
  try { saved = JSON.parse(fs.readFileSync(statusFile, 'utf8')) as Saved; } catch { /* the first run */ }
  let running: Promise<void> | null = null;
  let lastTryAt = 0;
  let writer: BackupWriter | null = null;

  const openWriter = async (uid: string, s: StoreId): Promise<BackupWriter> => {
    writer ??= new BackupWriter({ root, store: s, backupsKept: keep, persistDebounceMs: 0, now, warn: (m) => ctx.log.warn(m) });
    await writer.open(uid);
    return writer;
  };
  const record = async (run: BackupRun, done?: { day: string; account: string; lastBackupDay: string | null }) => {
    saved = { ...saved, lastRun: run, ...(done ? { lastDone: run, lastOkDay: done.day, account: done.account, lastBackupDay: done.lastBackupDay } : {}) };
    try { await writeFileAtomic(statusFile, JSON.stringify(saved, null, 1)); } catch (err) { ctx.log.warn(`${STATUS_FILE} could not be written (${publicMessage(err)})`); }
  };

  const runOnce = async (signal: AbortSignal): Promise<void> => {
    const started = now();
    lastTryAt = started.getTime();
    let reader: FirestoreReader | null = null;
    const run = (outcome: BackupRun['outcome'], extra: Partial<BackupRun> = {}): BackupRun => ({
      startedAt: started.toISOString(), finishedAt: now().toISOString(), outcome, documents: 0, reads: reader?.reads ?? 0, pending: 0, ...extra,
    });
    try {
      if (!o.firestore || !store) {
        await record(run('skipped', { note: BACKUP_NOT_SET_UP }));
        return;
      }
      reader = firestoreReader({ ...o.firestore, fetch: o.fetch, signal });
      const uid = await o.account(reader);
      if (!uid) {
        await record(run('skipped', { note: o.noAccount ?? BACKUP_NO_ACCOUNT }));
        return;
      }
      if (!isFirebaseUid(uid)) throw new Error('The account named for the backup is not a Firebase Auth uid');
      const w = await openWriter(uid, store);
      const previous = await w.read('state.json');
      const spec = o.spec(uid);
      const own = ownCollections(spec);
      const { copy, pending } = await readCopyRest(reader, { source: { ...store, uid }, ...spec }, { previous, budget: o.budget ?? BACKUP_READ_BUDGET, now: now() });
      signal.throwIfAborted();
      // The drop is measured on the account's own documents, before the writer sees the copy: the writer's own check
      // counts every document, subcollections included, so a large priceHistory can hide a drop of sets from it (the
      // copy is then written with no hold at all), and a hold of it says nothing about the own documents.
      let keptBeforeDrop: string | undefined;
      if (previous) {
        const drop = massDrop(inCollections(previous, own), inCollections(copy, own));
        if (drop.hold) {
          keptBeforeDrop = await w.saveNamed('drop', previous);
          ctx.log.warn(`the account dropped ${drop.removed} of ${drop.total} documents; the copy before it is kept as ${keptBeforeDrop}`);
        }
      }
      // The writer holds a copy that drops more than max(3, 10%) of everything it counts: nobody is here to answer, so
      // it is confirmed (what it drops that the own documents do not show are the subcollections, which go with their parent).
      if (w.put(copy).held) w.confirmHeld();
      await w.flush();
      const st = w.status();
      if (st.error) throw new Error(st.error);
      await record(run('done', { documents: st.count, pending: pending.length, ...(keptBeforeDrop ? { keptBeforeDrop } : {}) }), {
        day: localDay(started), account: uid, lastBackupDay: st.lastBackupDay,
      });
      ctx.log.info(`backed up ${st.count} documents (${reader.reads} reads${pending.length ? `, ${pending.length} subcollections for a later run` : ''})`);
    } catch (err) {
      const note = publicMessage(err);
      ctx.log.warn(`the backup failed: ${note}`);
      await record(run('failed', { note }));
    }
  };

  const start = (signal: AbortSignal): boolean => {
    if (running) return false;
    running = runOnce(signal).finally(() => { running = null; });
    return true;
  };

  ctx.every(o.checkMs ?? BACKUP_CHECK_MS, (signal) => {
    if (running) return;
    const t = now();
    if (!dueDay(t, at, saved.lastOkDay)) return;
    if (lastTryAt && t.getTime() - lastTryAt < retryMs) return;
    start(signal);
    return running ?? undefined;
  }, { name: 'backup' });

  const status = (): ServiceBackupStatus => ({
    configured: !!store,
    store: store ? storeFolder(store) : null,
    account: saved.account ?? null,
    at,
    kept: keep,
    running: !!running,
    lastBackupDay: saved.lastBackupDay ?? null,
    lastDone: saved.lastDone ?? null,
    lastRun: saved.lastRun ?? null,
  });
  const files = async (): Promise<BackupEntry[]> => (store && saved.account ? (await openWriter(saved.account, store)).list() : []);

  return {
    status,
    runNow: () => start(ctx.signal),
    idle: async () => { await running; },
    files,
    http: (req, res, next) => {
      const route = `${req.method} ${new URL(req.url ?? '/', 'http://127.0.0.1').pathname}`;
      if (route === 'GET /' || route === 'GET /status') return sendJson(res, 200, status());
      if (route === 'POST /run') {
        const started = start(ctx.signal);
        return sendJson(res, started ? 202 : 409, { started, status: status() });
      }
      if (route === 'GET /files') {
        files().then((list) => sendJson(res, 200, list), (err: unknown) => sendJson(res, 500, { error: publicMessage(err) }));
        return;
      }
      next();
    },
    stop: () => writer?.flushSync(),
  };
}
