// desktop-kit/sync/desktop: the local backup on each PC (Electron main process, also plain Node): the BackupWriter on
// desktop-kit/store's AccountStore, keyed by store and account, with the mass-delete hold, and its IPC for the page.
export { BackupWriter, massDrop, type BackupWriterOptions } from './backupWriter';
export { handleBackupIpc, type BackupIpc } from './ipc';
export { BACKUP_CHANNELS, type BackupEntry, type BackupStatus, type HeldCopy } from '../channels';
