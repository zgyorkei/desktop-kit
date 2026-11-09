import type { MailboxRequest } from '../bridge';
import type { RejectedOp } from '../layout';

/**
 * What the mailbox needs of the app's copy (lego-tracker: its LocalStore): the payload it publishes, the details it
 * publishes one file each, how a checked batch applies, and when these change. An AccountStore gives the account
 * parts (isOpen, accountId, accountDir, its 'opened' and 'change' events); the app adds the rest.
 */
export interface MailboxSource<P extends object, B> {
  isOpen(): boolean;
  accountId(): string | null;
  /** The open account's folder: the mailbox keeps drive.json there. */
  accountDir(): string | null;
  /** The app's part of the snapshot (lego-tracker: { sets, priceSources }), never a userId or a secret. */
  snapshot(): P;
  /** The ids that may have a detail file now (lego-tracker: the sets the app shows). */
  detailIds(): string[];
  /** One id's detail rows, oldest first (lego-tracker: a set's price history). */
  detail(id: string): Promise<unknown[]>;
  /** A batch the validator passed, applied to the copy: what it refused here, and the requests to run and answer. */
  applyBatch(batch: B): Promise<{ rejected: RejectedOp[]; requests: MailboxRequest[] }>;
  onChange(listener: () => void): () => void;
  onDetail(listener: (id: string) => void): () => void;
  onOpened(listener: (account: string) => void): () => void;
}

/** The app's check of a batch a website left (lego-tracker: validateOpBatch): the batch, its id and what it refused, or why it is refused whole. */
export type BatchCheck<B> = (raw: unknown) => { batch: B; batchId: string; rejected?: RejectedOp[] } | { error: string };

/** How a detail's rows are told apart from the version last published: the count and the last row's id. */
export function detailSignature(rows: unknown[]): string {
  const last = rows.length ? (rows[rows.length - 1] as { id?: unknown }) : null;
  return `${rows.length}:${typeof last?.id === 'string' ? last.id : ''}`;
}
