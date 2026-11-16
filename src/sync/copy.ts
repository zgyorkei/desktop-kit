import type { Db, DocumentData, FirestoreApi } from './api';
import type { StoreId } from './config';
import { isCollectionPath, isDocPath, type SyncWrite } from './writes';

// A copy of an account's data as plain JSON: what the desktop's backup keeps, what "Download a copy" saves, what a
// migration and a restore start from. Per collection path, each document by id. Firestore's own types become tagged
// objects so the copy goes back exactly: a Timestamp {"$ts":[s,ns]}, a reference {"$ref":path}, a GeoPoint
// {"$geo":[lat,lng]}, Bytes {"$bytes":base64}.

export const COPY_FORMAT = 'desktop-kit/sync-copy';

export type PlainData = Record<string, unknown>;

export interface SyncCopy {
  format: typeof COPY_FORMAT;
  version: 1;
  /** The store and account it was taken from; null only for the empty copy a backup starts from. */
  source: (StoreId & { uid: string }) | null;
  takenAt: string;
  /** Collection path -> document id -> the document. */
  collections: Record<string, Record<string, PlainData>>;
}

export const emptyCopy = (): SyncCopy => ({ format: COPY_FORMAT, version: 1, source: null, takenAt: new Date(0).toISOString(), collections: {} });

export function isSyncCopy(raw: unknown): raw is SyncCopy {
  if (!raw || typeof raw !== 'object') return false;
  const c = raw as Partial<SyncCopy>;
  if (c.format !== COPY_FORMAT || c.version !== 1 || typeof c.takenAt !== 'string') return false;
  if (c.source !== null && !(c.source && typeof c.source.projectId === 'string' && typeof c.source.databaseId === 'string' && typeof c.source.uid === 'string')) return false;
  if (!c.collections || typeof c.collections !== 'object' || Array.isArray(c.collections)) return false;
  return Object.entries(c.collections).every(
    ([path, docs]) => isCollectionPath(path) && !!docs && typeof docs === 'object' && !Array.isArray(docs) && Object.values(docs).every((d) => !!d && typeof d === 'object' && !Array.isArray(d)),
  );
}

/** How many documents the copy holds. */
export const countCopy = (copy: SyncCopy): number => Object.values(copy.collections).reduce((n, docs) => n + Object.keys(docs).length, 0);

/** Every document's path in the copy. */
export const pathsOf = (copy: SyncCopy): string[] =>
  Object.entries(copy.collections).flatMap(([coll, docs]) => Object.keys(docs).map((id) => `${coll}/${id}`));

const splitDocPath = (path: string): [string, string] => {
  const i = path.lastIndexOf('/');
  return [path.slice(0, i), path.slice(i + 1)];
};

// ---- Firestore values <-> plain JSON ----------------------------------------------------------------------------

type Tagged = { $ts: [number, number] } | { $ref: string } | { $geo: [number, number] } | { $bytes: string };

const isTimestamp = (v: object): v is { seconds: number; nanoseconds: number; toDate(): Date } =>
  typeof (v as { toDate?: unknown }).toDate === 'function' && typeof (v as { seconds?: unknown }).seconds === 'number' && typeof (v as { nanoseconds?: unknown }).nanoseconds === 'number';
const isRef = (v: object): v is { path: string; firestore: unknown } =>
  typeof (v as { path?: unknown }).path === 'string' && 'firestore' in v && typeof (v as { id?: unknown }).id === 'string';
const isGeo = (v: object): v is { latitude: number; longitude: number } =>
  typeof (v as { latitude?: unknown }).latitude === 'number' && typeof (v as { longitude?: unknown }).longitude === 'number' && typeof (v as { isEqual?: unknown }).isEqual === 'function';
const isBytes = (v: object): v is { toBase64(): string } => typeof (v as { toBase64?: unknown }).toBase64 === 'function' && typeof (v as { toUint8Array?: unknown }).toUint8Array === 'function';

/** A Firestore value as plain JSON. */
export function toPlain(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(toPlain);
  if (isTimestamp(value)) return { $ts: [value.seconds, value.nanoseconds] } satisfies Tagged;
  if (isRef(value)) return { $ref: value.path } satisfies Tagged;
  if (isGeo(value)) return { $geo: [value.latitude, value.longitude] } satisfies Tagged;
  if (isBytes(value)) return { $bytes: value.toBase64() } satisfies Tagged;
  const out: PlainData = {};
  for (const [k, v] of Object.entries(value)) out[k] = toPlain(v);
  return out;
}

const oneKey = (v: object, key: string): boolean => Object.keys(v).length === 1 && key in v;

/** Plain JSON back as Firestore values. */
export function fromPlain(api: Pick<FirestoreApi, 'Timestamp' | 'GeoPoint' | 'Bytes' | 'doc'>, db: Db, value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => fromPlain(api, db, v));
  const v = value as Record<string, unknown>;
  if (oneKey(v, '$ts') && Array.isArray(v.$ts)) return new api.Timestamp(Number(v.$ts[0]), Number(v.$ts[1]));
  if (oneKey(v, '$ref') && typeof v.$ref === 'string') return api.doc(db, v.$ref);
  if (oneKey(v, '$geo') && Array.isArray(v.$geo)) return new api.GeoPoint(Number(v.$geo[0]), Number(v.$geo[1]));
  if (oneKey(v, '$bytes') && typeof v.$bytes === 'string') return api.Bytes.fromBase64String(v.$bytes);
  const out: DocumentData = {};
  for (const [k, x] of Object.entries(v)) out[k] = fromPlain(api, db, x);
  return out;
}

// ---- Reading a copy ------------------------------------------------------------------------------------------

export interface CopySpec {
  source: StoreId & { uid: string };
  /** Collections read whole ("users/<uid>/entries"). */
  collections?: string[];
  /** Single documents ("kitchens/<id>"), for a collection the rules do not let the account list. */
  docs?: string[];
}

/**
 * The account's data read from the SERVER, never from the offline copy: offline, a plain read answers from the cache,
 * often partly or wholly empty, and a backup or a migration check must not take that for the data. Rejects when the
 * server cannot be reached.
 */
export async function readCopy(
  api: Pick<FirestoreApi, 'collection' | 'doc' | 'getDocsFromServer' | 'getDocFromServer'>,
  db: Db,
  spec: CopySpec,
  now = new Date(),
): Promise<SyncCopy> {
  const copy: SyncCopy = { format: COPY_FORMAT, version: 1, source: spec.source, takenAt: now.toISOString(), collections: {} };
  for (const coll of spec.collections ?? []) {
    if (!isCollectionPath(coll)) throw new Error(`Not a collection path: ${coll}`);
    const snap = await api.getDocsFromServer(api.collection(db, coll));
    const docs: Record<string, PlainData> = {};
    for (const d of snap.docs) docs[d.id] = toPlain(d.data()) as PlainData;
    copy.collections[coll] = docs;
  }
  for (const path of spec.docs ?? []) {
    if (!isDocPath(path)) throw new Error(`Not a document path: ${path}`);
    const snap = await api.getDocFromServer(api.doc(db, path));
    const [coll, id] = splitDocPath(path);
    copy.collections[coll] ??= {};
    if (snap.exists()) copy.collections[coll][id] = toPlain(snap.data()) as PlainData;
  }
  return copy;
}

// ---- Restoring a copy ----------------------------------------------------------------------------------------

/** One step of a restore, in plain data (not a SyncWrite: the data is converted back first, by `restoreBatch`). */
export type RestoreStep = { op: 'put'; path: string; plain: PlainData } | { op: 'delete'; path: string };

/**
 * What makes the store hold exactly `backup` for the collections either copy names: every document of the backup
 * put whole, every document only `current` has deleted.
 */
export function restoreSteps(current: SyncCopy, backup: SyncCopy): RestoreStep[] {
  const out: RestoreStep[] = [];
  for (const [coll, docs] of Object.entries(backup.collections)) {
    for (const [id, plain] of Object.entries(docs)) out.push({ op: 'put', path: `${coll}/${id}`, plain });
  }
  for (const [coll, docs] of Object.entries(current.collections)) {
    const kept = backup.collections[coll] ?? {};
    for (const id of Object.keys(docs)) if (!(id in kept)) out.push({ op: 'delete', path: `${coll}/${id}` });
  }
  return out;
}

/**
 * The restore's writes ready to commit: each backed-up document converted back to Firestore values. The time fields
 * the rules require to equal the server's time (`restamp`, updatedAt by default) are set to it where the document has
 * them; a rule that also pins createdAt (LEGO Tracker's sets) passes ['createdAt', 'updatedAt'].
 */
export function restoreBatch(
  api: Pick<FirestoreApi, 'Timestamp' | 'GeoPoint' | 'Bytes' | 'doc' | 'serverTimestamp'>,
  db: Db,
  current: SyncCopy,
  backup: SyncCopy,
  { restamp = ['updatedAt'] }: { restamp?: string[] } = {},
): SyncWrite[] {
  return restoreSteps(current, backup).map((s): SyncWrite => {
    if (s.op === 'delete') return s;
    const data = fromPlain(api, db, s.plain) as DocumentData;
    for (const field of restamp) if (field in data) data[field] = api.serverTimestamp();
    return { op: 'set', path: s.path, data };
  });
}

// ---- Download a copy -----------------------------------------------------------------------------------------

/** "Download a copy" on the phone and the website: the copy saved as a JSON file by the browser. */
export function downloadCopy(copy: SyncCopy, fileName: string, doc: Document = document): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(copy, null, 2)], { type: 'application/json' }));
  const a = doc.createElement('a');
  a.href = url;
  a.download = fileName.endsWith('.json') ? fileName : `${fileName}.json`;
  doc.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
