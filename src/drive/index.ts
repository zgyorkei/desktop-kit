// desktop-kit/drive: the Google Drive app-folder mailbox's shared half, browser-safe (fetch and the streams API only):
// the Drive client, the layout and its file names, the status the page sees. The desktop's side, which publishes and
// takes in batches, is desktop-kit/drive/desktop.
export { DriveError, createDriveClient, type DriveClient, type DriveFile, type TokenSource } from './client';
export {
  BATCH_ID_RE,
  DETAIL_ID_RE,
  HEARTBEAT_MS,
  LAYOUT_VERSION,
  MAX_APPLIED,
  OPS_PREFIX,
  REPLY_PREFIX,
  REQUEST_ID_RE,
  SNAPSHOT_FILE,
  STALE_MS,
  STATUS_FILE,
  anotherPublisher,
  decodeJson,
  decodeJsonGz,
  detailFile,
  encodeJson,
  encodeJsonGz,
  isFresh,
  opsFile,
  parseDetailFile,
  parseOpsFile,
  pendingBatches,
  remember,
  replyFile,
  type DetailSummary,
  type DriveReply,
  type DriveStatus,
  type MailboxSnapshotBase,
  type RejectedOp,
} from './layout';
export type { DriveReplyStatus, DriveWorkerState, DriveWorkerStatus, MailboxRequest } from './bridge';
