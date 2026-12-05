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

// src/sync/desktop/index.ts
var desktop_exports = {};
__export(desktop_exports, {
  BACKUP_CHANNELS: () => BACKUP_CHANNELS,
  BackupWriter: () => BackupWriter,
  handleBackupIpc: () => handleBackupIpc,
  massDrop: () => massDrop
});
module.exports = __toCommonJS(desktop_exports);

// src/sync/desktop/backupWriter.ts
var import_node_events2 = require("events");
var import_node_fs3 = __toESM(require("fs"), 1);
var import_node_path3 = __toESM(require("path"), 1);

// src/store/accountStore.ts
var import_node_events = require("events");
var import_node_fs2 = __toESM(require("fs"), 1);
var import_node_path2 = __toESM(require("path"), 1);

// src/store/files.ts
var import_node_crypto = require("crypto");
var import_node_fs = __toESM(require("fs"), 1);
var import_node_path = __toESM(require("path"), 1);
var RETRY_CODES = /* @__PURE__ */ new Set(["EPERM", "EBUSY", "EACCES"]);
var RETRY_DELAYS_MS = [20, 50, 100, 200, 400, 800, 1e3];
var isRetryable = (err) => RETRY_CODES.has(err?.code ?? "");
var tmpName = (file) => `${file}.${(0, import_node_crypto.randomBytes)(6).toString("hex")}.tmp`;
var sleepSync = (ms) => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};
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
function writeFileAtomicSync(file, data) {
  import_node_fs.default.mkdirSync(import_node_path.default.dirname(file), { recursive: true });
  const tmp = tmpName(file);
  const fd = import_node_fs.default.openSync(tmp, "w");
  try {
    import_node_fs.default.writeFileSync(fd, data);
    import_node_fs.default.fsyncSync(fd);
  } finally {
    import_node_fs.default.closeSync(fd);
  }
  for (let attempt = 0; ; attempt++) {
    try {
      import_node_fs.default.renameSync(tmp, file);
      return;
    } catch (err) {
      if (!isRetryable(err) || attempt >= RETRY_DELAYS_MS.length) {
        import_node_fs.default.rmSync(tmp, { force: true });
        throw err;
      }
      sleepSync(RETRY_DELAYS_MS[attempt]);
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
function localDay(at) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}
async function rotateDailyBackup(file, backupDir, day, keep = 7) {
  const base = import_node_path.default.basename(file, import_node_path.default.extname(file));
  const name = (d) => `${base}-${d}.bak`;
  await import_node_fs.default.promises.mkdir(backupDir, { recursive: true });
  const today = import_node_path.default.join(backupDir, name(day));
  if (!import_node_fs.default.existsSync(today) && import_node_fs.default.existsSync(file)) await import_node_fs.default.promises.copyFile(file, today);
  const pattern = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-(\\d{4}-\\d{2}-\\d{2})\\.bak$`);
  const days = (await import_node_fs.default.promises.readdir(backupDir)).map((f) => f.match(pattern)?.[1]).filter((d) => !!d).sort();
  for (const old of days.slice(0, Math.max(0, days.length - keep))) {
    await import_node_fs.default.promises.rm(import_node_path.default.join(backupDir, name(old)), { force: true });
  }
  return days.length ? days[days.length - 1] : null;
}

// src/store/accountStore.ts
var isGoogleSub = (sub) => typeof sub === "string" && /^[0-9]{1,64}$/.test(sub);
var AccountStore = class extends import_node_events.EventEmitter {
  constructor(o) {
    super();
    this.o = o;
    this.current = o.empty();
    this.now = o.now ?? (() => /* @__PURE__ */ new Date());
  }
  o;
  account = null;
  current;
  /** How many things the copy on disk shows (the guard). */
  countOnDisk = 0;
  /** The user emptied the copy: the next write may be empty. */
  allowEmptyOnce = false;
  unsaved = false;
  persistTimer = null;
  writing = Promise.resolve();
  tasks = Promise.resolve();
  changes = { changed: /* @__PURE__ */ new Set(), removed: /* @__PURE__ */ new Set() };
  changeTimer = null;
  lastWrittenAt = null;
  lastBackupDay = null;
  error = null;
  now;
  get dir() {
    if (!this.account) throw new Error("No copy is open");
    return import_node_path2.default.join(this.o.root, this.account);
  }
  get stateFile() {
    return import_node_path2.default.join(this.dir, "state.json");
  }
  get backupDir() {
    return import_node_path2.default.join(this.dir, "backup");
  }
  /** Opens an account's copy, writing out the one open before. Emits 'opened' with the account. */
  async open(account) {
    if (!(this.o.isAccount ?? isGoogleSub)(account)) throw new Error("Not a Google account id");
    if (this.account === account) return this.status();
    await this.flush();
    this.account = account;
    const loaded = this.o.load(await readJsonFile(this.stateFile, this.o.warn));
    this.current = loaded ?? this.o.empty();
    this.countOnDisk = loaded ? this.o.count(loaded) : 0;
    this.unsaved = false;
    this.error = null;
    this.lastBackupDay = await rotateDailyBackup(this.stateFile, this.backupDir, localDay(this.now()), this.o.backupsKept);
    this.emit("opened", account);
    return this.status();
  }
  isOpen() {
    return this.account !== null;
  }
  accountId() {
    return this.account;
  }
  /** The open account's folder, for files kept beside the copy (the Drive mailbox's drive.json). */
  accountDir() {
    return this.account ? this.dir : null;
  }
  /** The state now. */
  get state() {
    if (!this.account) throw new Error("No copy is open");
    return this.current;
  }
  /**
   * A change the app's reducer made: kept, written after a quiet moment, told to the page. `emptied` says the user
   * emptied the copy (deleted the last things), so the next write may show nothing.
   */
  commit(result, { emptied = false } = {}) {
    if (!this.account) throw new Error("No copy is open");
    if (emptied) this.allowEmptyOnce = true;
    if (result.state === this.current && !result.changed?.length && !result.removed?.length) return;
    this.current = result.state;
    this.schedulePersist();
    this.queueChange(result.changed ?? [], result.removed ?? []);
  }
  /** One task at a time on the account's side files (lego-tracker: the history queue), in order; a failed one does not stop the next. */
  run(task) {
    const result = this.tasks.then(task, task);
    this.tasks = result.catch(() => {
    });
    return result;
  }
  /** A side file's path inside the open account's folder; anything that would leave it is refused. */
  file(...parts) {
    const dir = this.dir;
    const target = import_node_path2.default.resolve(dir, ...parts);
    if (!target.toLowerCase().startsWith(`${import_node_path2.default.resolve(dir).toLowerCase()}${import_node_path2.default.sep}`)) throw new Error("A side file must stay in the account folder");
    return target;
  }
  /** A side file read as JSON (null when missing; a broken one set aside). */
  readSide(...parts) {
    return readJsonFile(this.file(...parts), this.o.warn);
  }
  /** A side file written atomically as JSON. */
  writeSide(value, ...parts) {
    return writeFileAtomic(this.file(...parts), JSON.stringify(value));
  }
  /** Moves a side file into <its folder>/removed/<name>-<time><ext> instead of deleting it: removals can be mistakes. */
  async setAside(...parts) {
    const file = this.file(...parts);
    if (!import_node_fs2.default.existsSync(file)) return false;
    const aside = import_node_path2.default.join(import_node_path2.default.dirname(file), "removed");
    const ext = import_node_path2.default.extname(file);
    await import_node_fs2.default.promises.mkdir(aside, { recursive: true });
    try {
      await import_node_fs2.default.promises.rename(file, import_node_path2.default.join(aside, `${import_node_path2.default.basename(file, ext)}-${Date.now()}${ext}`));
      return true;
    } catch (err) {
      this.o.warn?.(`could not set ${import_node_path2.default.basename(file)} aside: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }
  status() {
    return {
      account: this.account,
      dir: this.account ? this.dir : null,
      count: this.account ? this.o.count(this.current) : 0,
      lastWrittenAt: this.lastWrittenAt,
      lastBackupDay: this.lastBackupDay,
      error: this.error
    };
  }
  /** Writes anything pending now. */
  async flush() {
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = null;
    if (this.unsaved) await this.persist();
    await this.writing;
  }
  /** The last write as the app quits: synchronous, so it completes before the process ends. */
  flushSync() {
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = null;
    if (!this.unsaved || !this.account || !this.mayWrite()) return;
    try {
      writeFileAtomicSync(this.stateFile, JSON.stringify(this.current));
      this.markWritten();
    } catch (err) {
      this.o.warn?.(`the final write failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  schedulePersist() {
    this.unsaved = true;
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.persist();
    }, this.o.persistDebounceMs ?? 1e3);
  }
  /** The empty-over-non-empty guard: a copy that shows something is never replaced by one that shows nothing, unless the user emptied it. */
  mayWrite() {
    if (this.o.count(this.current) === 0 && this.countOnDisk > 0 && !this.allowEmptyOnce) {
      this.error = `Did not replace the copy of ${this.countOnDisk} ${this.o.noun ?? "items"} on this PC with an empty one.`;
      this.o.warn?.(this.error);
      return false;
    }
    return true;
  }
  markWritten() {
    this.countOnDisk = this.o.count(this.current);
    this.allowEmptyOnce = false;
    this.unsaved = false;
    this.lastWrittenAt = this.now().toISOString();
    this.error = null;
  }
  persist() {
    const write = async () => {
      if (!this.account || !this.unsaved) return;
      try {
        if (!this.mayWrite()) return;
        const json = JSON.stringify(this.current);
        try {
          this.lastBackupDay = await rotateDailyBackup(this.stateFile, this.backupDir, localDay(this.now()), this.o.backupsKept);
          await writeFileAtomic(this.stateFile, json);
          this.markWritten();
        } catch (err) {
          this.error = `Could not write the copy on this PC: ${err instanceof Error ? err.message : String(err)}`;
          this.o.warn?.(this.error);
        }
      } finally {
        this.queueChange([], []);
      }
    };
    this.writing = this.writing.then(write, write);
    return this.writing;
  }
  queueChange(changed, removed) {
    for (const id of changed) this.changes.changed.add(id);
    for (const id of removed) this.changes.removed.add(id);
    if (this.changeTimer) return;
    this.changeTimer = setTimeout(() => {
      this.changeTimer = null;
      const change = { changed: [...this.changes.changed], removed: [...this.changes.removed], status: this.status() };
      this.changes = { changed: /* @__PURE__ */ new Set(), removed: /* @__PURE__ */ new Set() };
      this.emit("change", change);
    }, this.o.changeCoalesceMs ?? 150);
  }
};

// src/sync/config.ts
var DEFAULT_DATABASE = "(default)";
var sameStore = (a, b) => a.projectId === b.projectId && a.databaseId === b.databaseId;
var isFirebaseUid = (uid) => typeof uid === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(uid) && !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(uid);
var storeFolder = (store) => `${store.projectId}~${store.databaseId === DEFAULT_DATABASE ? "default" : store.databaseId}`;

// src/sync/writes.ts
function isCollectionPath(path4) {
  const parts = path4.split("/");
  return parts.length % 2 === 1 && parts.every((p) => p.length > 0 && p !== "." && p !== "..");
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
    ([path4, docs]) => isCollectionPath(path4) && !!docs && typeof docs === "object" && !Array.isArray(docs) && Object.values(docs).every((d) => !!d && typeof d === "object" && !Array.isArray(d))
  );
}
var countCopy = (copy) => Object.values(copy.collections).reduce((n, docs) => n + Object.keys(docs).length, 0);
var pathsOf = (copy) => Object.entries(copy.collections).flatMap(([coll, docs]) => Object.keys(docs).map((id) => `${coll}/${id}`));

// src/sync/desktop/backupWriter.ts
function massDrop(current, next) {
  const nextPaths = new Set(pathsOf(next));
  const total = countCopy(current);
  const removed = pathsOf(current).filter((p) => !nextPaths.has(p)).length;
  return { removed, total, hold: removed > Math.max(3, Math.ceil(total * 0.1)) || total > 0 && nextPaths.size === 0 };
}
var NAMED_RE = /^before-[a-z0-9-]{1,40}-\d{8}-\d{6}\.json$/;
var DAILY_RE = /^state-\d{4}-\d{2}-\d{2}\.bak$/;
var stamp = (d) => d.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
var BackupWriter = class extends import_node_events2.EventEmitter {
  constructor(o) {
    super();
    this.o = o;
    this.now = o.now ?? (() => /* @__PURE__ */ new Date());
    const opts = {
      root: import_node_path3.default.join(o.root, storeFolder(o.store)),
      empty: emptyCopy,
      load: (raw) => isSyncCopy(raw) ? raw : null,
      count: countCopy,
      noun: o.noun ?? "documents",
      isAccount: isFirebaseUid,
      now: this.now,
      warn: o.warn,
      persistDebounceMs: o.persistDebounceMs,
      backupsKept: o.backupsKept
    };
    this.store = new AccountStore(opts);
    this.store.on("change", () => this.emit("status", this.status()));
  }
  o;
  store;
  held = null;
  refusal = null;
  now;
  /** Opens the signed-in account's backup by its Firebase Auth uid (the copies' source.uid). */
  async open(uid) {
    if (!isFirebaseUid(uid)) throw new Error("Not a Firebase Auth uid that is safe as a folder name");
    if (this.store.accountId() !== uid) this.held = null;
    await this.store.open(uid);
    return this.status();
  }
  /** A copy from the page: kept, held, or refused (the status says which). */
  put(raw) {
    this.refusal = null;
    if (!this.store.isOpen()) return this.refuse("No account is open for the backup.");
    if (!isSyncCopy(raw) || !raw.source) return this.refuse("The backup copy is not one this app made.");
    if (!sameStore(raw.source, this.o.store)) return this.refuse("The backup copy comes from another Firebase project or database; this PC's backup was left as it was.");
    if (raw.source.uid !== this.store.accountId()) return this.refuse("The backup copy comes from another account; this PC's backup was left as it was.");
    const drop = massDrop(this.store.state, raw);
    if (drop.hold) {
      this.held = { copy: raw, info: { removed: drop.removed, total: drop.total, incoming: countCopy(raw), at: this.now().toISOString() } };
      this.o.warn?.(`Held a backup copy that would drop ${drop.removed} of ${drop.total} ${this.o.noun ?? "documents"}.`);
      this.emit("held", this.held.info);
      return this.status();
    }
    this.held = null;
    this.commit(raw);
    return this.status();
  }
  /** The user confirms the held copy: it is written (an emptied account included). */
  confirmHeld() {
    if (this.held) {
      const { copy } = this.held;
      this.held = null;
      this.commit(copy, true);
    }
    return this.status();
  }
  /** The user keeps the backup as it is. */
  dropHeld() {
    this.held = null;
    return this.status();
  }
  status() {
    const s = this.store.status();
    return {
      store: storeFolder(this.o.store),
      account: s.account,
      count: s.count,
      lastWrittenAt: s.lastWrittenAt,
      lastBackupDay: s.lastBackupDay,
      error: this.refusal ?? s.error,
      held: this.held?.info ?? null
    };
  }
  /** A copy kept for good beside the daily ones, before something replaces the data (a restore, a migration). */
  async saveNamed(label, raw) {
    if (!/^[a-z0-9-]{1,40}$/.test(label)) throw new Error("A backup label is 1 to 40 lowercase letters, digits or -");
    if (!isSyncCopy(raw)) throw new Error("Not a backup copy");
    const name = `before-${label}-${stamp(this.now())}.json`;
    await this.store.writeSide(raw, "backup", name);
    return `backup/${name}`;
  }
  /** The copies on this PC, newest first: the current one, the daily ones and the named ones, with their counts. */
  async list() {
    const dir = this.store.accountDir();
    if (!dir) return [];
    const out = [];
    const add = async (name, kind) => {
      const copy = await this.read(name);
      if (copy) out.push({ name, kind, takenAt: copy.source ? copy.takenAt : null, count: countCopy(copy) });
    };
    if (import_node_fs3.default.existsSync(import_node_path3.default.join(dir, "state.json"))) await add("state.json", "current");
    const files = await import_node_fs3.default.promises.readdir(import_node_path3.default.join(dir, "backup")).catch(() => []);
    for (const f of files.sort().reverse()) {
      if (DAILY_RE.test(f)) await add(`backup/${f}`, "daily");
      else if (NAMED_RE.test(f)) await add(`backup/${f}`, "named");
    }
    return out;
  }
  /** One copy by the name `list` gave; null for any other name or a file that is not a copy. */
  async read(name) {
    if (typeof name !== "string") return null;
    const parts = name === "state.json" ? ["state.json"] : name.startsWith("backup/") && (DAILY_RE.test(name.slice(7)) || NAMED_RE.test(name.slice(7))) ? ["backup", name.slice(7)] : null;
    if (!parts || !this.store.isOpen()) return null;
    const raw = await this.store.readSide(...parts);
    return isSyncCopy(raw) ? raw : null;
  }
  /** The last write as the app quits. */
  flushSync() {
    this.store.flushSync();
  }
  flush() {
    return this.store.flush();
  }
  commit(copy, confirmed = false) {
    this.store.commit({ state: copy }, { emptied: confirmed && countCopy(copy) === 0 });
  }
  refuse(why) {
    this.refusal = why;
    this.o.warn?.(why);
    return this.status();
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

// src/sync/desktop/ipc.ts
function handleBackupIpc(ipc, writer) {
  ipc.handle(BACKUP_CHANNELS.open, (_e, uid) => writer.open(uid));
  ipc.handle(BACKUP_CHANNELS.put, (_e, copy) => writer.put(copy));
  ipc.handle(BACKUP_CHANNELS.status, () => writer.status());
  ipc.handle(BACKUP_CHANNELS.confirmHeld, () => writer.confirmHeld());
  ipc.handle(BACKUP_CHANNELS.dropHeld, () => writer.dropHeld());
  ipc.handle(BACKUP_CHANNELS.list, () => writer.list());
  ipc.handle(BACKUP_CHANNELS.read, (_e, name) => writer.read(name));
  ipc.handle(BACKUP_CHANNELS.saveNamed, (_e, label, copy) => writer.saveNamed(label, copy));
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  BACKUP_CHANNELS,
  BackupWriter,
  handleBackupIpc,
  massDrop
});
