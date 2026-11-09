import { DriveError, type DriveClient } from '../client';
import {
  anotherPublisher,
  decodeJson,
  detailFile,
  encodeJson,
  encodeJsonGz,
  HEARTBEAT_MS,
  LAYOUT_VERSION,
  parseDetailFile,
  SNAPSHOT_FILE,
  STATUS_FILE,
  type DetailSummary,
  type DriveStatus,
  type MailboxSnapshotBase,
} from '../layout';
import { detailSignature, type MailboxSource } from './source';
import type { MailboxState } from './state';

// Publishes this PC's copy to the account's Drive app folder for the website and phone (lego-tracker's
// desktop/src/drive/publisher.ts): the snapshot at most every 10 s after a change, status.json every 2 minutes, and
// each detail file when it changed, one at a time. Another PC publishing to the same folder (its heartbeat fresh)
// pauses this one, so the snapshot keeps a single writer; a wiped folder is published again from scratch.

const SNAPSHOT_EVERY_MS = 10_000;
const DETAIL_EVERY_MS = 3_000;
const GZIP = 'application/gzip';
const JSON_TYPE = 'application/json';

export interface PublisherEvents {
  published(at: string): void;
  paused(otherName: string | null): void;
  failed(err: unknown): void;
}

export interface PublisherOptions {
  /** This install's id and the PC's name, as status.json names the publisher. */
  self: { id: string; name: string };
  /** What the app says it runs as (lego-tracker: 'local' or 'both'). */
  mode: string;
  appVersion: string;
  /** The detail files' name prefix (lego-tracker: 'history-'). */
  detailPrefix?: string;
  /** The snapshot field that says how far each detail file goes (lego-tracker: 'history'). */
  detailsKey?: string;
}

export class Publisher<P extends object, B> {
  paused = false;
  private stopped = false;
  private lastPublish = 0;
  private snapshotTimer: ReturnType<typeof setTimeout> | null = null;
  private timers: ReturnType<typeof setInterval>[] = [];
  private detailQueue = new Set<string>();
  private detailBusy = false;
  private publishing: Promise<void> = Promise.resolve();
  private readonly offs: (() => void)[] = [];
  private readonly prefix: string;

  constructor(
    private readonly drive: DriveClient,
    private readonly source: MailboxSource<P, B>,
    private readonly state: MailboxState,
    private readonly o: PublisherOptions,
    private readonly events: PublisherEvents,
  ) {
    this.prefix = o.detailPrefix ?? 'detail-';
  }

  async start(): Promise<void> {
    await this.syncFileIds();
    await this.checkOthers();
    if (!this.paused) {
      await this.writeStatus();
      await this.publishNow();
    }
    this.offs.push(this.source.onChange(() => this.schedule()), this.source.onDetail((id) => this.detailQueue.add(id)));
    this.queueAllDetails();
    this.timers.push(setInterval(() => void this.heartbeat(), HEARTBEAT_MS));
    this.timers.push(setInterval(() => void this.nextDetail(), DETAIL_EVERY_MS));
  }

  stop(): void {
    this.stopped = true;
    for (const t of this.timers) clearInterval(t);
    if (this.snapshotTimer) clearTimeout(this.snapshotTimer);
    for (const off of this.offs) off();
  }

  /** Publishes after a change, at most every 10 s. */
  schedule(): void {
    if (this.stopped || this.snapshotTimer) return;
    const wait = Math.max(0, this.lastPublish + SNAPSHOT_EVERY_MS - Date.now());
    this.snapshotTimer = setTimeout(() => {
      this.snapshotTimer = null;
      void this.publishNow().catch((err) => this.events.failed(err));
    }, wait);
  }

  /** Publishes the snapshot now (after a batch was applied, say). */
  publishNow(): Promise<void> {
    if (this.snapshotTimer) clearTimeout(this.snapshotTimer);
    this.snapshotTimer = null;
    const run = async () => {
      if (this.stopped || this.paused || !this.source.isOpen()) return;
      const details: Record<string, DetailSummary> = {};
      for (const [id, sig] of Object.entries(this.state.data.details)) {
        const [rows, lastId] = sig.split(':');
        details[id] = { rows: Number(rows) || 0, lastId: lastId || null };
      }
      const base: MailboxSnapshotBase = {
        version: LAYOUT_VERSION,
        publishedAt: new Date().toISOString(),
        publisher: this.o.self.id,
        mode: this.o.mode,
        applied: this.state.data.applied,
        rejected: this.state.data.rejected,
      };
      // The protocol's fields after the app's, so the app's payload can never stand in for them.
      const snapshot = { ...this.source.snapshot(), ...base, [this.o.detailsKey ?? 'details']: details };
      await this.put(SNAPSHOT_FILE, await encodeJsonGz(snapshot), GZIP);
      this.lastPublish = Date.now();
      this.events.published(base.publishedAt);
    };
    this.publishing = this.publishing.then(run, run);
    return this.publishing;
  }

  /** Writes (or rewrites) a file by name, remembering its id; a file gone from the folder is made again. */
  async put(name: string, bytes: Uint8Array, mimeType: string): Promise<void> {
    const id = this.state.data.fileIds[name];
    if (id) {
      try {
        await this.drive.update(id, bytes, mimeType);
        return;
      } catch (err) {
        if (!(err instanceof DriveError && err.status === 404)) throw err;
      }
    }
    const created = await this.drive.create(name, bytes, mimeType);
    this.state.data.fileIds[name] = created.id;
    await this.state.save();
  }

  /** The heartbeat (the timer runs it every 2 minutes): who publishes, and a wiped folder published again. */
  async heartbeat(): Promise<void> {
    try {
      const wiped = await this.syncFileIds();
      await this.checkOthers();
      if (this.paused) return;
      await this.writeStatus();
      if (wiped) {
        // Someone cleared the folder: everything goes again.
        this.state.data.details = {};
        await this.state.save();
        this.queueAllDetails();
        await this.publishNow();
      }
    } catch (err) {
      this.events.failed(err);
    }
  }

  /** Reads the folder's file ids; true when the snapshot this PC wrote is gone. */
  private async syncFileIds(): Promise<boolean> {
    const files = await this.drive.list();
    const had = this.state.data.fileIds[SNAPSHOT_FILE];
    const ids: Record<string, string> = {};
    // Several files of one name (two PCs raced, say): keep the first.
    for (const f of files) if (!ids[f.name]) ids[f.name] = f.id;
    this.state.data.fileIds = ids;
    // A detail file not in the folder (wiped, or never made) is published again.
    for (const id of Object.keys(this.state.data.details)) if (!ids[detailFile(this.prefix, id)]) delete this.state.data.details[id];
    // Detail files whose things are gone are removed (a few per heartbeat).
    const open = this.source.isOpen();
    const visible = new Set(open ? this.source.detailIds() : []);
    for (const f of files.filter((x) => parseDetailFile(this.prefix, x.name)).slice(0, 20)) {
      const id = parseDetailFile(this.prefix, f.name);
      if (id && open && !visible.has(id)) {
        await this.drive.remove(f.id);
        delete this.state.data.fileIds[f.name];
        delete this.state.data.details[id];
      }
    }
    await this.state.save();
    return !!had && !ids[SNAPSHOT_FILE];
  }

  /** Pauses while another PC's heartbeat is fresh; resumes when it is gone. */
  private async checkOthers(): Promise<void> {
    const id = this.state.data.fileIds[STATUS_FILE];
    let status: DriveStatus | null = null;
    if (id) {
      try {
        status = decodeJson(await this.drive.download(id)) as DriveStatus;
      } catch (err) {
        if (!(err instanceof DriveError && err.status === 404)) throw err;
      }
    }
    const other = anotherPublisher(status, this.o.self.id);
    if (other && !this.paused) {
      this.paused = true;
      this.events.paused(status?.publisherName ?? null);
    } else if (!other && this.paused) {
      this.paused = false;
      this.queueAllDetails();
      await this.publishNow();
    }
  }

  private writeStatus(): Promise<void> {
    const status: DriveStatus = {
      version: LAYOUT_VERSION,
      publisher: this.o.self.id,
      publisherName: this.o.self.name,
      heartbeatAt: new Date().toISOString(),
      mode: this.o.mode,
      appVersion: this.o.appVersion,
    };
    return this.put(STATUS_FILE, encodeJson(status), JSON_TYPE);
  }

  /** Every detail id is checked again (start, a resume, a wiped folder). */
  queueAllDetails(): void {
    if (!this.source.isOpen()) return;
    for (const id of this.source.detailIds()) this.detailQueue.add(id);
  }

  /** Publishes every waiting detail file now, one after another. */
  async drainDetails(): Promise<void> {
    while (this.detailQueue.size && !this.stopped && !this.paused) {
      const before = this.detailQueue.size;
      await this.nextDetail();
      if (this.detailQueue.size === before) break; // it failed; the timer tries again
    }
  }

  /** One detail file, if it changed since it was last published. */
  private async nextDetail(): Promise<void> {
    if (this.detailBusy || this.paused || this.stopped || !this.source.isOpen()) return;
    const [id] = this.detailQueue;
    if (!id) return;
    this.detailBusy = true;
    try {
      const rows = await this.source.detail(id);
      const sig = detailSignature(rows);
      if (rows.length && this.state.data.details[id] !== sig) {
        await this.put(detailFile(this.prefix, id), await encodeJsonGz(rows), GZIP);
        this.state.data.details[id] = sig;
        await this.state.save();
        // The snapshot says how far each detail file goes.
        this.schedule();
      }
      this.detailQueue.delete(id);
    } catch (err) {
      this.events.failed(err);
    } finally {
      this.detailBusy = false;
    }
  }
}
