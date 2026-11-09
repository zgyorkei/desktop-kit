// The desktop's Google Drive mailbox as its page sees it (lego-tracker's lib/drive/bridge.ts): the app's preload
// exposes the worker's status, the connection and the requests asked for; the page never gets a Drive token.

export type DriveWorkerState = 'off' | 'not-connected' | 'wrong-account' | 'starting' | 'publishing' | 'paused' | 'error';

export interface DriveWorkerStatus {
  state: DriveWorkerState;
  /** The Google account Drive is connected with. */
  account: string | null;
  lastPublishedAt: string | null;
  /** paused: the PC that publishes instead. */
  otherPublisher: string | null;
  /** error: what Google Drive said. */
  detail: string | null;
}

export type DriveReplyStatus = 'running' | 'done' | 'failed';

/** A request a website left in a batch for the desktop to run and answer (lego-tracker: a price refresh). */
export interface MailboxRequest {
  requestId: string;
  [field: string]: unknown;
}
