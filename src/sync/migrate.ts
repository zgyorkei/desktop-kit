import type { Db, DocumentData, FirestoreApi } from './api';
import { commitWrites, isDocPath, MAX_BATCH } from './writes';

// The one-time move of an app's stored data into Firestore (BrickBudget's localStorage, say), in the order the plan
// requires, each step stopping the move when it fails:
//
//   1 marker     already moved (by this PC or another): nothing to do
//   2 copy       the data as it was, saved and read back equal; nothing is written to Firestore before this holds
//   3 upload     the documents in batches; the ids the old store had are kept by the app's `toDocs`
//   4 check      read back from the server and compared (counts, sums: the app's `check`); a failed check deletes
//                what was written, so the app stays on its old path with nothing half-moved
//   5 marker     written last, with the counts and the source's hash, so a second PC never uploads again
//
// Two PCs may run it at once. A failed step re-reads the marker before deleting anything: another PC's marker means
// the move is done ('already') and the documents, written to the same paths, stay.
//
// The steps that touch the old store are the app's (ports); the Firestore steps can come from `firestorePorts`.

export interface MigrationMarker {
  name: string;
  at: string;
  documents: number;
  /** SHA-256 of the source as JSON, so the move can be matched to the copy it started from. */
  sourceHash: string;
  /** Where the copy as it was is kept. */
  copy: string;
}

export interface MigrationDoc {
  path: string;
  data: DocumentData;
}

export interface MigrationPorts<S> {
  /** The marker if this move was made already (read from the server). */
  marker(): Promise<MigrationMarker | null>;
  setMarker(marker: MigrationMarker): Promise<void>;
  /** The old store as it is. */
  readSource(): Promise<S>;
  /** Saves the copy as it was; resolves with where it is kept. */
  saveCopy(source: S): Promise<string>;
  /** Reads that copy back. */
  readCopy(where: string): Promise<unknown>;
  /** The documents to write. */
  toDocs(source: S): MigrationDoc[];
  /** Writes them (in batches); rejects with `written` (the paths written before the failure) when it fails part way. */
  write(docs: MigrationDoc[]): Promise<void>;
  /** The documents read back from the server, by path (null: missing). */
  readBack(paths: string[]): Promise<Map<string, DocumentData | null>>;
  /** Deletes what the move wrote. */
  remove(paths: string[]): Promise<void>;
  /** The app's check of what was read back against the source: the problems found, none when it holds. */
  check(source: S, docs: MigrationDoc[], readBack: Map<string, DocumentData | null>): string[];
}

export type MigrationResult =
  | { outcome: 'already'; marker: MigrationMarker }
  | { outcome: 'done'; marker: MigrationMarker }
  | { outcome: 'failed'; step: 'source' | 'copy' | 'upload' | 'check' | 'marker'; reason: string; undone: boolean };

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** A stable JSON text (keys sorted), so the same data always hashes the same. */
export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v,
  );
}

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Every document present and equal to what was written (JSON-equal), for plain data. `ignore` leaves out fields the
 * server sets (the updatedAt a `serverTimestamp()` becomes, which the standard rules require). The app adds its own
 * sums on top.
 */
export function sameDocs(docs: MigrationDoc[], readBack: Map<string, DocumentData | null>, { ignore = [] }: { ignore?: string[] } = {}): string[] {
  const without = (d: DocumentData) => Object.fromEntries(Object.entries(d).filter(([k]) => !ignore.includes(k)));
  const problems: string[] = [];
  for (const d of docs) {
    const got = readBack.get(d.path);
    if (!got) problems.push(`${d.path} is missing`);
    else if (stableJson(without(got)) !== stableJson(without(d.data))) problems.push(`${d.path} differs`);
  }
  return problems;
}

export async function migrateOnce<S>(name: string, ports: MigrationPorts<S>, now: () => Date = () => new Date()): Promise<MigrationResult> {
  const existing = await ports.marker();
  if (existing) return { outcome: 'already', marker: existing };

  let source: S;
  try {
    source = await ports.readSource();
  } catch (err) {
    return { outcome: 'failed', step: 'source', reason: message(err), undone: false };
  }

  let copy: string;
  try {
    copy = await ports.saveCopy(source);
    if (stableJson(await ports.readCopy(copy)) !== stableJson(source)) throw new Error('the copy read back differs from the data');
  } catch (err) {
    return { outcome: 'failed', step: 'copy', reason: `The copy of the data as it was could not be made: ${message(err)}`, undone: false };
  }

  const docs = ports.toDocs(source);
  const bad = docs.find((d) => !isDocPath(d.path));
  if (bad) return { outcome: 'failed', step: 'upload', reason: `Not a document path: ${bad.path}`, undone: false };
  const paths = docs.map((d) => d.path);
  if (new Set(paths).size !== paths.length) return { outcome: 'failed', step: 'upload', reason: 'Two documents have the same path', undone: false };

  // A failed step deletes what this PC wrote, unless another PC finished the same move meanwhile: its marker means the
  // documents at these paths are its checked data, so nothing is removed. Undone only when the server shows no marker.
  const fail = async (step: 'upload' | 'check' | 'marker', reason: string, written: string[]): Promise<MigrationResult> => {
    if (!written.length) return { outcome: 'failed', step, reason, undone: true };
    let other: MigrationMarker | null;
    try {
      other = await ports.marker();
    } catch (err) {
      return { outcome: 'failed', step, reason: `${reason}; nothing was removed, as whether another PC finished the move could not be read: ${message(err)}`, undone: false };
    }
    if (other) return { outcome: 'already', marker: other };
    try {
      await ports.remove(written);
      return { outcome: 'failed', step, reason, undone: true };
    } catch {
      return { outcome: 'failed', step, reason, undone: false };
    }
  };

  try {
    await ports.write(docs);
  } catch (err) {
    return fail('upload', message(err), (err as { written?: string[] })?.written ?? paths);
  }

  let problems: string[];
  try {
    problems = ports.check(source, docs, await ports.readBack(paths));
  } catch (err) {
    problems = [`the check could not run: ${message(err)}`];
  }
  if (problems.length) {
    const shown = problems.slice(0, 5).join('; ') + (problems.length > 5 ? `; and ${problems.length - 5} more` : '');
    return fail('check', shown, paths);
  }

  const marker: MigrationMarker = { name, at: now().toISOString(), documents: docs.length, sourceHash: await sha256(stableJson(source)), copy };
  try {
    await ports.setMarker(marker);
  } catch (err) {
    // The data is in and checked; without the marker another PC could upload again, so the move does not count as done.
    // The rules refuse a second marker: when another PC's is there, the move is done and its data stays.
    return fail('marker', message(err), paths);
  }
  return { outcome: 'done', marker };
}

/** The Firestore half of the ports: the marker document, batched writes, reads from the server, deletes. */
export function firestorePorts(
  api: Pick<FirestoreApi, 'doc' | 'writeBatch' | 'getDocFromServer' | 'setDoc'>,
  db: Db,
  { markerPath, batchSize = MAX_BATCH }: { markerPath: string; batchSize?: number },
): Pick<MigrationPorts<unknown>, 'marker' | 'setMarker' | 'write' | 'readBack' | 'remove'> {
  if (!isDocPath(markerPath)) throw new Error(`Not a document path: ${markerPath}`);
  return {
    async marker() {
      const snap = await api.getDocFromServer(api.doc(db, markerPath));
      return snap.exists() ? (snap.data() as MigrationMarker) : null;
    },
    setMarker: (marker) => api.setDoc(api.doc(db, markerPath), { ...marker }),
    write: async (docs) => {
      await commitWrites(api, db, docs.map((d) => ({ op: 'set' as const, path: d.path, data: d.data })), { size: batchSize });
    },
    async readBack(paths) {
      const out = new Map<string, DocumentData | null>();
      // 20 at a time: one by one, a thousand documents take minutes
      for (let i = 0; i < paths.length; i += 20) {
        const part = paths.slice(i, i + 20);
        const snaps = await Promise.all(part.map((p) => api.getDocFromServer(api.doc(db, p))));
        snaps.forEach((snap, j) => out.set(part[j]!, snap.exists() ? snap.data() : null));
      }
      return out;
    },
    remove: async (paths) => {
      await commitWrites(api, db, paths.map((path) => ({ op: 'delete' as const, path })), { size: batchSize });
    },
  };
}
