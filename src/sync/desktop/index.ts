// desktop-kit/sync/desktop: the local backup on each PC (plain Node, run by the local service): the BackupWriter on
// desktop-kit/store's AccountStore, keyed by store and account, with the mass-delete hold.
export { BackupWriter, massDrop, type BackupWriterOptions } from './backupWriter';
export type { BackupEntry, BackupStatus, HeldCopy } from '../channels';
