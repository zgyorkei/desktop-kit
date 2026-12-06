// What the local backup reports and lists (desktop-kit/sync/desktop's BackupWriter, and the local service's backup
// routes). The Electron IPC channels and the preload bridge that once carried these are gone (CHROME.RETIRE).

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
