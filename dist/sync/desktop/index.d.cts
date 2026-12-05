import { EventEmitter } from 'node:events';
import { Warn } from '../../store/index.cjs';
import { B as BackupStatus, a as BackupEntry } from '../../channels-m9NoKnox.cjs';
import { StoreId, SyncCopy } from '../index.cjs';
export { c as BACKUP_CHANNELS, H as HeldCopy } from '../../channels-m9NoKnox.cjs';
import '../../api-Zt0UbT19.cjs';
import 'firebase/firestore';

interface BackupWriterOptions {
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
declare function massDrop(current: SyncCopy, next: SyncCopy): {
    removed: number;
    total: number;
    hold: boolean;
};
declare class BackupWriter extends EventEmitter {
    private readonly o;
    private readonly store;
    private held;
    private refusal;
    private readonly now;
    constructor(o: BackupWriterOptions);
    /** Opens the signed-in account's backup by its Firebase Auth uid (the copies' source.uid). */
    open(uid: string): Promise<BackupStatus>;
    /** A copy from the page: kept, held, or refused (the status says which). */
    put(raw: unknown): BackupStatus;
    /** The user confirms the held copy: it is written (an emptied account included). */
    confirmHeld(): BackupStatus;
    /** The user keeps the backup as it is. */
    dropHeld(): BackupStatus;
    status(): BackupStatus;
    /** A copy kept for good beside the daily ones, before something replaces the data (a restore, a migration). */
    saveNamed(label: string, raw: unknown): Promise<string>;
    /** The copies on this PC, newest first: the current one, the daily ones and the named ones, with their counts. */
    list(): Promise<BackupEntry[]>;
    /** One copy by the name `list` gave; null for any other name or a file that is not a copy. */
    read(name: string): Promise<SyncCopy | null>;
    /** The last write as the app quits. */
    flushSync(): void;
    flush(): Promise<void>;
    private commit;
    private refuse;
}

/** The part of the shell's `appIpc` this uses: channels that answer only the app's own page. */
interface BackupIpc {
    handle(channel: string, fn: (event: unknown, ...args: unknown[]) => unknown): void;
}
/** Answers the page's backup bridge (desktop-kit/sync's `backupBridge`) from the writer. Every argument is checked by the writer. */
declare function handleBackupIpc(ipc: BackupIpc, writer: BackupWriter): void;

export { BackupEntry, BackupStatus, BackupWriter, handleBackupIpc, massDrop };
export type { BackupIpc, BackupWriterOptions };
