import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { localDay, readJsonFile, rotateDailyBackup, writeFileAtomic, writeFileAtomicSync, type Warn } from './files';

// An app's copy of the signed-in account's data on this PC, one folder per Google account (lego-tracker's
// desktop/src/store/localStore.ts, its domain taken out):
//
//   <root>/<account>/state.json           the app's state, as its reducer keeps it
//   <root>/<account>/<side files>         what the app keeps beside it (lego-tracker: history/<setId>.json)
//   <root>/<account>/backup/state-<day>.bak  the last days of state.json, one a day
//
// The app's reducer decides what changes; this keeps it on disk and tells the page. It writes after a quiet second,
// one write at a time, yesterday's file backed up before the day's first write; it never replaces a copy that shows
// something with one that shows nothing unless the app says the user emptied it; changes are coalesced into one
// 'change' event. Never imports Electron, so it is tested under plain Node; nothing logs (the app gets `warn`).

/** A Google account's id (the ID token's sub): digits only, so it is safe as a folder name. */
export const isGoogleSub = (sub: unknown): sub is string => typeof sub === 'string' && /^[0-9]{1,64}$/.test(sub);

export interface AccountStoreOptions<S> {
  /** The folder holding one folder per account (lego-tracker: <userData>/data). */
  root: string;
  /** A fresh state, for an account with no copy yet. */
  empty(): S;
  /** The state read from disk, checked and brought up to date; null starts from empty (an unknown version, say). */
  load(raw: unknown): S | null;
  /** How many things the copy shows (the empty-over-non-empty guard counts them). */
  count(state: S): number;
  /** The words of the guard's refusal ("sets", "items"). */
  noun?: string;
  /** Which folder names are accounts; Google's sub by default. */
  isAccount?: (id: string) => boolean;
  now?: () => Date;
  warn?: Warn;
  /** A write this long after the last change (lego-tracker: 1 s). */
  persistDebounceMs?: number;
  /** Changes this close together are one 'change' event (lego-tracker: 150 ms). */
  changeCoalesceMs?: number;
  /** Daily backups kept (lego-tracker: 7). */
  backupsKept?: number;
}

export interface AccountStoreStatus {
  account: string | null;
  dir: string | null;
  /** How many things the copy shows now. */
  count: number;
  lastWrittenAt: string | null;
  lastBackupDay: string | null;
  /** A write that failed or was refused (the guard), until the next good one. */
  error: string | null;
}

export interface StoreChange<St = AccountStoreStatus> {
  changed: string[];
  removed: string[];
  status: St;
}

/** What a change did, as the app's reducer returns it: the ids it changed and removed. */
export interface Committed<S> {
  state: S;
  changed?: string[];
  removed?: string[];
}

export class AccountStore<S> extends EventEmitter {
  private account: string | null = null;
  private current: S;
  /** How many things the copy on disk shows (the guard). */
  private countOnDisk = 0;
  /** The user emptied the copy: the next write may be empty. */
  private allowEmptyOnce = false;
  private unsaved = false;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private writing: Promise<void> = Promise.resolve();
  private tasks: Promise<unknown> = Promise.resolve();
  private changes = { changed: new Set<string>(), removed: new Set<string>() };
  private changeTimer: ReturnType<typeof setTimeout> | null = null;
  private lastWrittenAt: string | null = null;
  private lastBackupDay: string | null = null;
  private error: string | null = null;
  private readonly now: () => Date;

  constructor(private readonly o: AccountStoreOptions<S>) {
    super();
    this.current = o.empty();
    this.now = o.now ?? (() => new Date());
  }

  private get dir(): string {
    if (!this.account) throw new Error('No copy is open');
    return path.join(this.o.root, this.account);
  }
  private get stateFile(): string {
    return path.join(this.dir, 'state.json');
  }
  private get backupDir(): string {
    return path.join(this.dir, 'backup');
  }

  /** Opens an account's copy, writing out the one open before. Emits 'opened' with the account. */
  async open(account: string): Promise<AccountStoreStatus> {
    if (!(this.o.isAccount ?? isGoogleSub)(account)) throw new Error('Not a Google account id');
    if (this.account === account) return this.status();
    await this.flush();
    this.account = account;
    const loaded = this.o.load(await readJsonFile<unknown>(this.stateFile, this.o.warn));
    this.current = loaded ?? this.o.empty();
    this.countOnDisk = loaded ? this.o.count(loaded) : 0;
    this.unsaved = false;
    this.error = null;
    this.lastBackupDay = await rotateDailyBackup(this.stateFile, this.backupDir, localDay(this.now()), this.o.backupsKept);
    this.emit('opened', account);
    return this.status();
  }

  isOpen(): boolean {
    return this.account !== null;
  }
  accountId(): string | null {
    return this.account;
  }
  /** The open account's folder, for files kept beside the copy (the Drive mailbox's drive.json). */
  accountDir(): string | null {
    return this.account ? this.dir : null;
  }

  /** The state now. */
  get state(): S {
    if (!this.account) throw new Error('No copy is open');
    return this.current;
  }

  /**
   * A change the app's reducer made: kept, written after a quiet moment, told to the page. `emptied` says the user
   * emptied the copy (deleted the last things), so the next write may show nothing.
   */
  commit(result: Committed<S>, { emptied = false }: { emptied?: boolean } = {}): void {
    if (!this.account) throw new Error('No copy is open');
    if (emptied) this.allowEmptyOnce = true;
    if (result.state === this.current && !result.changed?.length && !result.removed?.length) return;
    this.current = result.state;
    this.schedulePersist();
    this.queueChange(result.changed ?? [], result.removed ?? []);
  }

  /** One task at a time on the account's side files (lego-tracker: the history queue), in order; a failed one does not stop the next. */
  run<T>(task: () => Promise<T>): Promise<T> {
    const result = this.tasks.then(task, task);
    this.tasks = result.catch(() => {});
    return result;
  }

  /** A side file's path inside the open account's folder; anything that would leave it is refused. */
  file(...parts: string[]): string {
    const dir = this.dir;
    const target = path.resolve(dir, ...parts);
    if (!target.toLowerCase().startsWith(`${path.resolve(dir).toLowerCase()}${path.sep}`)) throw new Error('A side file must stay in the account folder');
    return target;
  }

  /** A side file read as JSON (null when missing; a broken one set aside). */
  readSide<T>(...parts: string[]): Promise<T | null> {
    return readJsonFile<T>(this.file(...parts), this.o.warn);
  }

  /** A side file written atomically as JSON. */
  writeSide(value: unknown, ...parts: string[]): Promise<void> {
    return writeFileAtomic(this.file(...parts), JSON.stringify(value));
  }

  /** Moves a side file into <its folder>/removed/<name>-<time><ext> instead of deleting it: removals can be mistakes. */
  async setAside(...parts: string[]): Promise<boolean> {
    const file = this.file(...parts);
    if (!fs.existsSync(file)) return false;
    const aside = path.join(path.dirname(file), 'removed');
    const ext = path.extname(file);
    await fs.promises.mkdir(aside, { recursive: true });
    try {
      await fs.promises.rename(file, path.join(aside, `${path.basename(file, ext)}-${Date.now()}${ext}`));
      return true;
    } catch (err) {
      this.o.warn?.(`could not set ${path.basename(file)} aside: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }

  status(): AccountStoreStatus {
    return {
      account: this.account,
      dir: this.account ? this.dir : null,
      count: this.account ? this.o.count(this.current) : 0,
      lastWrittenAt: this.lastWrittenAt,
      lastBackupDay: this.lastBackupDay,
      error: this.error,
    };
  }

  /** Writes anything pending now. */
  async flush(): Promise<void> {
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = null;
    if (this.unsaved) await this.persist();
    await this.writing;
  }

  /** The last write as the app quits: synchronous, so it completes before the process ends. */
  flushSync(): void {
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = null;
    if (!this.unsaved || !this.account || !this.mayWrite()) return;
    try {
      writeFileAtomicSync(this.stateFile, JSON.stringify(this.current));
      this.markWritten();
    } catch (err) {
      this.o.warn?.(`the final write failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private schedulePersist(): void {
    this.unsaved = true;
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.persist();
    }, this.o.persistDebounceMs ?? 1000);
  }

  /** The empty-over-non-empty guard: a copy that shows something is never replaced by one that shows nothing, unless the user emptied it. */
  private mayWrite(): boolean {
    if (this.o.count(this.current) === 0 && this.countOnDisk > 0 && !this.allowEmptyOnce) {
      this.error = `Did not replace the copy of ${this.countOnDisk} ${this.o.noun ?? 'items'} on this PC with an empty one.`;
      this.o.warn?.(this.error);
      return false;
    }
    return true;
  }

  private markWritten(): void {
    this.countOnDisk = this.o.count(this.current);
    this.allowEmptyOnce = false;
    this.unsaved = false;
    this.lastWrittenAt = this.now().toISOString();
    this.error = null;
  }

  private persist(): Promise<void> {
    const write = async () => {
      if (!this.account || !this.unsaved) return;
      try {
        if (!this.mayWrite()) return;
        const json = JSON.stringify(this.current);
        try {
          // Yesterday's file becomes the day's backup before today's first write.
          this.lastBackupDay = await rotateDailyBackup(this.stateFile, this.backupDir, localDay(this.now()), this.o.backupsKept);
          await writeFileAtomic(this.stateFile, json);
          this.markWritten();
        } catch (err) {
          this.error = `Could not write the copy on this PC: ${err instanceof Error ? err.message : String(err)}`;
          this.o.warn?.(this.error);
        }
      } finally {
        // The page's status went out before this write: send it again, so "saved on this PC" and a refused or failed
        // write reach the page.
        this.queueChange([], []);
      }
    };
    this.writing = this.writing.then(write, write);
    return this.writing;
  }

  private queueChange(changed: string[], removed: string[]): void {
    for (const id of changed) this.changes.changed.add(id);
    for (const id of removed) this.changes.removed.add(id);
    if (this.changeTimer) return;
    this.changeTimer = setTimeout(() => {
      this.changeTimer = null;
      const change: StoreChange = { changed: [...this.changes.changed], removed: [...this.changes.removed], status: this.status() };
      this.changes = { changed: new Set(), removed: new Set() };
      this.emit('change', change);
    }, this.o.changeCoalesceMs ?? 150);
  }
}
