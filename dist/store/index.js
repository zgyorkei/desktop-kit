// src/store/files.ts
import { randomBytes } from "crypto";
import fs from "fs";
import path from "path";
var RETRY_CODES = /* @__PURE__ */ new Set(["EPERM", "EBUSY", "EACCES"]);
var RETRY_DELAYS_MS = [20, 50, 100, 200, 400, 800, 1e3];
var isRetryable = (err) => RETRY_CODES.has(err?.code ?? "");
var tmpName = (file) => `${file}.${randomBytes(6).toString("hex")}.tmp`;
var sleepSync = (ms) => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};
async function writeFileAtomic(file, data) {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const tmp = tmpName(file);
  const handle = await fs.promises.open(tmp, "w");
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.promises.rename(tmp, file);
      return;
    } catch (err) {
      if (!isRetryable(err) || attempt >= RETRY_DELAYS_MS.length) {
        await fs.promises.rm(tmp, { force: true });
        throw err;
      }
      await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
    }
  }
}
function writeFileAtomicSync(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = tmpName(file);
  const fd = fs.openSync(tmp, "w");
  try {
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (err) {
      if (!isRetryable(err) || attempt >= RETRY_DELAYS_MS.length) {
        fs.rmSync(tmp, { force: true });
        throw err;
      }
      sleepSync(RETRY_DELAYS_MS[attempt]);
    }
  }
}
async function readJsonFile(file, warn) {
  let text;
  try {
    text = await fs.promises.readFile(file, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
  try {
    return JSON.parse(text);
  } catch {
    const aside = `${file}.corrupt-${Date.now()}`;
    await fs.promises.rename(file, aside).catch(() => {
    });
    warn?.(`${path.basename(file)} did not parse; kept as ${path.basename(aside)}`);
    return null;
  }
}
function localDay(at) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}
async function rotateDailyBackup(file, backupDir, day, keep = 7) {
  const base = path.basename(file, path.extname(file));
  const name = (d) => `${base}-${d}.bak`;
  await fs.promises.mkdir(backupDir, { recursive: true });
  const today = path.join(backupDir, name(day));
  if (!fs.existsSync(today) && fs.existsSync(file)) await fs.promises.copyFile(file, today);
  const pattern = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-(\\d{4}-\\d{2}-\\d{2})\\.bak$`);
  const days = (await fs.promises.readdir(backupDir)).map((f) => f.match(pattern)?.[1]).filter((d) => !!d).sort();
  for (const old of days.slice(0, Math.max(0, days.length - keep))) {
    await fs.promises.rm(path.join(backupDir, name(old)), { force: true });
  }
  return days.length ? days[days.length - 1] : null;
}

// src/store/accountStore.ts
import { EventEmitter } from "events";
import fs2 from "fs";
import path2 from "path";
var isGoogleSub = (sub) => typeof sub === "string" && /^[0-9]{1,64}$/.test(sub);
var AccountStore = class extends EventEmitter {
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
    return path2.join(this.o.root, this.account);
  }
  get stateFile() {
    return path2.join(this.dir, "state.json");
  }
  get backupDir() {
    return path2.join(this.dir, "backup");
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
    const target = path2.resolve(dir, ...parts);
    if (!target.toLowerCase().startsWith(`${path2.resolve(dir).toLowerCase()}${path2.sep}`)) throw new Error("A side file must stay in the account folder");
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
    if (!fs2.existsSync(file)) return false;
    const aside = path2.join(path2.dirname(file), "removed");
    const ext = path2.extname(file);
    await fs2.promises.mkdir(aside, { recursive: true });
    try {
      await fs2.promises.rename(file, path2.join(aside, `${path2.basename(file, ext)}-${Date.now()}${ext}`));
      return true;
    } catch (err) {
      this.o.warn?.(`could not set ${path2.basename(file)} aside: ${err instanceof Error ? err.message : String(err)}`);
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
export {
  AccountStore,
  isGoogleSub,
  localDay,
  readJsonFile,
  rotateDailyBackup,
  writeFileAtomic,
  writeFileAtomicSync
};
