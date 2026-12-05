import fs from 'node:fs';
import path from 'node:path';
import { sameStore, type StoreId } from '../sync/config';
import { COPY_FORMAT, type PlainData, type SyncCopy } from '../sync/copy';
import { isCollectionPath, isDocPath } from '../sync/writes';
import type { ServiceContext } from './define';
import { FIRESTORE_URL, readServiceAccountKey, serviceAccountToken, type TokenOptions } from './firestore-rest';
import { publicMessage } from './log';
import { DATABASE_ID, PROJECT_ID, isFirestoreLease, parseSettings, settingsFile, type FirestoreLeaseApp } from './profile';

// An account's data read over Firestore's REST API as desktop-kit/sync's copy (SyncCopy), for a service: no browser
// and no SDK, so the shared lease's service account reads it. That account is not held to the rules, so the spec names
// exactly what belongs to the account. Every read goes to the server (REST has no cache), and a read that fails or is
// refused throws, so a copy is whole or not made.
//
// Append-only subcollections (a set's price history: rows are created and deleted, never changed) are read whole once
// and then only their new rows, the earlier ones taken from the last copy; their first reads spend from a budget, so a
// big account is copied over a few runs instead of spending a day's free reads at once (Spark allows 50,000).

/** A scalar an equality filter compares with. */
export type FilterValue = string | number | boolean;

/** A copied Timestamp, as desktop-kit/sync's copy tags it: [seconds, nanoseconds]. */
type Ts = [number, number];

export interface ReadDoc {
  id: string;
  /** "sets/abc", "sets/abc/priceHistory/r1". */
  path: string;
  data: PlainData;
}

export interface CopyQueryOptions {
  /** Equality filters a document must all match ({ userId: uid }). */
  where?: Record<string, FilterValue>;
  /** Only documents whose timestamp `field` is later than `ts`. */
  after?: { field: string; ts: Ts };
}

export interface FirestoreReader {
  /** Documents read so far; a query or page that finds none counts one, as Firestore bills it. */
  readonly reads: number;
  /** The document at `path` as plain data, or null when there is none. */
  get(path: string): Promise<PlainData | null>;
  /** Every document of a collection. */
  list(collection: string): Promise<ReadDoc[]>;
  /** The documents of a collection that match. */
  query(collection: string, options: CopyQueryOptions): Promise<ReadDoc[]>;
}

export interface FirestoreReaderOptions {
  projectId: string;
  /** Default "(default)". */
  databaseId?: string;
  /** An access token for Firestore (serviceAccountToken). */
  token: () => Promise<string>;
  fetch?: typeof fetch;
  /** Each request's own limit (30 s). */
  timeoutMs?: number;
  /** Documents per page (300). */
  pageSize?: number;
  /** Aborts the reads (the service stopping). */
  signal?: AbortSignal;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Why a 200 answer's body could not be read, in words that carry nothing of the body (a proxy's page, a token). */
function bodyProblem(err: unknown): string {
  if (err instanceof SyntaxError) return 'not JSON';
  if (err instanceof Error && err.name === 'TimeoutError') return 'timed out';
  const code = err instanceof Error && isObject(err.cause) && typeof err.cause.code === 'string' ? ` ${err.cause.code}` : '';
  return `the read broke off${code}`;
}

export interface LeaseFirestoreOptions extends TokenOptions {
  /**
   * The name of an environment variable the user sets on this PC to the absolute path of a service account key file
   * (outside every repository, nothing of it kept by the service). While it is set, that key signs in, whatever key
   * the lease names, and the app need not be in the lease at all: its project is then the key's own `project_id` and
   * its database "(default)" (a lease entry for the app still names a database). The lease's key file is the way only
   * when the variable is not set.
   */
  keyFileVariable?: string;
  /** Where the variable is read (default process.env). */
  env?: Record<string, string | undefined>;
}

/** A key file's `project_id`, or undefined when it cannot be read or has none. */
function keyProjectId(file: string): string | undefined {
  try { return readServiceAccountKey(file).project_id; } catch { return undefined; }
}

/**
 * A service's way to its app's Firestore on this machine: the app's project in the shared lease's settings, with
 * tokens of the service account in the key file the user's environment variable names (`keyFileVariable`), else of
 * the lease's service account (its key file stays in the profile). Both are read only by serviceAccountToken, with no
 * key store. Null with no key at all: no variable, and a solo or no lease or an app not in it (or, with the variable
 * and no lease entry, a key file that cannot be read or has no project_id). Reads the host's settings, never writes
 * them (a service's dataDir is <home>/data/<name>).
 */
export function leaseFirestoreOf(ctx: Pick<ServiceContext, 'app' | 'dataDir'>, o: LeaseFirestoreOptions = {}): Pick<FirestoreReaderOptions, 'projectId' | 'databaseId' | 'token'> | null {
  const { keyFileVariable, env = process.env, ...tokenOptions } = o;
  const named = keyFileVariable ? env[keyFileVariable]?.trim() : undefined;
  let app: FirestoreLeaseApp | undefined;
  try {
    const settings = parseSettings(JSON.parse(fs.readFileSync(settingsFile(path.resolve(ctx.dataDir, '..', '..')), 'utf8')));
    app = isFirestoreLease(settings.lease) ? settings.lease.firestore.apps[ctx.app] : undefined;
  } catch { /* no settings: no lease */ }
  if (named) {
    const projectId = app?.projectId ?? keyProjectId(named);
    if (!projectId) return null;
    const tokenOf = serviceAccountToken(named, tokenOptions);
    // the user's own variable is named in a failure, so it says where to look
    const token = () => tokenOf().catch((err: unknown) => { throw new Error(`${keyFileVariable}: ${publicMessage(err)}`, { cause: err }); });
    return { projectId, databaseId: app?.databaseId ?? '(default)', token };
  }
  if (!app) return null;
  return { projectId: app.projectId, databaseId: app.databaseId ?? '(default)', token: serviceAccountToken(app.keyFile, tokenOptions) };
}

/** An RFC 3339 time as Firestore writes it ("2026-11-16T10:00:00.123456789Z") as [seconds, nanoseconds]. */
export function timestampParts(text: string): Ts {
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/.exec(text);
  const ms = m ? Date.parse(`${m[1]}${m[3]}`) : Number.NaN;
  if (!m || Number.isNaN(ms)) throw new Error(`Firestore answered a time the copy cannot read: ${JSON.stringify(text)}`);
  return [Math.floor(ms / 1000), Number((m[2] ?? '').padEnd(9, '0'))];
}

/** [seconds, nanoseconds] as Firestore's RFC 3339 form, to compare with in a query. */
export function timestampText([seconds, nanos]: Ts): string {
  return `${new Date(seconds * 1000).toISOString().slice(0, 19)}.${String(nanos).padStart(9, '0')}Z`;
}

/** A document's path from its REST name ("projects/p/databases/d/documents/sets/abc" -> "sets/abc"). */
export function docPathOf(name: string): string {
  const i = name.indexOf('/documents/');
  if (i < 0) throw new Error(`Firestore answered a document name the copy cannot read: ${JSON.stringify(name)}`);
  return name.slice(i + '/documents/'.length);
}

/**
 * A Firestore REST value as the copy's plain JSON, with desktop-kit/sync's tags (fromPlain turns them back): a
 * Timestamp {"$ts":[s,ns]}, a reference {"$ref":path}, a GeoPoint {"$geo":[lat,lng]}, Bytes {"$bytes":base64}. Throws
 * on a kind it does not know, so nothing is left out of a copy without a word.
 */
export function restToPlain(value: unknown): unknown {
  if (!isObject(value)) throw new Error('Firestore answered a value the copy cannot read');
  if ('nullValue' in value) return null;
  if ('booleanValue' in value) return value.booleanValue === true;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return Number(value.doubleValue);
  if ('stringValue' in value) return String(value.stringValue);
  if ('timestampValue' in value) return { $ts: timestampParts(String(value.timestampValue)) };
  if ('referenceValue' in value) return { $ref: docPathOf(String(value.referenceValue)) };
  if ('bytesValue' in value) return { $bytes: String(value.bytesValue) };
  if ('geoPointValue' in value) {
    const g = isObject(value.geoPointValue) ? value.geoPointValue : {};
    return { $geo: [Number(g.latitude ?? 0), Number(g.longitude ?? 0)] };
  }
  if ('arrayValue' in value) {
    const values = isObject(value.arrayValue) && Array.isArray(value.arrayValue.values) ? value.arrayValue.values : [];
    return values.map(restToPlain);
  }
  if ('mapValue' in value) return fieldsToPlain(isObject(value.mapValue) ? value.mapValue.fields : undefined);
  throw new Error(`Firestore answered a kind of value the copy cannot read (${Object.keys(value).join(', ') || 'none'})`);
}

/** A document's REST fields as plain data. */
export function fieldsToPlain(fields: unknown): PlainData {
  const out: PlainData = {};
  if (!isObject(fields)) return out;
  for (const [k, v] of Object.entries(fields)) out[k] = restToPlain(v);
  return out;
}

const filterValue = (v: FilterValue): Record<string, unknown> =>
  typeof v === 'string'
    ? { stringValue: v }
    : typeof v === 'boolean'
      ? { booleanValue: v }
      : Number.isInteger(v)
        ? { integerValue: String(v) }
        : { doubleValue: v };

/** A document as the REST API answers it. */
interface RestDoc { name?: unknown; fields?: unknown }

/** Firestore's REST API, read only, as the service account. */
export function firestoreReader(o: FirestoreReaderOptions): FirestoreReader {
  if (!PROJECT_ID.test(o.projectId)) throw new Error(`desktop-kit/service: ${JSON.stringify(o.projectId)} is not a Google Cloud project id`);
  const databaseId = o.databaseId ?? '(default)';
  if (!DATABASE_ID.test(databaseId)) throw new Error(`desktop-kit/service: ${JSON.stringify(databaseId)} is not a Firestore database id`);
  const f = o.fetch ?? fetch;
  const timeoutMs = o.timeoutMs ?? 30_000;
  const pageSize = Math.max(1, Math.min(o.pageSize ?? 300, 1000));
  const db = `projects/${o.projectId}/databases/${databaseId}`;
  const segments = (p: string) => p.split('/').map(encodeURIComponent).join('/');
  const base = `${FIRESTORE_URL}/${segments(db)}/documents`;
  let reads = 0;

  const call = async (what: string, url: string, body?: unknown, missingOk = false): Promise<{ status: number; json: unknown }> => {
    const token = await o.token();
    const timeout = AbortSignal.timeout(timeoutMs);
    const res = await f(url, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: o.signal ? AbortSignal.any([o.signal, timeout]) : timeout,
    });
    // The body is read inside the same limits as the request: a timeout or reset while it streams, or a page that is
    // not JSON, never becomes an empty page (a copy is whole or not made).
    let json: unknown;
    let unreadable: string | undefined;
    try { json = await res.json(); } catch (err) { unreadable = bodyProblem(err); }
    const error = isObject(json) && isObject(json.error) ? json.error : undefined;
    // a missing document is "not found" (only a document's own read may say so, with Firestore's error body); a
    // missing database ("The database ... does not exist") is an error
    const missingDoc = missingOk && res.status === 404 && error?.status === 'NOT_FOUND' && !/does not exist/i.test(typeof error.message === 'string' ? error.message : '');
    if (res.status !== 200 && !missingDoc) {
      const status = typeof error?.status === 'string' ? ` ${error.status}` : '';
      const message = typeof error?.message === 'string' ? `: ${error.message}` : '';
      throw new Error(`Firestore refused the read of ${what} (${res.status}${status}${message})`);
    }
    if (res.status === 200 && unreadable !== undefined) throw new Error(`Firestore's answer to the read of ${what} could not be read (200, ${unreadable})`);
    return { status: res.status, json };
  };
  /** An answer of 200 that is JSON but not what the read asks for (a document, a page, the rows of a query). */
  const oddAnswer = (what: string) => new Error(`Firestore's answer to the read of ${what} is not in the shape a read answers with (200)`);
  const docOf = (d: RestDoc): ReadDoc => {
    const path = docPathOf(String(d.name));
    return { id: path.slice(path.lastIndexOf('/') + 1), path, data: fieldsToPlain(d.fields) };
  };
  const assertCollection = (collection: string) => {
    if (!isCollectionPath(collection)) throw new Error(`Not a collection path: ${collection}`);
  };

  return {
    get reads() { return reads; },

    async get(path) {
      if (!isDocPath(path)) throw new Error(`Not a document path: ${path}`);
      const r = await call(path, `${base}/${segments(path)}`, undefined, true);
      reads += 1;
      if (r.status !== 200) return null;
      if (!isObject(r.json)) throw oddAnswer(path);
      return docOf(r.json).data;
    },

    async list(collection) {
      assertCollection(collection);
      const out: ReadDoc[] = [];
      let pageToken = '';
      do {
        const q = new URLSearchParams({ pageSize: String(pageSize), ...(pageToken ? { pageToken } : {}) });
        const r = await call(collection, `${base}/${segments(collection)}?${q}`);
        if (!isObject(r.json)) throw oddAnswer(collection);
        const body = r.json;
        const docs = Array.isArray(body.documents) ? (body.documents as RestDoc[]) : [];
        reads += Math.max(1, docs.length);
        out.push(...docs.map(docOf));
        pageToken = typeof body.nextPageToken === 'string' ? body.nextPageToken : '';
      } while (pageToken);
      return out;
    },

    async query(collection, { where = {}, after }) {
      assertCollection(collection);
      const i = collection.lastIndexOf('/');
      const parent = i < 0 ? base : `${base}/${segments(collection.slice(0, i))}`;
      const collectionId = collection.slice(i + 1);
      const filters: unknown[] = Object.entries(where).map(([field, value]) => ({
        fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: filterValue(value) },
      }));
      if (after) {
        filters.push({ fieldFilter: { field: { fieldPath: after.field }, op: 'GREATER_THAN', value: { timestampValue: timestampText(after.ts) } } });
      }
      // An inequality's field has to be the first ordering; the name after it makes the pages' cursor exact.
      const orderBy = [
        ...(after ? [{ field: { fieldPath: after.field }, direction: 'ASCENDING' }] : []),
        { field: { fieldPath: '__name__' }, direction: 'ASCENDING' },
      ];
      const out: ReadDoc[] = [];
      let cursor: { values: unknown[]; before: false } | undefined;
      for (;;) {
        const structuredQuery = {
          from: [{ collectionId }],
          ...(filters.length === 1 ? { where: filters[0] } : filters.length ? { where: { compositeFilter: { op: 'AND', filters } } } : {}),
          orderBy,
          ...(cursor ? { startAt: cursor } : {}),
          limit: pageSize,
        };
        const r = await call(collection, `${parent}:runQuery`, { structuredQuery });
        if (!Array.isArray(r.json)) throw oddAnswer(collection);
        const rows = r.json as Array<{ document?: RestDoc & { fields?: Record<string, unknown> } }>;
        const docs = rows.flatMap((row) => (row.document ? [row.document] : []));
        reads += Math.max(1, docs.length);
        out.push(...docs.map(docOf));
        if (docs.length < pageSize) return out;
        const last = docs[docs.length - 1]!;
        const values: unknown[] = after ? [last.fields?.[after.field] ?? { nullValue: null }] : [];
        values.push({ referenceValue: String(last.name) });
        cursor = { values, before: false };
      }
    },
  };
}

// ---- The account's copy ----------------------------------------------------------------------------------------

/** A subcollection each found document's copy includes. */
export interface SubcollectionSpec {
  /** Its id under the document ("priceHistory"). */
  id: string;
  /**
   * Its documents are created and deleted, never changed, and each has this field set to the server's time
   * ("createdAt"): after its first full read only newer documents are read, the earlier ones taken from the last copy.
   */
  appendOnly?: string;
}

export interface CopyQuery {
  /** A collection path ("sets"). */
  collection: string;
  /** Equality filters a document must all match ({ userId: uid }). */
  where: Record<string, FilterValue>;
  /** Subcollections each found document's copy includes, by id or spec. */
  subcollections?: Array<string | SubcollectionSpec>;
}

export interface RestCopySpec {
  source: StoreId & { uid: string };
  /** Single documents ("userSettings/<uid>"); one that does not exist is left out. */
  docs?: string[];
  /** Collections read whole ("users/<uid>/entries"). */
  collections?: string[];
  /** Collections read where the documents match ("sets" where userId is the uid), with their subcollections. */
  queries?: CopyQuery[];
}

export interface ReadCopyOptions {
  /** The last copy: its append-only subcollections are carried over, and its other subcollections stand in for any the budget does not reach. Ignored when it is from another store or account. */
  previous?: SyncCopy | null;
  /** The subcollections' reads stop starting once this many reads were spent on them (unlimited by default). */
  budget?: number;
  now?: Date;
}

export interface CopyRead {
  copy: SyncCopy;
  /** Firestore reads spent. */
  reads: number;
  /** Subcollections not in the copy yet: the budget ran out before their first read. */
  pending: string[];
}

const timeOf = (v: unknown): Ts | null => {
  const t = isObject(v) && Array.isArray(v.$ts) ? v.$ts : null;
  return t && typeof t[0] === 'number' && typeof t[1] === 'number' ? [t[0], t[1]] : null;
};
const later = (a: Ts, b: Ts): boolean => a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]);

/** The latest time in `field` among the documents, or null. */
export function latestTime(docs: Record<string, PlainData>, field: string): Ts | null {
  let best: Ts | null = null;
  for (const d of Object.values(docs)) {
    const t = timeOf(d[field]);
    if (t && (!best || later(t, best))) best = t;
  }
  return best;
}

/**
 * The account's data as a copy, read from the server. A subcollection is in the copy only once it has been read whole
 * (a copy's key for it means "complete"): when the budget runs out, the last copy's stands in, and one never read yet
 * is named in `pending` for a later run.
 */
export async function readCopyRest(reader: FirestoreReader, spec: RestCopySpec, o: ReadCopyOptions = {}): Promise<CopyRead> {
  const previous = o.previous && o.previous.source && sameStore(o.previous.source, spec.source) && o.previous.source.uid === spec.source.uid ? o.previous : null;
  const budget = o.budget ?? Number.POSITIVE_INFINITY;
  const copy: SyncCopy = { format: COPY_FORMAT, version: 1, source: spec.source, takenAt: (o.now ?? new Date()).toISOString(), collections: {} };
  const pending: string[] = [];
  const startReads = reader.reads;
  let subReads = 0;
  const put = (coll: string, d: ReadDoc) => {
    copy.collections[coll] ??= {};
    copy.collections[coll][d.id] = d.data;
  };

  for (const path of spec.docs ?? []) {
    const data = await reader.get(path);
    const i = path.lastIndexOf('/');
    copy.collections[path.slice(0, i)] ??= {};
    if (data) copy.collections[path.slice(0, i)]![path.slice(i + 1)] = data;
  }
  for (const coll of spec.collections ?? []) {
    copy.collections[coll] = {};
    for (const d of await reader.list(coll)) put(coll, d);
  }
  for (const q of spec.queries ?? []) {
    copy.collections[q.collection] ??= {};
    const found = await reader.query(q.collection, { where: q.where });
    for (const d of found) put(q.collection, d);
    const subs = (q.subcollections ?? []).map((s): SubcollectionSpec => (typeof s === 'string' ? { id: s } : s));
    for (const d of found) {
      for (const sub of subs) {
        const path = `${d.path}/${sub.id}`;
        const before = previous?.collections[path];
        if (subReads >= budget) {
          if (before) copy.collections[path] = before;
          else pending.push(path);
          continue;
        }
        const start = reader.reads;
        const carried = sub.appendOnly && before ? before : null;
        // rows without the time (older than the field) are carried; every newer one has it
        const rows = carried && sub.appendOnly
          ? await reader.query(path, { after: { field: sub.appendOnly, ts: latestTime(carried, sub.appendOnly) ?? [0, 0] } })
          : await reader.list(path);
        subReads += reader.reads - start;
        const docs: Record<string, PlainData> = carried ? { ...carried } : {};
        for (const r of rows) docs[r.id] = r.data;
        copy.collections[path] = docs;
      }
    }
  }
  return { copy, reads: reader.reads - startReads, pending };
}
