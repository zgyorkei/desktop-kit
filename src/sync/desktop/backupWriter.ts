import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { AccountStore, type AccountStoreOptions } from '../../store/accountStore';
import type { Warn } from '../../store/files';
import type { BackupEntry, BackupStatus, HeldCopy } from '../channels';
import { isFirebaseUid, sameStore, storeFolder, type StoreId } from '../config';
import { countCopy, emptyCopy, isSyncCopy, pathsOf, type SyncCopy } from '../copy';

// The local backup on each PC (main process): a copy of the signed-in account's Firestore data, fed by the page
// (BackupFeed), kept by desktop-kit/store's AccountStore. It is a backup, not a working copy: nothing reads it back but
// an explicit restore.
//
//   <root>/<project>~<database>/<uid>/state.json                    the newest copy
//   <root>/<project>~<database>/<uid>/backup/state-<day>.bak        one a day, the newest `backupsKept`
//   <root>/<project>~<database>/<uid>/backup/before-<label>-<stamp>.json   kept for good (a restore, a migration)
//
// <uid> is the Firebase Auth uid: the one the feed's copies carry (source.uid) and the rules check, so the page, which
// signs in to Firebase, opens it (`open` over the bridge); a Google sub is not that uid.
//
// Keyed by store and account: a copy from another project, database or account is refused, never written over this
// one. AccountStore's rules hold (atomic files, a broken file set aside, no empty copy over a full one), and a copy that
// would drop more than max(3, 10%) of the documents at once is held until the user confirms it.

export interface BackupWriterOptions {
  /** The folder holding one folder per store (`<userData>/backup`). */
  root: string;
  /** The store this app's config names (`storeOf(config)`). */
  store: StoreId;
  /** Daily backups kept (7). */
  backupsKept?: number;
  /** A write this long after the last copy (1 s). */
  persistDebounceMs?: number;
  noun?: string;
  now?: () => Date;
  warn?: Warn;
}

/**
 * Whether replacing `current` with `next` must wait for the user: it drops more than max(3, 10%) of current's
 * documents, or all of them (an empty copy over a small backup would otherwise be refused with no way to confirm it).
 */
export function massDrop(current: SyncCopy, next: SyncCopy): { removed: number; total: number; hold: boolean } {
  const nextPaths = new Set(pathsOf(next));
  const total = countCopy(current);
  const removed = pathsOf(current).filter((p) => !nextPaths.has(p)).length;
  return { removed, total, hold: removed > Math.max(3, Math.ceil(total * 0.1)) || (total > 0 && nextPaths.size === 0) };
}

const NAMED_RE = /^before-[a-z0-9-]{1,40}-\d{8}-\d{6}\.json$/;
const DAILY_RE = /^state-\d{4}-\d{2}-\d{2}\.bak$/;
const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

export class BackupWriter extends EventEmitter {
  private readonly store: AccountStore<SyncCopy>;
  private held: { copy: SyncCopy; info: HeldCopy } | null = null;
  private refusal: string | null = null;
  private readonly now: () => Date;

  constructor(private readonly o: BackupWriterOptions) {
    super();
    this.now = o.now ?? (() => new Date());
    const opts: AccountStoreOptions<SyncCopy> = {
      root: path.join(o.root, storeFolder(o.store)),
      empty: emptyCopy,
      load: (raw) => (isSyncCopy(raw) ? raw : null),
      count: countCopy,
      noun: o.noun ?? 'documents',
      isAccount: isFirebaseUid,
      now: this.now,
      warn: o.warn,
      persistDebounceMs: o.persistDebounceMs,
      backupsKept: o.backupsKept,
    };
    this.store = new AccountStore<SyncCopy>(opts);
    this.store.on('change', () => this.emit('status', this.status()));
  }

  /** Opens the signed-in account's backup by its Firebase Auth uid (the copies' source.uid). */
  async open(uid: string): Promise<BackupStatus> {
    if (!isFirebaseUid(uid)) throw new Error('Not a Firebase Auth uid that is safe as a folder name');
    if (this.store.accountId() !== uid) this.held = null;
    await this.store.open(uid);
    return this.status();
  }

  /** A copy from the page: kept, held, or refused (the status says which). */
  put(raw: unknown): BackupStatus {
    this.refusal = null;
    if (!this.store.isOpen()) return this.refuse('No account is open for the backup.');
    if (!isSyncCopy(raw) || !raw.source) return this.refuse('The backup copy is not one this app made.');
    if (!sameStore(raw.source, this.o.store)) return this.refuse('The backup copy comes from another Firebase project or database; this PC\'s backup was left as it was.');
    if (raw.source.uid !== this.store.accountId()) return this.refuse('The backup copy comes from another account; this PC\'s backup was left as it was.');
    const drop = massDrop(this.store.state, raw);
    if (drop.hold) {
      this.held = { copy: raw, info: { removed: drop.removed, total: drop.total, incoming: countCopy(raw), at: this.now().toISOString() } };
      this.o.warn?.(`Held a backup copy that would drop ${drop.removed} of ${drop.total} ${this.o.noun ?? 'documents'}.`);
      this.emit('held', this.held.info);
      return this.status();
    }
    this.held = null;
    this.commit(raw);
    return this.status();
  }

  /** The user confirms the held copy: it is written (an emptied account included). */
  confirmHeld(): BackupStatus {
    if (this.held) {
      const { copy } = this.held;
      this.held = null;
      this.commit(copy, true);
    }
    return this.status();
  }

  /** The user keeps the backup as it is. */
  dropHeld(): BackupStatus {
    this.held = null;
    return this.status();
  }

  status(): BackupStatus {
    const s = this.store.status();
    return {
      store: storeFolder(this.o.store),
      account: s.account,
      count: s.count,
      lastWrittenAt: s.lastWrittenAt,
      lastBackupDay: s.lastBackupDay,
      error: this.refusal ?? s.error,
      held: this.held?.info ?? null,
    };
  }

  /** A copy kept for good beside the daily ones, before something replaces the data (a restore, a migration). */
  async saveNamed(label: string, raw: unknown): Promise<string> {
    if (!/^[a-z0-9-]{1,40}$/.test(label)) throw new Error('A backup label is 1 to 40 lowercase letters, digits or -');
    if (!isSyncCopy(raw)) throw new Error('Not a backup copy');
    const name = `before-${label}-${stamp(this.now())}.json`;
    await this.store.writeSide(raw, 'backup', name);
    return `backup/${name}`;
  }

  /** The copies on this PC, newest first: the current one, the daily ones and the named ones, with their counts. */
  async list(): Promise<BackupEntry[]> {
    const dir = this.store.accountDir();
    if (!dir) return [];
    const out: BackupEntry[] = [];
    const add = async (name: string, kind: BackupEntry['kind']) => {
      const copy = await this.read(name);
      if (copy) out.push({ name, kind, takenAt: copy.source ? copy.takenAt : null, count: countCopy(copy) });
    };
    if (fs.existsSync(path.join(dir, 'state.json'))) await add('state.json', 'current');
    const files = await fs.promises.readdir(path.join(dir, 'backup')).catch(() => [] as string[]);
    for (const f of files.sort().reverse()) {
      if (DAILY_RE.test(f)) await add(`backup/${f}`, 'daily');
      else if (NAMED_RE.test(f)) await add(`backup/${f}`, 'named');
    }
    return out;
  }

  /** One copy by the name `list` gave; null for any other name or a file that is not a copy. */
  async read(name: string): Promise<SyncCopy | null> {
    if (typeof name !== 'string') return null;
    const parts = name === 'state.json' ? ['state.json'] : name.startsWith('backup/') && (DAILY_RE.test(name.slice(7)) || NAMED_RE.test(name.slice(7))) ? ['backup', name.slice(7)] : null;
    if (!parts || !this.store.isOpen()) return null;
    const raw = await this.store.readSide<unknown>(...parts);
    return isSyncCopy(raw) ? raw : null;
  }

  /** The last write as the app quits. */
  flushSync(): void {
    this.store.flushSync();
  }

  flush(): Promise<void> {
    return this.store.flush();
  }

  private commit(copy: SyncCopy, confirmed = false): void {
    this.store.commit({ state: copy }, { emptied: confirmed && countCopy(copy) === 0 });
  }

  private refuse(why: string): BackupStatus {
    this.refusal = why;
    this.o.warn?.(why);
    return this.status();
  }
}
