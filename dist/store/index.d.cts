import { W as Warn } from '../files-BJuiboXm.cjs';
export { l as localDay, r as readJsonFile, a as rotateDailyBackup, w as writeFileAtomic, b as writeFileAtomicSync } from '../files-BJuiboXm.cjs';
import { EventEmitter } from 'node:events';

/** A Google account's id (the ID token's sub): digits only, so it is safe as a folder name. */
declare const isGoogleSub: (sub: unknown) => sub is string;
interface AccountStoreOptions<S> {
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
interface AccountStoreStatus {
    account: string | null;
    dir: string | null;
    /** How many things the copy shows now. */
    count: number;
    lastWrittenAt: string | null;
    lastBackupDay: string | null;
    /** A write that failed or was refused (the guard), until the next good one. */
    error: string | null;
}
interface StoreChange<St = AccountStoreStatus> {
    changed: string[];
    removed: string[];
    status: St;
}
/** What a change did, as the app's reducer returns it: the ids it changed and removed. */
interface Committed<S> {
    state: S;
    changed?: string[];
    removed?: string[];
}
declare class AccountStore<S> extends EventEmitter {
    private readonly o;
    private account;
    private current;
    /** How many things the copy on disk shows (the guard). */
    private countOnDisk;
    /** The user emptied the copy: the next write may be empty. */
    private allowEmptyOnce;
    private unsaved;
    private persistTimer;
    private writing;
    private tasks;
    private changes;
    private changeTimer;
    private lastWrittenAt;
    private lastBackupDay;
    private error;
    private readonly now;
    constructor(o: AccountStoreOptions<S>);
    private get dir();
    private get stateFile();
    private get backupDir();
    /** Opens an account's copy, writing out the one open before. Emits 'opened' with the account. */
    open(account: string): Promise<AccountStoreStatus>;
    isOpen(): boolean;
    accountId(): string | null;
    /** The open account's folder, for files kept beside the copy (the Drive mailbox's drive.json). */
    accountDir(): string | null;
    /** The state now. */
    get state(): S;
    /**
     * A change the app's reducer made: kept, written after a quiet moment, told to the page. `emptied` says the user
     * emptied the copy (deleted the last things), so the next write may show nothing.
     */
    commit(result: Committed<S>, { emptied }?: {
        emptied?: boolean;
    }): void;
    /** One task at a time on the account's side files (lego-tracker: the history queue), in order; a failed one does not stop the next. */
    run<T>(task: () => Promise<T>): Promise<T>;
    /** A side file's path inside the open account's folder; anything that would leave it is refused. */
    file(...parts: string[]): string;
    /** A side file read as JSON (null when missing; a broken one set aside). */
    readSide<T>(...parts: string[]): Promise<T | null>;
    /** A side file written atomically as JSON. */
    writeSide(value: unknown, ...parts: string[]): Promise<void>;
    /** Moves a side file into <its folder>/removed/<name>-<time><ext> instead of deleting it: removals can be mistakes. */
    setAside(...parts: string[]): Promise<boolean>;
    status(): AccountStoreStatus;
    /** Writes anything pending now. */
    flush(): Promise<void>;
    /** The last write as the app quits: synchronous, so it completes before the process ends. */
    flushSync(): void;
    private schedulePersist;
    /** The empty-over-non-empty guard: a copy that shows something is never replaced by one that shows nothing, unless the user emptied it. */
    private mayWrite;
    private markWritten;
    private persist;
    private queueChange;
}

export { AccountStore, Warn, isGoogleSub };
export type { AccountStoreOptions, AccountStoreStatus, Committed, StoreChange };
