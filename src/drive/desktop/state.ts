import path from 'node:path';
import { readJsonFile, writeFileAtomic } from '../../store/files';
import type { RejectedOp } from '../layout';

// What the mailbox remembers per account, beside the copy (<account folder>/drive.json; lego-tracker's
// desktop/src/drive/state.ts): the Drive file ids it writes, the batches it has applied (so none is applied twice) and
// the ops it refused, and which detail files are up to date in the folder.

export interface MailboxStateData {
  fileIds: Record<string, string>;
  applied: string[];
  rejected: Record<string, RejectedOp[]>;
  /** Per detail id, the version last published (detailSignature). */
  details: Record<string, string>;
}

/** How many batches' refusals are kept for the website to show. */
export const MAX_REJECTED_BATCHES = 50;

export class MailboxState {
  private writing: Promise<void> = Promise.resolve();

  private constructor(
    private readonly file: string,
    readonly data: MailboxStateData,
  ) {}

  /** Reads <accountDir>/<file>; lego-tracker's own drive.json (its `history`) reads as the details. */
  static async load(accountDir: string, file = 'drive.json'): Promise<MailboxState> {
    const full = path.join(accountDir, file);
    const v = await readJsonFile<Partial<MailboxStateData> & { history?: Record<string, string> }>(full);
    return new MailboxState(full, {
      fileIds: v?.fileIds ?? {},
      applied: Array.isArray(v?.applied) ? v.applied : [],
      rejected: v?.rejected ?? {},
      details: v?.details ?? v?.history ?? {},
    });
  }

  noteRejected(batchId: string, rejected: RejectedOp[]): void {
    if (!rejected.length) return;
    const entries = Object.entries({ ...this.data.rejected, [batchId]: rejected });
    this.data.rejected = Object.fromEntries(entries.slice(-MAX_REJECTED_BATCHES));
  }

  save(): Promise<void> {
    const json = JSON.stringify(this.data);
    this.writing = this.writing.then(
      () => writeFileAtomic(this.file, json),
      () => writeFileAtomic(this.file, json),
    );
    return this.writing;
  }
}
