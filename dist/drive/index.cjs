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

// src/drive/index.ts
var drive_exports = {};
__export(drive_exports, {
  BATCH_ID_RE: () => BATCH_ID_RE,
  DETAIL_ID_RE: () => DETAIL_ID_RE,
  DriveError: () => DriveError,
  HEARTBEAT_MS: () => HEARTBEAT_MS,
  LAYOUT_VERSION: () => LAYOUT_VERSION,
  MAX_APPLIED: () => MAX_APPLIED,
  OPS_PREFIX: () => OPS_PREFIX,
  REPLY_PREFIX: () => REPLY_PREFIX,
  REQUEST_ID_RE: () => REQUEST_ID_RE,
  SNAPSHOT_FILE: () => SNAPSHOT_FILE,
  STALE_MS: () => STALE_MS,
  STATUS_FILE: () => STATUS_FILE,
  anotherPublisher: () => anotherPublisher,
  createDriveClient: () => createDriveClient,
  decodeJson: () => decodeJson,
  decodeJsonGz: () => decodeJsonGz,
  detailFile: () => detailFile,
  encodeJson: () => encodeJson,
  encodeJsonGz: () => encodeJsonGz,
  isFresh: () => isFresh,
  opsFile: () => opsFile,
  parseDetailFile: () => parseDetailFile,
  parseOpsFile: () => parseOpsFile,
  pendingBatches: () => pendingBatches,
  remember: () => remember,
  replyFile: () => replyFile
});
module.exports = __toCommonJS(drive_exports);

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
var REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
var DETAIL_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
var detailFile = (prefix, id) => `${prefix}${id}.json.gz`;
var replyFile = (requestId) => `${REPLY_PREFIX}${requestId}.json`;
var opsFile = (at, batchId) => `${OPS_PREFIX}${at}-${batchId}.json`;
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
var decodeJsonGz = async (bytes) => decodeJson(await pipe(bytes, new DecompressionStream("gzip")));
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  BATCH_ID_RE,
  DETAIL_ID_RE,
  DriveError,
  HEARTBEAT_MS,
  LAYOUT_VERSION,
  MAX_APPLIED,
  OPS_PREFIX,
  REPLY_PREFIX,
  REQUEST_ID_RE,
  SNAPSHOT_FILE,
  STALE_MS,
  STATUS_FILE,
  anotherPublisher,
  createDriveClient,
  decodeJson,
  decodeJsonGz,
  detailFile,
  encodeJson,
  encodeJsonGz,
  isFresh,
  opsFile,
  parseDetailFile,
  parseOpsFile,
  pendingBatches,
  remember,
  replyFile
});
