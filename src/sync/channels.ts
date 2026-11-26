import type { SyncCopy } from './copy';

// The backup's IPC between the desktop's page (desktop-kit/sync) and its main process (desktop-kit/sync/desktop):
// the channel names and what crosses them. The main process answers only the app's own page (the shell's appIpc).

export const BACKUP_CHANNELS = {
  open: 'desktop-kit:backup:open',
  put: 'desktop-kit:backup:put',
  status: 'desktop-kit:backup:status',
  confirmHeld: 'desktop-kit:backup:confirm-held',
  dropHeld: 'desktop-kit:backup:drop-held',
  list: 'desktop-kit:backup:list',
  read: 'desktop-kit:backup:read',
  saveNamed: 'desktop-kit:backup:save-named',
} as const;

/** A copy that would drop many documents at once, held until the user confirms it (LEGO Tracker's mass-delete hold). */
export interface HeldCopy {
  /** Documents the backup has that the new copy lacks. */
  removed: number;
  /** Documents in the backup now. */
  total: number;
  /** Documents in the held copy. */
  incoming: number;
  at: string;
}

export interface BackupStatus {
  /** The store's folder ("<project>~<database>"), null before open. */
  store: string | null;
  account: string | null;
  count: number;
  lastWrittenAt: string | null;
  lastBackupDay: string | null;
  /** A write that failed or was refused, until the next good one. */
  error: string | null;
  held: HeldCopy | null;
}

export interface BackupEntry {
  /** What `read` takes: "state.json", "backup/state-<day>.bak", "backup/before-<label>-<stamp>.json". */
  name: string;
  kind: 'current' | 'daily' | 'named';
  takenAt: string | null;
  count: number;
}

export interface BackupBridge {
  /** Opens the signed-in account's backup by its Firebase Auth uid, the uid the feed's copies carry. */
  open(uid: string): Promise<BackupStatus>;
  put(copy: SyncCopy): Promise<BackupStatus>;
  status(): Promise<BackupStatus>;
  confirmHeld(): Promise<BackupStatus>;
  dropHeld(): Promise<BackupStatus>;
  list(): Promise<BackupEntry[]>;
  read(name: string): Promise<SyncCopy | null>;
  /** A copy kept for good beside the daily ones ("before-restore", "before-firestore"); resolves with its name. */
  saveNamed(label: string, copy: SyncCopy): Promise<string>;
}

/**
 * The page's side, for the app's preload: `contextBridge.exposeInMainWorld('backup', backupBridge((c, ...a) =>
 * ipcRenderer.invoke(c, ...a)))`.
 */
export function backupBridge(invoke: (channel: string, ...args: unknown[]) => Promise<unknown>): BackupBridge {
  const call = <T>(channel: string, ...args: unknown[]) => invoke(channel, ...args) as Promise<T>;
  return {
    open: (uid) => call(BACKUP_CHANNELS.open, uid),
    put: (copy) => call(BACKUP_CHANNELS.put, copy),
    status: () => call(BACKUP_CHANNELS.status),
    confirmHeld: () => call(BACKUP_CHANNELS.confirmHeld),
    dropHeld: () => call(BACKUP_CHANNELS.dropHeld),
    list: () => call(BACKUP_CHANNELS.list),
    read: (name) => call(BACKUP_CHANNELS.read, name),
    saveNamed: (label, copy) => call(BACKUP_CHANNELS.saveNamed, label, copy),
  };
}
