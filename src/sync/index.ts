// desktop-kit/sync: the standard sync, browser-safe (the phone, the website and the desktop's page; it also loads in
// Node). Firestore is the store of record and every device writes it directly, with Firestore's offline copy on disk;
// nothing waits for a desktop. The app passes its own `firebase/firestore` module (FirestoreApi). docs/sync-plan.md.
export type { Db, DocumentData, FirestoreApi } from './api';
export { DEFAULT_DATABASE, isFirebaseUid, parseFirebaseConfig, sameStore, storeFolder, storeKey, storeOf, type FirebaseWebConfig, type StoreId } from './config';
export { openFirestore, type OpenFirestoreOptions } from './firestore';
export { chunk, commitWrites, isCollectionPath, isDocPath, MAX_BATCH, stamped, type CommitResult, type SyncWrite } from './writes';
export { PendingWrites, type PendingSnapshot } from './pending';
export { classifyWriteError, OutcomeLog, outcomeKey, sendWrite, type KeyValueStorage, type OutcomeKind, type OutcomeLogOptions, type WriteLabel, type WriteOutcome } from './outcomes';
export {
  COPY_FORMAT,
  countCopy,
  downloadCopy,
  emptyCopy,
  fromPlain,
  isSyncCopy,
  pathsOf,
  readCopy,
  restoreBatch,
  restoreSteps,
  toPlain,
  type CopySpec,
  type PlainData,
  type RestoreStep,
  type SyncCopy,
} from './copy';
export { BackupFeed, type BackupFeedOptions, type FeedDocSnapshot, type FeedQuerySnapshot } from './backupFeed';
export { BACKUP_CHANNELS, backupBridge, type BackupBridge, type BackupEntry, type BackupStatus, type HeldCopy } from './channels';
