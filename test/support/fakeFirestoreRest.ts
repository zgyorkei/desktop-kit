import { FIRESTORE_URL } from '../../src/service/firestore-rest';
import { timestampParts } from '../../src/service/firestore-copy';

// Firestore's REST API in memory, as far as the backup's reader uses it: a document's GET, a collection's paged GET,
// and runQuery with EQUAL and GREATER_THAN filters, an ordering, a cursor and a limit. Values are kept in REST form;
// `put` takes plain values (a Date is a timestamp, { ts: '...Z' } one with its nanoseconds, { ref: path } a
// reference). It answers like Firestore where the reader depends on it, and counts what it was asked.

type Rest = Record<string, unknown>;

export const PROJECT = 'brick-tracker-test';
export const DB = `projects/${PROJECT}/databases/(default)`;
const BASE = `${FIRESTORE_URL}/projects/${PROJECT}/databases/(default)/documents`;

export function rest(v: unknown): Rest {
  if (v === null) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: v.length ? { values: v.map(rest) } : {} };
  const o = v as Record<string, unknown>;
  if (typeof o.ts === 'string' && Object.keys(o).length === 1) return { timestampValue: o.ts };
  if (typeof o.ref === 'string' && Object.keys(o).length === 1) return { referenceValue: `${DB}/documents/${o.ref}` };
  return { mapValue: { fields: Object.fromEntries(Object.entries(o).map(([k, x]) => [k, rest(x)])) } };
}

const tsOf = (v: Rest | undefined): [number, number] | null => (typeof v?.timestampValue === 'string' ? timestampParts(v.timestampValue) : null);
const cmpTs = (a: [number, number], b: [number, number]) => a[0] - b[0] || a[1] - b[1];
const scalar = (v: Rest | undefined): unknown =>
  v === undefined ? undefined : 'stringValue' in v ? v.stringValue : 'integerValue' in v ? Number(v.integerValue) : 'doubleValue' in v ? v.doubleValue : 'booleanValue' in v ? v.booleanValue : v;

/** A response whose body fails to read: HTML in place of JSON, or a stream that errors after its first bytes. */
function unreadableAnswer({ kind, status = 200 }: { kind: 'not-json' | 'reset'; status?: number }): Response {
  if (kind === 'not-json') return new Response('<html><body>Bad gateway</body></html>', { status, headers: { 'Content-Type': 'text/html' } });
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"documents":[{"name":'));
      controller.error(new TypeError('terminated', { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) }));
    },
  });
  return new Response(stream, { status, headers: { 'Content-Type': 'application/json' } });
}

interface FieldFilter { field: { fieldPath: string }; op: string; value: Rest }
interface Order { field: { fieldPath: string } }

export class FakeFirestoreRest {
  readonly docs = new Map<string, Record<string, Rest>>();
  readonly requests: Array<{ method: string; url: string; body?: unknown; auth?: string }> = [];
  /** Answers every request with this, while set (status and Firestore's error body). */
  failWith: { status: number; error: { status: string; message: string } } | null = null;
  /**
   * Answers the requests whose URL matches `url` with a body that cannot be read, while set: a page that is not JSON
   * ('not-json', a proxy's page) or a read that breaks off while it streams ('reset'). The status is 200 unless given.
   */
  unreadable: { url: RegExp; kind: 'not-json' | 'reset'; status?: number } | null = null;

  put(path: string, data: Record<string, unknown>): void {
    this.docs.set(path, Object.fromEntries(Object.entries(data).map(([k, v]) => [k, rest(v)])));
  }

  delete(path: string): void {
    for (const p of [...this.docs.keys()]) if (p === path || p.startsWith(`${path}/`)) this.docs.delete(p);
  }

  /** The documents directly in a collection, in name order. */
  private inCollection(coll: string): string[] {
    const depth = coll.split('/').length + 1;
    return [...this.docs.keys()].filter((p) => p.startsWith(`${coll}/`) && p.split('/').length === depth).sort();
  }

  private doc(path: string) {
    return { name: `${DB}/documents/${path}`, fields: this.docs.get(path), createTime: '2026-11-01T00:00:00Z', updateTime: '2026-11-01T00:00:00Z' };
  }

  readonly fetch: typeof fetch = (input, init) => Promise.resolve(this.answer(input, init));

  private answer(input: Parameters<typeof fetch>[0], init: RequestInit | undefined): Response {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    const auth = new Headers(init?.headers).get('Authorization') ?? undefined;
    this.requests.push({ method, url, ...(body ? { body } : {}), ...(auth ? { auth } : {}) });
    const json = (status: number, value: unknown) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
    if (this.failWith) return json(this.failWith.status, { error: { code: this.failWith.status, ...this.failWith.error } });
    const broken = this.unreadable;
    if (broken && broken.url.test(url)) return unreadableAnswer(broken);
    if (!url.startsWith(BASE)) return json(404, { error: { code: 404, status: 'NOT_FOUND', message: 'The database (default) does not exist for project other' } });
    const [rawPath, search] = url.slice(BASE.length).replace(/^\//, '').split('?');
    const at = decodeURIComponent(rawPath ?? '');

    if (method === 'POST' && at.endsWith(':runQuery')) {
      const parent = at.slice(0, -':runQuery'.length);
      const q = (body?.structuredQuery ?? {}) as {
        from: Array<{ collectionId: string }>;
        where?: { fieldFilter?: FieldFilter; compositeFilter?: { op: string; filters: Array<{ fieldFilter: FieldFilter }> } };
        orderBy?: Order[];
        startAt?: { values: Rest[]; before: boolean };
        limit?: number;
      };
      const collectionId = q.from[0].collectionId;
      const coll = parent ? `${parent}/${collectionId}` : collectionId;
      const filters = q.where?.fieldFilter ? [q.where.fieldFilter] : (q.where?.compositeFilter?.filters ?? []).map((f) => f.fieldFilter);
      const matches = (fields: Record<string, Rest>) =>
        filters.every((f) => {
          const v = fields[f.field.fieldPath];
          if (f.op === 'EQUAL') return v !== undefined && scalar(v) === scalar(f.value);
          if (f.op === 'GREATER_THAN') {
            const a = tsOf(v);
            const b = tsOf(f.value);
            return !!a && !!b && cmpTs(a, b) > 0;
          }
          throw new Error(`the fake does not know ${f.op}`);
        });
      const order = (q.orderBy ?? []).map((o) => o.field.fieldPath);
      const key = (p: string): Array<string | [number, number]> => order.map((f) => (f === '__name__' ? `${DB}/documents/${p}` : (tsOf(this.docs.get(p)![f]) ?? [0, 0])));
      const cmpKey = (a: Array<string | [number, number]>, b: Array<string | [number, number]>) => {
        for (let i = 0; i < a.length; i++) {
          const x = a[i];
          const y = b[i];
          const c = typeof x === 'string' ? (x < (y as string) ? -1 : x > (y as string) ? 1 : 0) : cmpTs(x, y as [number, number]);
          if (c) return c;
        }
        return 0;
      };
      let found = this.inCollection(coll).filter((p) => matches(this.docs.get(p)!));
      found.sort((a, b) => cmpKey(key(a), key(b)));
      if (q.startAt) {
        const cursor = q.startAt.values.map((v) => (typeof v.referenceValue === 'string' ? v.referenceValue : tsOf(v)!));
        found = found.filter((p) => cmpKey(key(p), cursor) > 0);
      }
      const page = found.slice(0, q.limit ?? found.length);
      const readTime = '2026-11-16T10:00:00.000000Z';
      return json(200, page.length ? page.map((p) => ({ document: this.doc(p), readTime })) : [{ readTime }]);
    }

    if (method !== 'GET') return json(400, { error: { code: 400, status: 'INVALID_ARGUMENT', message: 'not in the fake' } });
    if (at.split('/').length % 2 === 0) {
      return this.docs.has(at) ? json(200, this.doc(at)) : json(404, { error: { code: 404, status: 'NOT_FOUND', message: `Document "${DB}/documents/${at}" not found.` } });
    }
    const params = new URLSearchParams(search ?? '');
    const size = Number(params.get('pageSize') ?? 300);
    const from = Number(params.get('pageToken') || 0);
    const all = this.inCollection(at);
    const page = all.slice(from, from + size);
    return json(200, { ...(page.length ? { documents: page.map((p) => this.doc(p)) } : {}), ...(from + size < all.length ? { nextPageToken: String(from + size) } : {}) });
  }
}
