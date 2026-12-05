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

// src/sync/migrate.ts
var migrate_exports = {};
__export(migrate_exports, {
  firestorePorts: () => firestorePorts,
  migrateOnce: () => migrateOnce,
  sameDocs: () => sameDocs,
  sha256: () => sha256,
  stableJson: () => stableJson
});
module.exports = __toCommonJS(migrate_exports);

// src/sync/writes.ts
var MAX_BATCH = 400;
function isDocPath(path) {
  const parts = path.split("/");
  return parts.length >= 2 && parts.length % 2 === 0 && parts.every((p) => p.length > 0 && p !== "." && p !== "..");
}
function chunk(items, size = MAX_BATCH) {
  if (!Number.isInteger(size) || size < 1) throw new Error("A batch holds at least one write");
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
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

// src/sync/migrate.ts
var message = (err) => err instanceof Error ? err.message : String(err);
function stableJson(value) {
  return JSON.stringify(
    value,
    (_k, v) => v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : v
  );
}
async function sha256(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
function sameDocs(docs, readBack, { ignore = [] } = {}) {
  const without = (d) => Object.fromEntries(Object.entries(d).filter(([k]) => !ignore.includes(k)));
  const problems = [];
  for (const d of docs) {
    const got = readBack.get(d.path);
    if (!got) problems.push(`${d.path} is missing`);
    else if (stableJson(without(got)) !== stableJson(without(d.data))) problems.push(`${d.path} differs`);
  }
  return problems;
}
async function migrateOnce(name, ports, now = () => /* @__PURE__ */ new Date()) {
  const existing = await ports.marker();
  if (existing) return { outcome: "already", marker: existing };
  let source;
  try {
    source = await ports.readSource();
  } catch (err) {
    return { outcome: "failed", step: "source", reason: message(err), undone: false };
  }
  let copy;
  try {
    copy = await ports.saveCopy(source);
    if (stableJson(await ports.readCopy(copy)) !== stableJson(source)) throw new Error("the copy read back differs from the data");
  } catch (err) {
    return { outcome: "failed", step: "copy", reason: `The copy of the data as it was could not be made: ${message(err)}`, undone: false };
  }
  const docs = ports.toDocs(source);
  const bad = docs.find((d) => !isDocPath(d.path));
  if (bad) return { outcome: "failed", step: "upload", reason: `Not a document path: ${bad.path}`, undone: false };
  const paths = docs.map((d) => d.path);
  if (new Set(paths).size !== paths.length) return { outcome: "failed", step: "upload", reason: "Two documents have the same path", undone: false };
  const fail = async (step, reason, written) => {
    if (!written.length) return { outcome: "failed", step, reason, undone: true };
    let other;
    try {
      other = await ports.marker();
    } catch (err) {
      return { outcome: "failed", step, reason: `${reason}; nothing was removed, as whether another PC finished the move could not be read: ${message(err)}`, undone: false };
    }
    if (other) return { outcome: "already", marker: other };
    try {
      await ports.remove(written);
      return { outcome: "failed", step, reason, undone: true };
    } catch {
      return { outcome: "failed", step, reason, undone: false };
    }
  };
  try {
    await ports.write(docs);
  } catch (err) {
    return fail("upload", message(err), err?.written ?? paths);
  }
  let problems;
  try {
    problems = ports.check(source, docs, await ports.readBack(paths));
  } catch (err) {
    problems = [`the check could not run: ${message(err)}`];
  }
  if (problems.length) {
    const shown = problems.slice(0, 5).join("; ") + (problems.length > 5 ? `; and ${problems.length - 5} more` : "");
    return fail("check", shown, paths);
  }
  const marker = { name, at: now().toISOString(), documents: docs.length, sourceHash: await sha256(stableJson(source)), copy };
  try {
    await ports.setMarker(marker);
  } catch (err) {
    return fail("marker", message(err), paths);
  }
  return { outcome: "done", marker };
}
function firestorePorts(api, db, { markerPath, batchSize = MAX_BATCH }) {
  if (!isDocPath(markerPath)) throw new Error(`Not a document path: ${markerPath}`);
  return {
    async marker() {
      const snap = await api.getDocFromServer(api.doc(db, markerPath));
      return snap.exists() ? snap.data() : null;
    },
    setMarker: (marker) => api.setDoc(api.doc(db, markerPath), { ...marker }),
    write: async (docs) => {
      await commitWrites(api, db, docs.map((d) => ({ op: "set", path: d.path, data: d.data })), { size: batchSize });
    },
    async readBack(paths) {
      const out = /* @__PURE__ */ new Map();
      for (let i = 0; i < paths.length; i += 20) {
        const part = paths.slice(i, i + 20);
        const snaps = await Promise.all(part.map((p) => api.getDocFromServer(api.doc(db, p))));
        snaps.forEach((snap, j) => out.set(part[j], snap.exists() ? snap.data() : null));
      }
      return out;
    },
    remove: async (paths) => {
      await commitWrites(api, db, paths.map((path) => ({ op: "delete", path })), { size: batchSize });
    }
  };
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  firestorePorts,
  migrateOnce,
  sameDocs,
  sha256,
  stableJson
});
