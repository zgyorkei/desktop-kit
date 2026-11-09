import type { DriveClient } from '../client';
import type { DriveReplyStatus, MailboxRequest } from '../bridge';
import { decodeJson, encodeJson, OPS_PREFIX, parseOpsFile, pendingBatches, remember, replyFile, type DriveReply, type RejectedOp } from '../layout';
import type { Publisher } from './publisher';
import type { BatchCheck, MailboxSource } from './source';
import type { MailboxState } from './state';

// Takes in the change batches a website (or phone) left in the Drive folder (lego-tracker's
// desktop/src/drive/inbox.ts): every 15 s it lists the ops files, and for each batch not applied yet it checks it with
// the app's validator, applies it to the copy, publishes the snapshot naming the batch (and any ops it refused), then
// deletes the file. A batch already applied is only deleted, so none applies twice. Requests go to the app, which runs
// them; how each went is written as reply-*.json.

const POLL_MS = 15_000;

export interface InboxEvents {
  request(request: MailboxRequest): void;
  failed(err: unknown): void;
}

export class Inbox<P extends object, B> {
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy = false;
  private stopped = false;

  constructor(
    private readonly drive: DriveClient,
    private readonly source: MailboxSource<P, B>,
    private readonly validate: BatchCheck<B>,
    private readonly state: MailboxState,
    private readonly publisher: Publisher<P, B>,
    private readonly events: InboxEvents,
  ) {}

  start(): void {
    void this.poll();
    this.timer = setInterval(() => void this.poll(), POLL_MS);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
  }

  /** Checks for batches now (and is what the timer runs). */
  async poll(): Promise<void> {
    // While another PC publishes, its inbox is the one that applies batches.
    if (this.busy || this.stopped || this.publisher.paused || !this.source.isOpen()) return;
    this.busy = true;
    try {
      const files = await this.drive.list(OPS_PREFIX);
      for (const f of files) {
        const p = parseOpsFile(f.name);
        if (p && this.state.data.applied.includes(p.batchId)) await this.drive.remove(f.id);
      }
      for (const f of pendingBatches(files, this.state.data.applied)) {
        if (this.stopped) break;
        await this.take(f.id, f.batchId);
      }
    } catch (err) {
      this.events.failed(err);
    } finally {
      this.busy = false;
    }
  }

  private async take(fileId: string, batchId: string): Promise<void> {
    let parsed: unknown = null;
    try {
      parsed = decodeJson(await this.drive.download(fileId));
    } catch {
      // Unreadable: refused whole below.
    }
    const checked = this.validate(parsed);
    let rejected: RejectedOp[];
    if ('error' in checked || checked.batchId !== batchId) {
      rejected = [{ index: -1, reason: 'error' in checked ? checked.error : 'The batch id does not match its file' }];
    } else {
      const result = await this.source.applyBatch(checked.batch);
      rejected = [...(checked.rejected ?? []), ...result.rejected].sort((a, b) => a.index - b.index);
      for (const request of result.requests) this.events.request(request);
    }
    this.state.data.applied = remember(this.state.data.applied, batchId);
    this.state.noteRejected(batchId, rejected);
    await this.state.save();
    // The snapshot names the batch before its file goes, so a website never sees the change vanish in between.
    await this.publisher.publishNow();
    await this.drive.remove(fileId);
  }

  /** How a request a website made went. */
  reply(requestId: string, status: DriveReplyStatus, error?: string): Promise<void> {
    const reply: DriveReply = { requestId, status, at: new Date().toISOString(), ...(error ? { error: error.slice(0, 300) } : {}) };
    return this.publisher.put(replyFile(requestId), encodeJson(reply), 'application/json');
  }
}
