// desktop-kit/store: an app's copy of the signed-in account's data on this PC (main process only): atomic files, one
// folder per Google account, daily backups, the guard against writing an empty copy over a full one, coalesced change
// events. The app keeps its own reducer and checks; this keeps the result on disk.
export { localDay, readJsonFile, rotateDailyBackup, writeFileAtomic, writeFileAtomicSync, type Warn } from './files';
export { AccountStore, isGoogleSub, type AccountStoreOptions, type AccountStoreStatus, type Committed, type StoreChange } from './accountStore';
