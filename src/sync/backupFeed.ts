import type { DocumentData } from './api';
import type { StoreId } from './config';
import { COPY_FORMAT, toPlain, type PlainData, type SyncCopy } from './copy';
import { isCollectionPath, isDocPath } from './writes';

// The desktop's page feeds its backup from the listeners it already has: no extra reads. Only what the server
// confirmed counts (a snapshot `fromCache` is the offline copy, which can be partial or empty), and nothing is sent
// until every collection and document the app named has had one such answer, so the first backup of a session is
// never a half-loaded one. Then each change sends the whole copy after a quiet moment (`send`: the app's IPC to the
// desktop's BackupWriter, desktop-kit/sync/desktop).

export interface FeedQuerySnapshot {
  docs: ReadonlyArray<{ id: string; data(): DocumentData }>;
  metadata: { fromCache: boolean };
}

export interface FeedDocSnapshot {
  exists(): boolean;
  data(): DocumentData | undefined;
  metadata: { fromCache: boolean };
}

export interface BackupFeedOptions {
  source: StoreId & { uid: string };
  /** The collections the backup holds whole ("users/<uid>/entries"). */
  collections?: string[];
  /** Single documents it holds ("kitchens/<id>"). */
  docs?: string[];
  send(copy: SyncCopy): void | Promise<void>;
  /** Sent this long after the last change (10 s by default). */
  debounceMs?: number;
  now?: () => Date;
  warn?: (message: string) => void;
}

export class BackupFeed {
  private readonly collections = new Map<string, Record<string, PlainData> | null>();
  private readonly docs = new Map<string, PlainData | null | undefined>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;

  constructor(private readonly o: BackupFeedOptions) {
    for (const c of o.collections ?? []) {
      if (!isCollectionPath(c)) throw new Error(`Not a collection path: ${c}`);
      this.collections.set(c, null);
    }
    for (const d of o.docs ?? []) {
      if (!isDocPath(d)) throw new Error(`Not a document path: ${d}`);
      this.docs.set(d, undefined);
    }
    if (!this.collections.size && !this.docs.size) throw new Error('A backup feed needs a collection or a document');
  }

  /** A snapshot of one of the named collections (listen with includeMetadataChanges, or the server's answer may never arrive). */
  collection(path: string, snap: FeedQuerySnapshot): void {
    if (this.stopped || !this.collections.has(path) || snap.metadata.fromCache) return;
    const docs: Record<string, PlainData> = {};
    for (const d of snap.docs) docs[d.id] = toPlain(d.data()) as PlainData;
    this.collections.set(path, docs);
    this.schedule();
  }

  /** A snapshot of one of the named documents. */
  doc(path: string, snap: FeedDocSnapshot): void {
    if (this.stopped || !this.docs.has(path) || snap.metadata.fromCache) return;
    this.docs.set(path, snap.exists() ? (toPlain(snap.data() ?? {}) as PlainData) : null);
    this.schedule();
  }

  /** Every named collection and document has had a server answer. */
  ready(): boolean {
    return [...this.collections.values()].every((v) => v !== null) && [...this.docs.values()].every((v) => v !== undefined);
  }

  /** The copy as the feed holds it now (null until ready). */
  copy(): SyncCopy | null {
    if (!this.ready()) return null;
    const collections: SyncCopy['collections'] = {};
    for (const [path, docs] of this.collections) collections[path] = { ...docs! };
    for (const [path, data] of this.docs) {
      const i = path.lastIndexOf('/');
      const coll = path.slice(0, i);
      collections[coll] ??= {};
      if (data) collections[coll][path.slice(i + 1)] = data;
    }
    return { format: COPY_FORMAT, version: 1, source: this.o.source, takenAt: (this.o.now?.() ?? new Date()).toISOString(), collections };
  }

  /** Sends now, when ready (the app quitting, the user asking for a backup). */
  async flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const copy = this.copy();
    if (!copy || this.stopped) return;
    try {
      await this.o.send(copy);
    } catch (err) {
      this.o.warn?.(`The backup copy was not sent: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Signing out or switching account: nothing more is sent. */
  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(): void {
    if (!this.ready()) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.o.debounceMs ?? 10_000);
  }
}
