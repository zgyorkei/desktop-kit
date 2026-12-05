"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/sync/index.ts
var sync_exports = {};
__export(sync_exports, {
  BACKUP_CHANNELS: () => BACKUP_CHANNELS,
  BackupFeed: () => BackupFeed,
  COPY_FORMAT: () => COPY_FORMAT,
  DEFAULT_DATABASE: () => DEFAULT_DATABASE,
  MAX_BATCH: () => MAX_BATCH,
  OutcomeLog: () => OutcomeLog,
  PendingWrites: () => PendingWrites,
  backupBridge: () => backupBridge,
  chunk: () => chunk,
  classifyWriteError: () => classifyWriteError,
  commitWrites: () => commitWrites,
  countCopy: () => countCopy,
  downloadCopy: () => downloadCopy,
  emptyCopy: () => emptyCopy,
  fromPlain: () => fromPlain,
  isCollectionPath: () => isCollectionPath,
  isDocPath: () => isDocPath,
  isFirebaseUid: () => isFirebaseUid,
  isSyncCopy: () => isSyncCopy,
  openFirestore: () => openFirestore,
  outcomeKey: () => outcomeKey,
  parseFirebaseConfig: () => parseFirebaseConfig,
  pathsOf: () => pathsOf,
  readCopy: () => readCopy,
  restoreBatch: () => restoreBatch,
  restoreSteps: () => restoreSteps,
  sameStore: () => sameStore,
  sendWrite: () => sendWrite,
  stamped: () => stamped,
  storeFolder: () => storeFolder,
  storeKey: () => storeKey,
  storeOf: () => storeOf,
  toPlain: () => toPlain
});
module.exports = __toCommonJS(sync_exports);

// src/sync/config.ts
var DEFAULT_DATABASE = "(default)";
var PROJECT_RE = /^[a-z][a-z0-9-]{4,61}[a-z0-9]$/;
var DATABASE_RE = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,62}$/;
var text = (raw, key, required) => {
  const v = raw[key];
  if (v === void 0 || v === null || v === "") {
    if (required) throw new Error(`The Firebase config has no ${key}`);
    return void 0;
  }
  if (typeof v !== "string") throw new Error(`The Firebase config's ${key} is not text`);
  return v.trim();
};
function parseFirebaseConfig(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("The Firebase config is not an object");
  const r = raw;
  const config = {
    apiKey: text(r, "apiKey", true),
    authDomain: text(r, "authDomain", true),
    projectId: text(r, "projectId", true),
    appId: text(r, "appId", true)
  };
  if (!PROJECT_RE.test(config.projectId)) throw new Error("The Firebase config's projectId is not a project id");
  for (const key of ["storageBucket", "messagingSenderId"]) {
    const v = text(r, key, false);
    if (v) config[key] = v;
  }
  const database = text(r, "firestoreDatabaseId", false);
  if (database && database !== DEFAULT_DATABASE) {
    if (!DATABASE_RE.test(database)) throw new Error("The Firebase config's firestoreDatabaseId is not a database id");
    config.firestoreDatabaseId = database;
  }
  return config;
}
var storeOf = (config) => ({
  projectId: config.projectId,
  databaseId: config.firestoreDatabaseId || DEFAULT_DATABASE
});
var storeKey = (store) => `${store.projectId}/${store.databaseId}`;
var sameStore = (a, b) => a.projectId === b.projectId && a.databaseId === b.databaseId;
var isFirebaseUid = (uid) => typeof uid === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(uid) && !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(uid);
var storeFolder = (store) => `${store.projectId}~${store.databaseId === DEFAULT_DATABASE ? "default" : store.databaseId}`;

// src/sync/firestore.ts
function openFirestore(api, app, { databaseId, cache = "persistent" } = {}) {
  const database = databaseId && databaseId !== DEFAULT_DATABASE ? databaseId : void 0;
  const localCache = cache === "persistent" ? api.persistentLocalCache({ tabManager: api.persistentMultipleTabManager() }) : api.memoryLocalCache();
  try {
    return database ? api.initializeFirestore(app, { localCache }, database) : api.initializeFirestore(app, { localCache });
  } catch (err) {
    if (!/already been (called|started)|initializeFirestore\(\) has already/i.test(err instanceof Error ? err.message : String(err))) throw err;
    return database ? api.getFirestore(app, database) : api.getFirestore(app);
  }
}

// src/sync/writes.ts
var MAX_BATCH = 400;
function isDocPath(path) {
  const parts = path.split("/");
  return parts.length >= 2 && parts.length % 2 === 0 && parts.every((p) => p.length > 0 && p !== "." && p !== "..");
}
function isCollectionPath(path) {
  const parts = path.split("/");
  return parts.length % 2 === 1 && parts.every((p) => p.length > 0 && p !== "." && p !== "..");
}
function chunk(items, size = MAX_BATCH) {
  if (!Number.isInteger(size) || size < 1) throw new Error("A batch holds at least one write");
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
var stamped = (api, fields) => ({
  ...fields,
  updatedAt: api.serverTimestamp()
});
async function commitWrites(api, db, writes, { size = MAX_BATCH } = {}) {
  for (const w of writes) if (!isDocPath(w.path)) throw new Error(`Not a document path: ${w.path}`);
  const written = [];
  let batches = 0;
  for (const part of chunk(writes, size)) {
    const batch = api.writeBatch(db);
    for (const w of part) {
      const ref = api.doc(db, w.path);
      if (w.op === "set") {
        if (w.merge) batch.set(ref, w.data, { merge: true });
        else batch.set(ref, w.data);
      } else if (w.op === "update") batch.update(ref, w.data);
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

// src/sync/pending.ts
var PendingWrites = class {
  observed = /* @__PURE__ */ new Map();
  tracked = 0;
  earlier = false;
  listeners = /* @__PURE__ */ new Set();
  last = 0;
  /**
   * A snapshot from one of the app's listeners, under a key of its own (the collection's path). Listen with
   * `{ includeMetadataChanges: true }`, or the snapshot that clears the flag never arrives.
   */
  observe(key, snapshot) {
    const n = snapshot.docs ? snapshot.docs.filter((d) => d.metadata.hasPendingWrites).length : snapshot.metadata.hasPendingWrites ? 1 : 0;
    if (n) this.observed.set(key, n);
    else this.observed.delete(key);
    this.changed();
  }
  /** A listener the app stopped: its documents no longer count. */
  forget(key) {
    if (this.observed.delete(key)) this.changed();
  }
  /** A write this page made, counted until Firestore answers it (either way). */
  track(write) {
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
  start(api, db) {
    this.earlier = true;
    this.changed();
    const done = () => {
      this.earlier = false;
      this.changed();
    };
    return api.waitForPendingWrites(db).then(done, done);
  }
  count() {
    let observed = 0;
    for (const n of this.observed.values()) observed += n;
    return Math.max(observed, this.tracked, this.earlier ? 1 : 0);
  }
  /** Called with the count whenever it changes; returns the stop. */
  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  changed() {
    const n = this.count();
    if (n === this.last) return;
    this.last = n;
    for (const fn of this.listeners) fn(n);
  }
};

// src/sync/outcomes.ts
function classifyWriteError(err) {
  const code = typeof err?.code === "string" ? String(err.code).replace(/^firestore\//, "") : "unknown";
  if (code === "not-found") return { kind: "deleted-elsewhere", code };
  if (code === "permission-denied" || code === "invalid-argument" || code === "failed-precondition") return { kind: "refused", code };
  return { kind: "failed", code };
}
var outcomeKey = (storeKey2, uid) => `desktop-kit.sync.outcomes.${storeKey2}.${uid}`;
var OutcomeLog = class {
  constructor(o) {
    this.o = o;
    this.storage = o.storage ?? (typeof localStorage === "undefined" ? null : localStorage);
  }
  o;
  storage;
  listeners = /* @__PURE__ */ new Set();
  seq = 0;
  list() {
    try {
      const raw = this.storage?.getItem(this.o.key);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter(isOutcome) : [];
    } catch {
      return [];
    }
  }
  add(label, err) {
    const at = (this.o.now?.() ?? /* @__PURE__ */ new Date()).toISOString();
    const outcome = { id: `${Date.parse(at).toString(36)}-${(this.seq++).toString(36)}`, ...label, ...classifyWriteError(err), at };
    this.save([...this.list(), outcome].slice(-(this.o.keep ?? 50)));
    return outcome;
  }
  /** The user read it ("Forget it"). */
  forget(id) {
    this.save(this.list().filter((o) => o.id !== id));
  }
  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  save(list) {
    try {
      this.storage?.setItem(this.o.key, JSON.stringify(list));
    } catch {
    }
    for (const fn of this.listeners) fn(list);
  }
};
var isOutcome = (v) => !!v && typeof v === "object" && ["id", "what", "path", "kind", "code", "at"].every((k) => typeof v[k] === "string");
function sendWrite(write, label, { pending, outcomes }) {
  const p = pending ? pending.track(write) : write;
  p.catch((err) => outcomes?.add(label, err));
}

// src/sync/copy.ts
var COPY_FORMAT = "desktop-kit/sync-copy";
var emptyCopy = () => ({ format: COPY_FORMAT, version: 1, source: null, takenAt: (/* @__PURE__ */ new Date(0)).toISOString(), collections: {} });
function isSyncCopy(raw) {
  if (!raw || typeof raw !== "object") return false;
  const c = raw;
  if (c.format !== COPY_FORMAT || c.version !== 1 || typeof c.takenAt !== "string") return false;
  if (c.source !== null && !(c.source && typeof c.source.projectId === "string" && typeof c.source.databaseId === "string" && typeof c.source.uid === "string")) return false;
  if (!c.collections || typeof c.collections !== "object" || Array.isArray(c.collections)) return false;
  return Object.entries(c.collections).every(
    ([path, docs]) => isCollectionPath(path) && !!docs && typeof docs === "object" && !Array.isArray(docs) && Object.values(docs).every((d) => !!d && typeof d === "object" && !Array.isArray(d))
  );
}
var countCopy = (copy) => Object.values(copy.collections).reduce((n, docs) => n + Object.keys(docs).length, 0);
var pathsOf = (copy) => Object.entries(copy.collections).flatMap(([coll, docs]) => Object.keys(docs).map((id) => `${coll}/${id}`));
var splitDocPath = (path) => {
  const i = path.lastIndexOf("/");
  return [path.slice(0, i), path.slice(i + 1)];
};
var isTimestamp = (v) => typeof v.toDate === "function" && typeof v.seconds === "number" && typeof v.nanoseconds === "number";
var isRef = (v) => typeof v.path === "string" && "firestore" in v && typeof v.id === "string";
var isGeo = (v) => typeof v.latitude === "number" && typeof v.longitude === "number" && typeof v.isEqual === "function";
var isBytes = (v) => typeof v.toBase64 === "function" && typeof v.toUint8Array === "function";
function toPlain(value) {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(toPlain);
  if (isTimestamp(value)) return { $ts: [value.seconds, value.nanoseconds] };
  if (isRef(value)) return { $ref: value.path };
  if (isGeo(value)) return { $geo: [value.latitude, value.longitude] };
  if (isBytes(value)) return { $bytes: value.toBase64() };
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k] = toPlain(v);
  return out;
}
var oneKey = (v, key) => Object.keys(v).length === 1 && key in v;
function fromPlain(api, db, value) {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v2) => fromPlain(api, db, v2));
  const v = value;
  if (oneKey(v, "$ts") && Array.isArray(v.$ts)) return new api.Timestamp(Number(v.$ts[0]), Number(v.$ts[1]));
  if (oneKey(v, "$ref") && typeof v.$ref === "string") return api.doc(db, v.$ref);
  if (oneKey(v, "$geo") && Array.isArray(v.$geo)) return new api.GeoPoint(Number(v.$geo[0]), Number(v.$geo[1]));
  if (oneKey(v, "$bytes") && typeof v.$bytes === "string") return api.Bytes.fromBase64String(v.$bytes);
  const out = {};
  for (const [k, x] of Object.entries(v)) out[k] = fromPlain(api, db, x);
  return out;
}
async function readCopy(api, db, spec, now = /* @__PURE__ */ new Date()) {
  const copy = { format: COPY_FORMAT, version: 1, source: spec.source, takenAt: now.toISOString(), collections: {} };
  for (const coll of spec.collections ?? []) {
    if (!isCollectionPath(coll)) throw new Error(`Not a collection path: ${coll}`);
    const snap = await api.getDocsFromServer(api.collection(db, coll));
    const docs = {};
    for (const d of snap.docs) docs[d.id] = toPlain(d.data());
    copy.collections[coll] = docs;
  }
  for (const path of spec.docs ?? []) {
    if (!isDocPath(path)) throw new Error(`Not a document path: ${path}`);
    const snap = await api.getDocFromServer(api.doc(db, path));
    const [coll, id] = splitDocPath(path);
    copy.collections[coll] ??= {};
    if (snap.exists()) copy.collections[coll][id] = toPlain(snap.data());
  }
  return copy;
}
function restoreSteps(current, backup) {
  const out = [];
  for (const [coll, docs] of Object.entries(backup.collections)) {
    for (const [id, plain] of Object.entries(docs)) out.push({ op: "put", path: `${coll}/${id}`, plain });
  }
  for (const [coll, docs] of Object.entries(current.collections)) {
    const kept = backup.collections[coll] ?? {};
    for (const id of Object.keys(docs)) if (!(id in kept)) out.push({ op: "delete", path: `${coll}/${id}` });
  }
  return out;
}
function restoreBatch(api, db, current, backup, { restamp = ["updatedAt"] } = {}) {
  return restoreSteps(current, backup).map((s) => {
    if (s.op === "delete") return s;
    const data = fromPlain(api, db, s.plain);
    for (const field of restamp) if (field in data) data[field] = api.serverTimestamp();
    return { op: "set", path: s.path, data };
  });
}
function downloadCopy(copy, fileName, doc = document) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(copy, null, 2)], { type: "application/json" }));
  const a = doc.createElement("a");
  a.href = url;
  a.download = fileName.endsWith(".json") ? fileName : `${fileName}.json`;
  doc.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1e4);
}

// src/sync/backupFeed.ts
var BackupFeed = class {
  constructor(o) {
    this.o = o;
    for (const c of o.collections ?? []) {
      if (!isCollectionPath(c)) throw new Error(`Not a collection path: ${c}`);
      this.collections.set(c, null);
    }
    for (const d of o.docs ?? []) {
      if (!isDocPath(d)) throw new Error(`Not a document path: ${d}`);
      this.docs.set(d, void 0);
    }
    if (!this.collections.size && !this.docs.size) throw new Error("A backup feed needs a collection or a document");
  }
  o;
  collections = /* @__PURE__ */ new Map();
  docs = /* @__PURE__ */ new Map();
  timer = null;
  stopped = false;
  /** A snapshot of one of the named collections (listen with includeMetadataChanges, or the server's answer may never arrive). */
  collection(path, snap) {
    if (this.stopped || !this.collections.has(path) || snap.metadata.fromCache) return;
    const docs = {};
    for (const d of snap.docs) docs[d.id] = toPlain(d.data());
    this.collections.set(path, docs);
    this.schedule();
  }
  /** A snapshot of one of the named documents. */
  doc(path, snap) {
    if (this.stopped || !this.docs.has(path) || snap.metadata.fromCache) return;
    this.docs.set(path, snap.exists() ? toPlain(snap.data() ?? {}) : null);
    this.schedule();
  }
  /** Every named collection and document has had a server answer. */
  ready() {
    return [...this.collections.values()].every((v) => v !== null) && [...this.docs.values()].every((v) => v !== void 0);
  }
  /** The copy as the feed holds it now (null until ready). */
  copy() {
    if (!this.ready()) return null;
    const collections = {};
    for (const [path, docs] of this.collections) collections[path] = { ...docs };
    for (const [path, data] of this.docs) {
      const i = path.lastIndexOf("/");
      const coll = path.slice(0, i);
      collections[coll] ??= {};
      if (data) collections[coll][path.slice(i + 1)] = data;
    }
    return { format: COPY_FORMAT, version: 1, source: this.o.source, takenAt: (this.o.now?.() ?? /* @__PURE__ */ new Date()).toISOString(), collections };
  }
  /** Sends now, when ready (the app quitting, the user asking for a backup). */
  async flush() {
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
  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
  schedule() {
    if (!this.ready()) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.o.debounceMs ?? 1e4);
  }
};

// src/sync/channels.ts
var BACKUP_CHANNELS = {
  open: "desktop-kit:backup:open",
  put: "desktop-kit:backup:put",
  status: "desktop-kit:backup:status",
  confirmHeld: "desktop-kit:backup:confirm-held",
  dropHeld: "desktop-kit:backup:drop-held",
  list: "desktop-kit:backup:list",
  read: "desktop-kit:backup:read",
  saveNamed: "desktop-kit:backup:save-named"
};
function backupBridge(invoke) {
  const call = (channel, ...args) => invoke(channel, ...args);
  return {
    open: (uid) => call(BACKUP_CHANNELS.open, uid),
    put: (copy) => call(BACKUP_CHANNELS.put, copy),
    status: () => call(BACKUP_CHANNELS.status),
    confirmHeld: () => call(BACKUP_CHANNELS.confirmHeld),
    dropHeld: () => call(BACKUP_CHANNELS.dropHeld),
    list: () => call(BACKUP_CHANNELS.list),
    read: (name) => call(BACKUP_CHANNELS.read, name),
    saveNamed: (label, copy) => call(BACKUP_CHANNELS.saveNamed, label, copy)
  };
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  BACKUP_CHANNELS,
  BackupFeed,
  COPY_FORMAT,
  DEFAULT_DATABASE,
  MAX_BATCH,
  OutcomeLog,
  PendingWrites,
  backupBridge,
  chunk,
  classifyWriteError,
  commitWrites,
  countCopy,
  downloadCopy,
  emptyCopy,
  fromPlain,
  isCollectionPath,
  isDocPath,
  isFirebaseUid,
  isSyncCopy,
  openFirestore,
  outcomeKey,
  parseFirebaseConfig,
  pathsOf,
  readCopy,
  restoreBatch,
  restoreSteps,
  sameStore,
  sendWrite,
  stamped,
  storeFolder,
  storeKey,
  storeOf,
  toPlain
});
