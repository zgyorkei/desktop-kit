"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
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
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/drive/desktop/index.ts
var desktop_exports = {};
__export(desktop_exports, {
  DriveWorker: () => DriveWorker,
  Inbox: () => Inbox,
  MAX_REJECTED_BATCHES: () => MAX_REJECTED_BATCHES,
  MailboxState: () => MailboxState,
  Publisher: () => Publisher,
  detailSignature: () => detailSignature
});
module.exports = __toCommonJS(desktop_exports);

// src/drive/desktop/source.ts
function detailSignature(rows) {
  const last = rows.length ? rows[rows.length - 1] : null;
  return `${rows.length}:${typeof last?.id === "string" ? last.id : ""}`;
}

// src/drive/desktop/state.ts
var import_node_path2 = __toESM(require("path"), 1);

// src/store/files.ts
var import_node_crypto = require("crypto");
var import_node_fs = __toESM(require("fs"), 1);
var import_node_path = __toESM(require("path"), 1);
var RETRY_CODES = /* @__PURE__ */ new Set(["EPERM", "EBUSY", "EACCES"]);
var RETRY_DELAYS_MS = [20, 50, 100, 200, 400, 800, 1e3];
var isRetryable = (err) => RETRY_CODES.has(err?.code ?? "");
var tmpName = (file) => `${file}.${(0, import_node_crypto.randomBytes)(6).toString("hex")}.tmp`;
async function writeFileAtomic(file, data) {
  await import_node_fs.default.promises.mkdir(import_node_path.default.dirname(file), { recursive: true });
  const tmp = tmpName(file);
  const handle = await import_node_fs.default.promises.open(tmp, "w");
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
  for (let attempt = 0; ; attempt++) {
    try {
      await import_node_fs.default.promises.rename(tmp, file);
      return;
    } catch (err) {
      if (!isRetryable(err) || attempt >= RETRY_DELAYS_MS.length) {
        await import_node_fs.default.promises.rm(tmp, { force: true });
        throw err;
      }
      await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
    }
  }
}
async function readJsonFile(file, warn) {
  let text;
  try {
    text = await import_node_fs.default.promises.readFile(file, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
  try {
    return JSON.parse(text);
  } catch {
    const aside = `${file}.corrupt-${Date.now()}`;
    await import_node_fs.default.promises.rename(file, aside).catch(() => {
    });
    warn?.(`${import_node_path.default.basename(file)} did not parse; kept as ${import_node_path.default.basename(aside)}`);
    return null;
  }
}

// src/drive/desktop/state.ts
var MAX_REJECTED_BATCHES = 50;
var MailboxState = class _MailboxState {
  constructor(file, data) {
    this.file = file;
    this.data = data;
  }
  file;
  data;
  writing = Promise.resolve();
  /** Reads <accountDir>/<file>; lego-tracker's own drive.json (its `history`) reads as the details. */
  static async load(accountDir, file = "drive.json") {
    const full = import_node_path2.default.join(accountDir, file);
    const v = await readJsonFile(full);
    return new _MailboxState(full, {
      fileIds: v?.fileIds ?? {},
      applied: Array.isArray(v?.applied) ? v.applied : [],
      rejected: v?.rejected ?? {},
      details: v?.details ?? v?.history ?? {}
    });
  }
  noteRejected(batchId, rejected) {
    if (!rejected.length) return;
    const entries = Object.entries({ ...this.data.rejected, [batchId]: rejected });
    this.data.rejected = Object.fromEntries(entries.slice(-MAX_REJECTED_BATCHES));
  }
  save() {
    const json = JSON.stringify(this.data);
    this.writing = this.writing.then(
      () => writeFileAtomic(this.file, json),
      () => writeFileAtomic(this.file, json)
    );
    return this.writing;
  }
};

// src/drive/client.ts
var API = "https://www.googleapis.com/drive/v3/files";
var UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
var FIELDS = "id,name,modifiedTime,size";
var DriveError = class extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
    this.name = "DriveError";
  }
  status;
};
var bytesOf = (body) => typeof body === "string" ? new TextEncoder().encode(body) : body;
function createDriveClient(getToken, fetchImpl = fetch) {
  async function call(url, init = {}) {
    for (let attempt = 0; ; attempt++) {
      const token = await getToken({ refresh: attempt > 0 });
      const res = await fetchImpl(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } });
      if (res.status === 401 && attempt === 0) continue;
      if (res.ok || res.status === 204) return res;
      let message = `${res.status}`;
      try {
        const j = await res.json();
        message = j.error?.message ?? message;
      } catch {
      }
      throw new DriveError(res.status, `Google Drive: ${message}`);
    }
  }
  return {
    async list(prefix) {
      const files = [];
      let pageToken;
      do {
        const q = new URLSearchParams({
          spaces: "appDataFolder",
          fields: `nextPageToken,files(${FIELDS})`,
          pageSize: "1000",
          ...prefix ? { q: `name contains '${prefix.replace(/['\\]/g, "\\$&")}'` } : {},
          ...pageToken ? { pageToken } : {}
        });
        const j = await (await call(`${API}?${q}`)).json();
        files.push(...j.files ?? []);
        pageToken = j.nextPageToken;
      } while (pageToken);
      return prefix ? files.filter((f) => f.name.startsWith(prefix)) : files;
    },
    async download(id) {
      const res = await call(`${API}/${encodeURIComponent(id)}?alt=media`);
      return new Uint8Array(await res.arrayBuffer());
    },
    async create(name, body, mimeType) {
      const boundary = `dk${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
      const meta = JSON.stringify({ name, parents: ["appDataFolder"] });
      const multipart = new Blob([
        `--${boundary}\r
Content-Type: application/json; charset=UTF-8\r
\r
${meta}\r
`,
        `--${boundary}\r
Content-Type: ${mimeType}\r
\r
`,
        bytesOf(body),
        `\r
--${boundary}--`
      ]);
      const res = await call(`${UPLOAD}?uploadType=multipart&fields=${FIELDS}`, {
        method: "POST",
        headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
        body: multipart
      });
      return await res.json();
    },
    async update(id, body, mimeType) {
      const res = await call(`${UPLOAD}/${encodeURIComponent(id)}?uploadType=media&fields=${FIELDS}`, {
        method: "PATCH",
        headers: { "Content-Type": mimeType },
        body: new Blob([bytesOf(body)])
      });
      return await res.json();
    },
    async remove(id) {
      try {
        await call(`${API}/${encodeURIComponent(id)}`, { method: "DELETE" });
      } catch (err) {
        if (err instanceof DriveError && err.status === 404) return;
        throw err;
      }
    }
  };
}

// src/drive/layout.ts
var LAYOUT_VERSION = 1;
var SNAPSHOT_FILE = "snapshot.json.gz";
var STATUS_FILE = "status.json";
var REPLY_PREFIX = "reply-";
var OPS_PREFIX = "ops-";
var BATCH_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
var DETAIL_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
var detailFile = (prefix, id) => `${prefix}${id}.json.gz`;
var replyFile = (requestId) => `${REPLY_PREFIX}${requestId}.json`;
var HEARTBEAT_MS = 2 * 60 * 1e3;
var STALE_MS = 5 * 60 * 1e3;
var MAX_APPLIED = 500;
var OPS_RE = /^ops-(\d{1,16})-([A-Za-z0-9_-]{8,64})\.json$/;
function parseOpsFile(name) {
  const m = OPS_RE.exec(name);
  if (!m || !BATCH_ID_RE.test(m[2])) return null;
  return { at: Number(m[1]), batchId: m[2] };
}
function parseDetailFile(prefix, name) {
  if (!name.startsWith(prefix) || !name.endsWith(".json.gz")) return null;
  const id = name.slice(prefix.length, -".json.gz".length);
  return DETAIL_ID_RE.test(id) ? id : null;
}
function pendingBatches(files, applied) {
  const done = new Set(applied);
  return files.map((f) => {
    const p = parseOpsFile(f.name);
    return p ? { ...f, ...p } : null;
  }).filter((f) => !!f && !done.has(f.batchId)).sort((a, b) => a.at - b.at || a.batchId.localeCompare(b.batchId));
}
var ms = (iso) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : null;
};
function isFresh(status, now = Date.now()) {
  const t = ms(status?.heartbeatAt);
  return t !== null && now - t < STALE_MS && t - now < STALE_MS;
}
function anotherPublisher(status, self, now = Date.now()) {
  return !!status && status.publisher !== self && isFresh(status, now);
}
function remember(ids, id, max = MAX_APPLIED) {
  const out = ids.filter((x) => x !== id);
  out.push(id);
  return out.slice(-max);
}
async function pipe(bytes, stream) {
  const out = new Blob([bytes]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}
var encodeJson = (value) => new TextEncoder().encode(JSON.stringify(value));
var decodeJson = (bytes) => JSON.parse(new TextDecoder().decode(bytes));
var encodeJsonGz = (value) => pipe(encodeJson(value), new CompressionStream("gzip"));

// src/drive/desktop/publisher.ts
var SNAPSHOT_EVERY_MS = 1e4;
var DETAIL_EVERY_MS = 3e3;
var GZIP = "application/gzip";
var JSON_TYPE = "application/json";
var Publisher = class {
  constructor(drive, source, state, o, events) {
    this.drive = drive;
    this.source = source;
    this.state = state;
    this.o = o;
    this.events = events;
    this.prefix = o.detailPrefix ?? "detail-";
  }
  drive;
  source;
  state;
  o;
  events;
  paused = false;
  stopped = false;
  lastPublish = 0;
  snapshotTimer = null;
  timers = [];
  detailQueue = /* @__PURE__ */ new Set();
  detailBusy = false;
  publishing = Promise.resolve();
  offs = [];
  prefix;
  async start() {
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
  stop() {
    this.stopped = true;
    for (const t of this.timers) clearInterval(t);
    if (this.snapshotTimer) clearTimeout(this.snapshotTimer);
    for (const off of this.offs) off();
  }
  /** Publishes after a change, at most every 10 s. */
  schedule() {
    if (this.stopped || this.snapshotTimer) return;
    const wait = Math.max(0, this.lastPublish + SNAPSHOT_EVERY_MS - Date.now());
    this.snapshotTimer = setTimeout(() => {
      this.snapshotTimer = null;
      void this.publishNow().catch((err) => this.events.failed(err));
    }, wait);
  }
  /** Publishes the snapshot now (after a batch was applied, say). */
  publishNow() {
    if (this.snapshotTimer) clearTimeout(this.snapshotTimer);
    this.snapshotTimer = null;
    const run = async () => {
      if (this.stopped || this.paused || !this.source.isOpen()) return;
      const details = {};
      for (const [id, sig] of Object.entries(this.state.data.details)) {
        const [rows, lastId] = sig.split(":");
        details[id] = { rows: Number(rows) || 0, lastId: lastId || null };
      }
      const base = {
        version: LAYOUT_VERSION,
        publishedAt: (/* @__PURE__ */ new Date()).toISOString(),
        publisher: this.o.self.id,
        mode: this.o.mode,
        applied: this.state.data.applied,
        rejected: this.state.data.rejected
      };
      const snapshot = { ...this.source.snapshot(), ...base, [this.o.detailsKey ?? "details"]: details };
      await this.put(SNAPSHOT_FILE, await encodeJsonGz(snapshot), GZIP);
      this.lastPublish = Date.now();
      this.events.published(base.publishedAt);
    };
    this.publishing = this.publishing.then(run, run);
    return this.publishing;
  }
  /** Writes (or rewrites) a file by name, remembering its id; a file gone from the folder is made again. */
  async put(name, bytes, mimeType) {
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
  async heartbeat() {
    try {
      const wiped = await this.syncFileIds();
      await this.checkOthers();
      if (this.paused) return;
      await this.writeStatus();
      if (wiped) {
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
  async syncFileIds() {
    const files = await this.drive.list();
    const had = this.state.data.fileIds[SNAPSHOT_FILE];
    const ids = {};
    for (const f of files) if (!ids[f.name]) ids[f.name] = f.id;
    this.state.data.fileIds = ids;
    for (const id of Object.keys(this.state.data.details)) if (!ids[detailFile(this.prefix, id)]) delete this.state.data.details[id];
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
  async checkOthers() {
    const id = this.state.data.fileIds[STATUS_FILE];
    let status = null;
    if (id) {
      try {
        status = decodeJson(await this.drive.download(id));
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
  writeStatus() {
    const status = {
      version: LAYOUT_VERSION,
      publisher: this.o.self.id,
      publisherName: this.o.self.name,
      heartbeatAt: (/* @__PURE__ */ new Date()).toISOString(),
      mode: this.o.mode,
      appVersion: this.o.appVersion
    };
    return this.put(STATUS_FILE, encodeJson(status), JSON_TYPE);
  }
  /** Every detail id is checked again (start, a resume, a wiped folder). */
  queueAllDetails() {
    if (!this.source.isOpen()) return;
    for (const id of this.source.detailIds()) this.detailQueue.add(id);
  }
  /** Publishes every waiting detail file now, one after another. */
  async drainDetails() {
    while (this.detailQueue.size && !this.stopped && !this.paused) {
      const before = this.detailQueue.size;
      await this.nextDetail();
      if (this.detailQueue.size === before) break;
    }
  }
  /** One detail file, if it changed since it was last published. */
  async nextDetail() {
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
        this.schedule();
      }
      this.detailQueue.delete(id);
    } catch (err) {
      this.events.failed(err);
    } finally {
      this.detailBusy = false;
    }
  }
};

// src/drive/desktop/inbox.ts
var POLL_MS = 15e3;
var Inbox = class {
  constructor(drive, source, validate, state, publisher, events) {
    this.drive = drive;
    this.source = source;
    this.validate = validate;
    this.state = state;
    this.publisher = publisher;
    this.events = events;
  }
  drive;
  source;
  validate;
  state;
  publisher;
  events;
  timer = null;
  busy = false;
  stopped = false;
  start() {
    void this.poll();
    this.timer = setInterval(() => void this.poll(), POLL_MS);
  }
  stop() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
  }
  /** Checks for batches now (and is what the timer runs). */
  async poll() {
    if (this.busy || this.stopped || this.publisher.paused || !this.source.isOpen()) return;
    this.busy = true;
    try {
      const files = await this.drive.list(OPS_PREFIX);
      for (const f of files) {
        const p = parseOpsFile(f.name);
        if (p && this.state.data.applied.includes(p.batchId)) await this.drive.remove(f.id);
      }
      for (const f of pendingBatches(files, this.state.data.applied)) {
        if (this.stopped) break;
        await this.take(f.id, f.batchId);
      }
    } catch (err) {
      this.events.failed(err);
    } finally {
      this.busy = false;
    }
  }
  async take(fileId, batchId) {
    let parsed = null;
    try {
      parsed = decodeJson(await this.drive.download(fileId));
    } catch {
    }
    const checked = this.validate(parsed);
    let rejected;
    if ("error" in checked || checked.batchId !== batchId) {
      rejected = [{ index: -1, reason: "error" in checked ? checked.error : "The batch id does not match its file" }];
    } else {
      const result = await this.source.applyBatch(checked.batch);
      rejected = [...checked.rejected ?? [], ...result.rejected].sort((a, b) => a.index - b.index);
      for (const request of result.requests) this.events.request(request);
    }
    this.state.data.applied = remember(this.state.data.applied, batchId);
    this.state.noteRejected(batchId, rejected);
    await this.state.save();
    await this.publisher.publishNow();
    await this.drive.remove(fileId);
  }
  /** How a request a website made went. */
  reply(requestId, status, error) {
    const reply = { requestId, status, at: (/* @__PURE__ */ new Date()).toISOString(), ...error ? { error: error.slice(0, 300) } : {} };
    return this.publisher.put(replyFile(requestId), encodeJson(reply), "application/json");
  }
};

// src/drive/desktop/worker.ts
var import_node_events = require("events");
var import_node_crypto3 = require("crypto");
var import_node_os = __toESM(require("os"), 1);

// src/google-signin/oauth.ts
var import_node_crypto2 = require("crypto");
var import_node_fs2 = require("fs");
var import_node_http = __toESM(require("http"), 1);
var DRIVE_APPDATA_SCOPE = "https://www.googleapis.com/auth/drive.appdata";
var SIGN_IN_TIMEOUT_MS = 5 * 60 * 1e3;

// src/drive/desktop/worker.ts
var RETRY_MS = 6e4;
var DriveWorker = class extends import_node_events.EventEmitter {
  constructor(source, session, o) {
    super();
    this.source = source;
    this.session = session;
    this.o = o;
    this.offs.push(source.onOpened(() => void this.update()), session.onChange(() => void this.update()));
  }
  source;
  session;
  o;
  current = null;
  starting = null;
  retryTimer = null;
  self = null;
  value = { state: "off", account: null, lastPublishedAt: null, otherPublisher: null, detail: null };
  offs = [];
  status() {
    return this.value;
  }
  set(patch) {
    this.value = { ...this.value, ...patch };
    this.emit("status", this.value);
  }
  /** Starts, stops or switches the mailbox to match the settings, the session and the open copy. */
  async update() {
    const account = this.session.account();
    const hasDrive = !!account && this.session.hasScope(this.o.scope ?? DRIVE_APPDATA_SCOPE);
    const open = this.source.accountId();
    const on = this.o.settings().drive;
    const want = on && account && hasDrive && open && open === account.sub ? open : null;
    if (this.current && this.current.account !== want) this.stop();
    if (!on) return this.set({ state: "off", account: null, detail: null });
    if (!account || !hasDrive) return this.set({ state: "not-connected", account: account?.email ?? null, detail: null });
    if (open && open !== account.sub) return this.set({ state: "wrong-account", account: account.email, detail: null });
    if (!want) return this.set({ state: "starting", account: account.email });
    if (this.current || this.starting === want) return;
    await this.start(want, account.email);
  }
  async start(account, email) {
    this.starting = account;
    this.set({ state: "starting", account: email, detail: null, otherPublisher: null });
    try {
      const dir = this.source.accountDir();
      if (!dir) throw new Error("No copy is open");
      const state = await MailboxState.load(dir);
      const drive = this.o.client ?? createDriveClient((t) => this.session.accessToken(t));
      const publisher = new Publisher(
        drive,
        this.source,
        state,
        {
          self: await this.identity(),
          mode: this.o.settings().mode,
          appVersion: this.o.appVersion,
          ...this.o.detailPrefix ? { detailPrefix: this.o.detailPrefix } : {},
          ...this.o.detailsKey ? { detailsKey: this.o.detailsKey } : {}
        },
        {
          published: (at) => this.set({ state: "publishing", lastPublishedAt: at, otherPublisher: null, detail: null }),
          paused: (name) => this.set({ state: "paused", otherPublisher: name }),
          failed: (err) => this.failed(err)
        }
      );
      const inbox = new Inbox(drive, this.source, this.o.validate, state, publisher, {
        request: (r) => this.emit("request", r),
        failed: (err) => this.failed(err)
      });
      await publisher.start();
      if (this.starting !== account) {
        publisher.stop();
        return;
      }
      inbox.start();
      this.current = { account, publisher, inbox };
      if (!publisher.paused) this.set({ state: "publishing" });
    } catch (err) {
      this.failed(err);
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        void this.update();
      }, RETRY_MS);
    } finally {
      if (this.starting === account) this.starting = null;
    }
  }
  stop() {
    this.starting = null;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.current?.inbox.stop();
    this.current?.publisher.stop();
    this.current = null;
  }
  /** Stops for good: the listeners on the copy and the session go too. */
  close() {
    this.stop();
    for (const off of this.offs.splice(0)) off();
  }
  /** How a request asked for over Drive went (the page reports it). */
  async reply(requestId, status, error) {
    await this.current?.inbox.reply(requestId, status, error);
  }
  failed(err) {
    const detail = err instanceof Error ? err.message : String(err);
    this.set({ state: "error", detail: detail.slice(0, 300) });
  }
  /** This install's id and the PC's name, made once. */
  async identity() {
    if (this.self) return this.self;
    const saved = await readJsonFile(this.o.selfFile);
    this.self = saved?.id && /^[0-9a-f]{16,64}$/.test(saved.id) ? { id: saved.id, name: saved.name || import_node_os.default.hostname() } : { id: (0, import_node_crypto3.randomBytes)(16).toString("hex"), name: import_node_os.default.hostname() };
    if (!saved?.id) await writeFileAtomic(this.o.selfFile, JSON.stringify(this.self));
    return this.self;
  }
};
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  DriveWorker,
  Inbox,
  MAX_REJECTED_BATCHES,
  MailboxState,
  Publisher,
  detailSignature
});
