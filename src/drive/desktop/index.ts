// desktop-kit/drive/desktop: the desktop's side of the Google Drive app-folder mailbox (main process only): it publishes
// the app's copy (the snapshot, status.json, one file per detail), takes in the change batches a website leaves,
// checked by the app's validator and applied once each, and answers the requests in them. The app gives it its copy
// through MailboxSource; desktop-kit/store's AccountStore is the account half of one.
export { detailSignature, type BatchCheck, type MailboxSource } from './source';
export { MAX_REJECTED_BATCHES, MailboxState, type MailboxStateData } from './state';
export { Publisher, type PublisherEvents, type PublisherOptions } from './publisher';
export { Inbox, type InboxEvents } from './inbox';
export { DriveWorker, type DriveSession, type DriveWorkerOptions } from './worker';
