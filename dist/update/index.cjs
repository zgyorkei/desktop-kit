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

// src/update/index.ts
var update_exports = {};
__export(update_exports, {
  compareVersions: () => compareVersions,
  createUpdater: () => createUpdater,
  feedVersion: () => feedVersion
});
module.exports = __toCommonJS(update_exports);

// src/update/versions.ts
function parse(v) {
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(v.trim());
  if (!m) return null;
  return { nums: [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)], pre: m[4] ?? null };
}
function compareVersions(a, b) {
  const pa = parse(a);
  const pb = parse(b);
  if (!pa || !pb) throw new Error(`desktop-kit/update: not a version: ${!pa ? a : b}`);
  for (let i = 0; i < 3; i++) if (pa.nums[i] !== pb.nums[i]) return pa.nums[i] < pb.nums[i] ? -1 : 1;
  if (pa.pre === pb.pre) return 0;
  if (pa.pre === null) return 1;
  if (pb.pre === null) return -1;
  return pa.pre < pb.pre ? -1 : 1;
}
function feedVersion(yml) {
  const m = /^version:\s*['"]?([^'"\s]+)['"]?\s*$/m.exec(yml.replace(/\r\n/g, "\n"));
  return m ? m[1] : null;
}

// src/update/updater.ts
var DAY = 24 * 60 * 60 * 1e3;
var redact = (text) => text.replace(/Bearer\s+[^\s"',]+/gi, "Bearer [redacted]");
var describeLogValue = (m) => {
  if (typeof m === "string") return m;
  if (m instanceof Error) return m.stack ?? m.message;
  if (m === null || m === void 0) return "";
  try {
    return JSON.stringify(m) ?? "";
  } catch {
    return `[unserialisable ${typeof m}]`;
  }
};
var logText = (m) => redact(describeLogValue(m));
var updaterLogger = (log) => ({
  info: (m) => log.info(`electron-updater: ${logText(m)}`),
  warn: (m) => log.warn(`electron-updater: ${logText(m)}`),
  error: (m) => log.error(`electron-updater: ${logText(m)}`)
});
var notes = (n) => typeof n === "string" ? n : Array.isArray(n) ? n.map((x) => x?.note ?? "").join("\n") || null : null;
var defaultFetch = async (url, headers) => {
  const r = await fetch(url, { headers, redirect: "follow" });
  return { status: r.status, text: await r.text() };
};
function createUpdater(o) {
  const platform = o.platform ?? process.platform;
  const channel = o.channel ?? "latest";
  const feed = o.feedUrl.replace(/\/+$/, "");
  const log = o.log ?? { info: () => {
  }, warn: () => {
  }, error: () => {
  } };
  const declined = /* @__PURE__ */ new Set();
  let state = { kind: "idle" };
  let running = null;
  let timer = null;
  const set = (s) => {
    state = s;
    o.onState?.(s);
    return s;
  };
  if (platform !== "darwin") {
    const u = o.updater;
    u.autoDownload = false;
    u.autoInstallOnAppQuit = true;
    u.allowDowngrade = false;
    u.allowPrerelease = false;
    u.disableWebInstaller = true;
    if (o.log) u.logger = updaterLogger(o.log);
    u.setFeedURL({ provider: "generic", url: feed, channel, useMultipleRangeRequest: false });
    u.on("download-progress", (p) => {
      if (state.kind === "downloading") set({ ...state, percent: Math.round(p.percent ?? 0) });
    });
  }
  const auth = async () => {
    const token = await o.token();
    return token ? { authorization: `Bearer ${token}` } : null;
  };
  async function checkMac(headers) {
    const r = await (o.fetchText ?? defaultFetch)(`${feed}/${channel}-mac.yml`, headers);
    if (r.status !== 200) throw new Error(`the feed answered HTTP ${r.status}`);
    const version = feedVersion(r.text);
    if (!version) throw new Error(`${channel}-mac.yml names no version`);
    if (compareVersions(version, o.currentVersion) <= 0) return set({ kind: "up-to-date", version: o.currentVersion });
    const page = o.downloadPage ?? null;
    set({ kind: "newer-available", version, downloadPage: page });
    if (!declined.has(version) && page && await o.ask({ version, releaseDate: null, releaseNotes: null, manual: true })) {
      await o.openExternal?.(page);
    } else {
      declined.add(version);
    }
    return state;
  }
  async function checkWindows(headers) {
    const u = o.updater;
    u.requestHeaders = headers;
    const result = await u.checkForUpdates();
    const info = result?.updateInfo;
    if (!info?.version || compareVersions(info.version, o.currentVersion) <= 0) return set({ kind: "up-to-date", version: o.currentVersion });
    const version = info.version;
    if (declined.has(version)) return set({ kind: "declined", version });
    set({ kind: "available", version });
    const yes = await o.ask({ version, releaseDate: info.releaseDate ?? null, releaseNotes: notes(info.releaseNotes), manual: false });
    if (!yes) {
      declined.add(version);
      log.info(`Update ${version}: not now`);
      return set({ kind: "declined", version });
    }
    const fresh = await auth();
    if (!fresh) return set({ kind: "signed-out" });
    u.requestHeaders = fresh;
    set({ kind: "downloading", version, percent: 0 });
    await u.downloadUpdate();
    log.info(`Update ${version} downloaded; it installs when the app quits`);
    return set({ kind: "ready", version });
  }
  async function run() {
    if (state.kind === "ready") return state;
    set({ kind: "checking" });
    try {
      const headers = await auth();
      if (!headers) return set({ kind: "signed-out" });
      return platform === "darwin" ? await checkMac(headers) : await checkWindows(headers);
    } catch (e) {
      const message = redact(String(e?.message ?? e).split("\n")[0]);
      log.warn(`Update check failed: ${message}`);
      return set({ kind: "error", message });
    }
  }
  const check = () => {
    if (!running) running = run().finally(() => running = null);
    return running;
  };
  const schedule = (ms) => {
    timer = setTimeout(() => {
      void check().finally(() => schedule(o.everyMs ?? DAY));
    }, ms);
    timer.unref?.();
  };
  return {
    start: () => {
      if (!timer) schedule(o.firstCheckMs ?? 15e3);
    },
    check,
    get state() {
      return state;
    },
    stop: () => {
      if (timer) clearTimeout(timer);
      timer = null;
    }
  };
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  compareVersions,
  createUpdater,
  feedVersion
});
