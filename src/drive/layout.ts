// The Google Drive mailbox between a desktop app and its website (or phone), in the account's app-data folder
// (./client.ts); lego-tracker's lib/drive/layout.ts, its domain taken out. One writer per file kind:
//
//   desktop  snapshot.json.gz           the copy as the app publishes it, and which change batches it has applied
//            status.json                heartbeat: who publishes, mode, version
//            <detail prefix><id>.json.gz  one thing's detail, loaded lazily (lego-tracker: history-<setId>.json.gz)
//            reply-<requestId>.json     how a request a website made went
//   website  ops-<ts>-<batchId>.json    a batch of changes (the app's own validator checks it)
//
// The desktop is the only writer of the snapshot: it applies each batch, publishes the snapshot naming the batch, then
// deletes the ops file, so a website can overlay any batch not yet named on the snapshot it has.

export const LAYOUT_VERSION = 1;
export const SNAPSHOT_FILE = 'snapshot.json.gz';
export const STATUS_FILE = 'status.json';
export const REPLY_PREFIX = 'reply-';
export const OPS_PREFIX = 'ops-';

/** A batch's id, and a request's: 8 to 64 letters, digits, - or _ (lego-tracker's BATCH_ID_RE). */
export const BATCH_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
export const REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
/** A detail's id: 1 to 128 letters, digits, - or _. */
export const DETAIL_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

export const detailFile = (prefix: string, id: string): string => `${prefix}${id}.json.gz`;
export const replyFile = (requestId: string): string => `${REPLY_PREFIX}${requestId}.json`;
export const opsFile = (at: number, batchId: string): string => `${OPS_PREFIX}${at}-${batchId}.json`;

/** How often the publishing desktop writes status.json. */
export const HEARTBEAT_MS = 2 * 60 * 1000;
/** A publisher not heard from for this long is gone (another PC may take over). */
export const STALE_MS = 5 * 60 * 1000;
/** How many applied batch ids the snapshot keeps naming. */
export const MAX_APPLIED = 500;

/** An op of a batch the desktop refused, by its place in the batch (-1: the whole batch). */
export interface RejectedOp {
  index: number;
  reason: string;
}

/**
 * The protocol's part of the snapshot; the app's own payload (lego-tracker: sets and price sources) sits beside it.
 * `details` says how far each detail file goes, so a website knows when to load it again; an app may publish it under
 * another name (lego-tracker: `history`).
 */
export interface MailboxSnapshotBase {
  version: typeof LAYOUT_VERSION;
  publishedAt: string;
  /** The publishing desktop's install id. */
  publisher: string;
  mode: string;
  /** Batches applied, oldest first (the newest MAX_APPLIED). */
  applied: string[];
  /** Ops refused, per batch id, for the website to show (the newest batches). */
  rejected: Record<string, RejectedOp[]>;
}

export interface DetailSummary {
  rows: number;
  lastId: string | null;
}

export interface DriveStatus {
  version: typeof LAYOUT_VERSION;
  publisher: string;
  /** A name for the PC, to say which one publishes. */
  publisherName: string;
  heartbeatAt: string;
  mode: string;
  appVersion: string;
}

export interface DriveReply {
  requestId: string;
  status: 'running' | 'done' | 'failed';
  at: string;
  error?: string;
}

const OPS_RE = /^ops-(\d{1,16})-([A-Za-z0-9_-]{8,64})\.json$/;

/** The time and batch id an ops file's name carries, or null for anything else. */
export function parseOpsFile(name: string): { at: number; batchId: string } | null {
  const m = OPS_RE.exec(name);
  if (!m || !BATCH_ID_RE.test(m[2]!)) return null;
  return { at: Number(m[1]), batchId: m[2]! };
}

/** The id a detail file's name carries, or null. */
export function parseDetailFile(prefix: string, name: string): string | null {
  if (!name.startsWith(prefix) || !name.endsWith('.json.gz')) return null;
  const id = name.slice(prefix.length, -'.json.gz'.length);
  return DETAIL_ID_RE.test(id) ? id : null;
}

/** The ops files still to apply, oldest first: named like one, and not in `applied` (a file can outlive its batch if deleting it failed). */
export function pendingBatches<F extends { name: string }>(files: F[], applied: readonly string[]): (F & { at: number; batchId: string })[] {
  const done = new Set(applied);
  return files
    .map((f) => {
      const p = parseOpsFile(f.name);
      return p ? { ...f, ...p } : null;
    })
    .filter((f): f is F & { at: number; batchId: string } => !!f && !done.has(f.batchId))
    .sort((a, b) => a.at - b.at || a.batchId.localeCompare(b.batchId));
}

const ms = (iso: string | null | undefined): number | null => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : null;
};

/** Whether a publisher's heartbeat is recent (a clock a little ahead still counts). */
export function isFresh(status: Pick<DriveStatus, 'heartbeatAt'> | null, now = Date.now()): boolean {
  const t = ms(status?.heartbeatAt);
  return t !== null && now - t < STALE_MS && t - now < STALE_MS;
}

/** Another PC is publishing to this folder now, so this one must not. */
export function anotherPublisher(status: Pick<DriveStatus, 'publisher' | 'heartbeatAt'> | null, self: string, now = Date.now()): boolean {
  return !!status && status.publisher !== self && isFresh(status, now);
}

/** Keeps the newest `max` ids, oldest first, without repeats. */
export function remember(ids: readonly string[], id: string, max = MAX_APPLIED): string[] {
  const out = ids.filter((x) => x !== id);
  out.push(id);
  return out.slice(-max);
}

// gzip through the streams API, which browsers and Node (18+) both have.
async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

export const encodeJson = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value));
export const decodeJson = (bytes: Uint8Array): unknown => JSON.parse(new TextDecoder().decode(bytes));
export const encodeJsonGz = (value: unknown): Promise<Uint8Array> => pipe(encodeJson(value), new CompressionStream('gzip'));
export const decodeJsonGz = async (bytes: Uint8Array): Promise<unknown> => decodeJson(await pipe(bytes, new DecompressionStream('gzip')));
