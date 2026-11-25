import { BACKUP_CHANNELS } from '../channels';
import type { BackupWriter } from './backupWriter';

/** The part of the shell's `appIpc` this uses: channels that answer only the app's own page. */
export interface BackupIpc {
  handle(channel: string, fn: (event: unknown, ...args: unknown[]) => unknown): void;
}

/** Answers the page's backup bridge (desktop-kit/sync's `backupBridge`) from the writer. Every argument is checked by the writer. */
export function handleBackupIpc(ipc: BackupIpc, writer: BackupWriter): void {
  ipc.handle(BACKUP_CHANNELS.open, (_e, uid) => writer.open(uid as string));
  ipc.handle(BACKUP_CHANNELS.put, (_e, copy) => writer.put(copy));
  ipc.handle(BACKUP_CHANNELS.status, () => writer.status());
  ipc.handle(BACKUP_CHANNELS.confirmHeld, () => writer.confirmHeld());
  ipc.handle(BACKUP_CHANNELS.dropHeld, () => writer.dropHeld());
  ipc.handle(BACKUP_CHANNELS.list, () => writer.list());
  ipc.handle(BACKUP_CHANNELS.read, (_e, name) => writer.read(name as string));
  ipc.handle(BACKUP_CHANNELS.saveNamed, (_e, label, copy) => writer.saveNamed(label as string, copy));
}
