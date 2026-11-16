import type { Db, FirestoreApi } from './api';

// "N changes not sent yet": what this device changed and Firestore has not confirmed. It goes to zero as soon as the
// device is online, whether or not a desktop runs (it replaces "N changes waiting for the desktop app").
//
// Firestore has no count of its queued writes, so three signals, none double-counted (the largest wins):
//   observed  the documents the app listens to that carry local changes (`metadata.hasPendingWrites`); this survives a
//             reload, as the offline copy keeps the queued changes applied
//   tracked   the writes this page made whose promises have not settled (they settle on the server's answer; a delete
//             shows only here)
//   earlier   at start, writes queued before a reload and not confirmed yet (`waitForPendingWrites`), counted as one
//             until they are

export interface PendingSnapshot {
  docs?: ReadonlyArray<{ metadata: { hasPendingWrites: boolean } }>;
  metadata: { hasPendingWrites: boolean };
}

export class PendingWrites {
  private readonly observed = new Map<string, number>();
  private tracked = 0;
  private earlier = false;
  private readonly listeners = new Set<(n: number) => void>();
  private last = 0;

  /**
   * A snapshot from one of the app's listeners, under a key of its own (the collection's path). Listen with
   * `{ includeMetadataChanges: true }`, or the snapshot that clears the flag never arrives.
   */
  observe(key: string, snapshot: PendingSnapshot): void {
    const n = snapshot.docs
      ? snapshot.docs.filter((d) => d.metadata.hasPendingWrites).length
      : snapshot.metadata.hasPendingWrites
        ? 1
        : 0;
    if (n) this.observed.set(key, n);
    else this.observed.delete(key);
    this.changed();
  }

  /** A listener the app stopped: its documents no longer count. */
  forget(key: string): void {
    if (this.observed.delete(key)) this.changed();
  }

  /** A write this page made, counted until Firestore answers it (either way). */
  track<T>(write: Promise<T>): Promise<T> {
    this.tracked++;
    this.changed();
    const done = () => {
      this.tracked--;
      this.changed();
    };
    write.then(done, done);
    return write;
  }

  /** Counts what earlier sessions queued until Firestore confirms it all. Call once, after opening Firestore. */
  start(api: Pick<FirestoreApi, 'waitForPendingWrites'>, db: Db): Promise<void> {
    this.earlier = true;
    this.changed();
    const done = () => {
      this.earlier = false;
      this.changed();
    };
    return api.waitForPendingWrites(db).then(done, done);
  }

  count(): number {
    let observed = 0;
    for (const n of this.observed.values()) observed += n;
    return Math.max(observed, this.tracked, this.earlier ? 1 : 0);
  }

  /** Called with the count whenever it changes; returns the stop. */
  onChange(fn: (n: number) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed(): void {
    const n = this.count();
    if (n === this.last) return;
    this.last = n;
    for (const fn of this.listeners) fn(n);
  }
}
