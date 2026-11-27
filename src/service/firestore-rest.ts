import { createSign } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATABASE_ID, PROJECT_ID, repositoryOf } from './profile';

// The shared lease's store: Firestore's REST API (v1), signed in as a service account of the app's own Firebase
// project. No SDK and no new dependency: the token is a JWT signed here with node:crypto and exchanged at Google's
// token endpoint, and a compare-and-set is one commit with a precondition (the document must not exist yet, or must
// still be the version that was read). The key file stays in the user's profile; its contents never leave this module
// except as the signature, and no error message carries the key or a token.

/** A field's value as the lease writes it. A Date is a Firestore timestamp. */
export type FieldValue = string | number | boolean | null | Date;
export type DocData = Record<string, FieldValue>;

/** A document as read: its fields and its version (Firestore's updateTime), for a write that must find it unchanged. */
export interface StoredDoc { data: DocData; version: string }

/**
 * Where the lease keeps its documents. Every call either answers or throws; a throw means "could not be reached or
 * refused", and the lease then fails closed.
 */
export interface LeaseStore {
  /** The document at `path` (e.g. "leases/lego-tracker"), or null when there is none. */
  get(path: string): Promise<StoredDoc | null>;
  /** Writes the document only if none exists there: true when this call created it, false when one was there. */
  create(path: string, data: DocData): Promise<boolean>;
  /** Replaces the document only if it is still at `version`: false when it changed (or went) since it was read. */
  update(path: string, data: DocData, version: string): Promise<boolean>;
}

export const TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const DATASTORE_SCOPE = 'https://www.googleapis.com/auth/datastore';
export const FIRESTORE_URL = 'https://firestore.googleapis.com/v1';

/** The parts of a service account key file the sign-in uses. */
export interface ServiceAccountKey { client_email: string; private_key: string; project_id?: string }

/** Checks a key file's text: a Google service account key (JSON). The error never quotes the text. */
export function parseServiceAccountKey(text: string): ServiceAccountKey {
  let raw: unknown;
  try { raw = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { throw new Error('the key file is not JSON'); }
  const k = raw as Partial<Record<string, unknown>>;
  if (typeof raw !== 'object' || raw === null || k.type !== 'service_account') throw new Error('the key file is not a service account key ("type": "service_account")');
  if (typeof k.client_email !== 'string' || !k.client_email.includes('@')) throw new Error('the key file names no service account (client_email)');
  if (typeof k.private_key !== 'string' || !k.private_key.includes('PRIVATE KEY')) throw new Error('the key file holds no private key');
  return {
    client_email: k.client_email,
    private_key: k.private_key,
    ...(typeof k.project_id === 'string' ? { project_id: k.project_id } : {}),
  };
}

/** Throws unless the key file is given by its absolute path and lies outside every repository. */
export function assertKeyFileOutsideRepository(file: string): void {
  if (!path.isAbsolute(file)) throw new Error('the key file is given by its absolute path');
  const repo = repositoryOf(path.dirname(file));
  if (repo) throw new Error(`the key file is inside the repository ${repo}; it belongs in the user's profile`);
}

/** Reads and checks a service account key file in the profile. */
export function readServiceAccountKey(file: string): ServiceAccountKey {
  assertKeyFileOutsideRepository(file);
  let text: string;
  try { text = fs.readFileSync(file, 'utf8'); } catch (err) {
    throw new Error(`the key file could not be read (${(err as NodeJS.ErrnoException).code ?? 'error'})`, { cause: err });
  }
  return parseServiceAccountKey(text);
}

const b64 = (o: object): string => Buffer.from(JSON.stringify(o)).toString('base64url');

/** The signed JWT the token endpoint takes for a service account (RS256, an hour, Firestore's scope only). */
export function signedAssertion(key: ServiceAccountKey, nowMs: number, scope = DATASTORE_SCOPE): string {
  const iat = Math.floor(nowMs / 1000);
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: key.client_email, scope, aud: TOKEN_URL, iat, exp: iat + 3600 })}`;
  const signature = createSign('RSA-SHA256').update(unsigned).sign(key.private_key).toString('base64url');
  return `${unsigned}.${signature}`;
}

export interface TokenOptions {
  fetch?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
}

/**
 * A source of access tokens for the service account in `keyFile`: one is fetched when needed and kept in memory
 * (never on disk) until five minutes before it runs out. The key file is read again at each fetch, so a replaced key
 * is used from the next token on.
 */
export function serviceAccountToken(keyFile: string, o: TokenOptions = {}): () => Promise<string> {
  const f = o.fetch ?? fetch;
  const now = o.now ?? Date.now;
  const timeoutMs = o.timeoutMs ?? 15_000;
  let cached: { token: string; until: number } | undefined;
  let pending: Promise<string> | undefined;
  const fetchToken = async (): Promise<string> => {
    const t = now();
    const assertion = signedAssertion(readServiceAccountKey(keyFile), t);
    const res = await f(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
      signal: AbortSignal.timeout(timeoutMs),
    });
    let body: Record<string, unknown> = {};
    try { body = (await res.json()) as Record<string, unknown>; } catch { /* not JSON */ }
    if (!res.ok || typeof body.access_token !== 'string') {
      const why = [typeof body.error === 'string' ? body.error : '', typeof body.error_description === 'string' ? body.error_description : ''].filter(Boolean).join(': ');
      throw new Error(`Google refused the service account's sign-in (${res.status}${why ? ` ${why}` : ''})`);
    }
    const seconds = Number(body.expires_in) > 0 ? Number(body.expires_in) : 3600;
    cached = { token: body.access_token, until: t + Math.max(60, seconds - 300) * 1000 };
    return body.access_token;
  };
  return () => {
    if (cached && now() < cached.until) return Promise.resolve(cached.token);
    pending ??= fetchToken().finally(() => { pending = undefined; });
    return pending;
  };
}

/** A field's value in Firestore's REST form. */
export function encodeValue(v: FieldValue): Record<string, unknown> {
  if (v === null) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number' && Number.isFinite(v)) return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  throw new Error('a value the lease cannot write to Firestore');
}

/** A field's value from Firestore's REST form; undefined for a kind the lease never writes. */
export function decodeValue(f: unknown): FieldValue | undefined {
  if (typeof f !== 'object' || f === null) return undefined;
  const v = f as Record<string, unknown>;
  if ('stringValue' in v) return String(v.stringValue);
  if ('booleanValue' in v) return v.booleanValue === true;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) {
    const t = Date.parse(String(v.timestampValue));
    return Number.isNaN(t) ? undefined : new Date(t);
  }
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  return undefined;
}

export const encodeFields = (data: DocData): Record<string, unknown> =>
  Object.fromEntries(Object.entries(data).map(([k, v]) => [k, encodeValue(v)]));

export function decodeFields(fields: unknown): DocData {
  const out: DocData = {};
  if (typeof fields !== 'object' || fields === null) return out;
  for (const [k, f] of Object.entries(fields)) {
    const v = decodeValue(f);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

export interface FirestoreStoreOptions {
  /** The app's Firebase project (its Google Cloud project id). */
  projectId: string;
  /** Default "(default)". */
  databaseId?: string;
  /** An access token for Firestore (serviceAccountToken). */
  token: () => Promise<string>;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/** Firestore's answers that mean "the precondition did not hold": someone else wrote first. */
const CREATE_CONFLICT = new Set(['ALREADY_EXISTS', 'FAILED_PRECONDITION', 'ABORTED']);
const UPDATE_CONFLICT = new Set(['FAILED_PRECONDITION', 'ABORTED', 'NOT_FOUND', 'ALREADY_EXISTS']);

/** What the REST API answers with, as far as the lease reads it: a document (its version and fields) or an error. */
interface AnswerBody { error?: { status?: unknown; message?: unknown }; updateTime?: unknown; fields?: unknown }
interface Answer { status: number; json: AnswerBody | undefined }

/** The lease's store in one Firestore database, over REST. */
export function firestoreStore(o: FirestoreStoreOptions): LeaseStore {
  if (!PROJECT_ID.test(o.projectId)) throw new Error(`desktop-kit/service: ${JSON.stringify(o.projectId)} is not a Google Cloud project id`);
  const databaseId = o.databaseId ?? '(default)';
  if (!DATABASE_ID.test(databaseId)) throw new Error(`desktop-kit/service: ${JSON.stringify(databaseId)} is not a Firestore database id`);
  const f = o.fetch ?? fetch;
  const timeoutMs = o.timeoutMs ?? 15_000;
  const db = `projects/${o.projectId}/databases/${databaseId}`;
  const segments = (p: string) => p.split('/').map(encodeURIComponent).join('/');
  const base = `${FIRESTORE_URL}/${segments(db)}/documents`;

  const call = async (method: string, url: string, body?: unknown): Promise<Answer> => {
    const token = await o.token();
    const res = await f(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    let json: AnswerBody | undefined;
    try { json = (await res.json()) as AnswerBody | undefined; } catch { json = undefined; }
    return { status: res.status, json };
  };
  const failed = (what: string, r: Answer) => {
    const e = r.json?.error;
    const status = typeof e?.status === 'string' ? ` ${e.status}` : '';
    const message = typeof e?.message === 'string' ? `: ${e.message}` : '';
    return new Error(`Firestore refused the ${what} (${r.status}${status}${message})`);
  };
  const commit = async (p: string, data: DocData, currentDocument: object, conflicts: Set<string>): Promise<boolean> => {
    const r = await call('POST', `${base}:commit`, {
      writes: [{ update: { name: `${db}/documents/${p}`, fields: encodeFields(data) }, currentDocument }],
    });
    if (r.status === 200) return true;
    const code = r.json?.error?.status;
    if (typeof code === 'string' && conflicts.has(code)) return false;
    throw failed('write', r);
  };

  return {
    async get(p) {
      const r = await call('GET', `${base}/${segments(p)}`);
      // a missing document is "not found"; a missing database ("The database ... does not exist") is an error
      if (r.status === 404 && r.json?.error?.status === 'NOT_FOUND' && !/does not exist/i.test(typeof r.json.error.message === 'string' ? r.json.error.message : '')) return null;
      const doc = r.json;
      if (r.status !== 200 || typeof doc?.updateTime !== 'string') throw failed('read', r);
      return { data: decodeFields(doc.fields), version: doc.updateTime };
    },
    create: (p, data) => commit(p, data, { exists: false }, CREATE_CONFLICT),
    update: (p, data, version) => commit(p, data, { updateTime: version }, UPDATE_CONFLICT),
  };
}
