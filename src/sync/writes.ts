import type { Db, DocumentData, FirestoreApi } from './api';

// Writes as data, so a change that touches several documents (a fixed expense copied into later months, cooking that
// uses up several items) is one batched write from the device that makes it, and a migration or a restore is the same
// list committed in batches.

export type SyncWrite =
  | { op: 'set'; path: string; data: DocumentData; merge?: boolean }
  | { op: 'update'; path: string; data: DocumentData }
  | { op: 'delete'; path: string };

/** Writes per batch: under Firestore's 500, with room for the field transforms a write may carry. */
export const MAX_BATCH = 400;

/** A document's path: an even number of non-empty segments, none of them "." or "..". */
export function isDocPath(path: string): boolean {
  const parts = path.split('/');
  return parts.length >= 2 && parts.length % 2 === 0 && parts.every((p) => p.length > 0 && p !== '.' && p !== '..');
}

/** A collection's path: an odd number of non-empty segments. */
export function isCollectionPath(path: string): boolean {
  const parts = path.split('/');
  return parts.length % 2 === 1 && parts.every((p) => p.length > 0 && p !== '.' && p !== '..');
}

export function chunk<T>(items: readonly T[], size = MAX_BATCH): T[][] {
  if (!Number.isInteger(size) || size < 1) throw new Error('A batch holds at least one write');
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** The fields with updatedAt set to the server's time (the rules check `updatedAt == request.time`). */
export const stamped = <T extends DocumentData>(api: Pick<FirestoreApi, 'serverTimestamp'>, fields: T): T & { updatedAt: unknown } => ({
  ...fields,
  updatedAt: api.serverTimestamp(),
});

export interface CommitResult {
  batches: number;
  /** The paths of the batches committed, in order; a failed batch's are not in it. */
  written: string[];
}

/**
 * Commits the writes in batches of `size`, one after another. A failed batch stops the rest and rejects with an error
 * carrying what was written before it (`written`), so a caller can undo it.
 */
export async function commitWrites(
  api: Pick<FirestoreApi, 'writeBatch' | 'doc'>,
  db: Db,
  writes: readonly SyncWrite[],
  { size = MAX_BATCH }: { size?: number } = {},
): Promise<CommitResult> {
  for (const w of writes) if (!isDocPath(w.path)) throw new Error(`Not a document path: ${w.path}`);
  const written: string[] = [];
  let batches = 0;
  for (const part of chunk(writes, size)) {
    const batch = api.writeBatch(db);
    for (const w of part) {
      const ref = api.doc(db, w.path);
      if (w.op === 'set') {
        if (w.merge) batch.set(ref, w.data, { merge: true });
        else batch.set(ref, w.data);
      } else if (w.op === 'update') batch.update(ref, w.data);
      else batch.delete(ref);
    }
    try {
      await batch.commit();
    } catch (err) {
      throw Object.assign(err instanceof Error ? err : new Error(String(err)), { written: [...written] });
    }
    batches++;
    written.push(...part.map((w) => w.path));
  }
  return { batches, written };
}
