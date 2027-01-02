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

// src/service/cli.ts
var cli_exports = {};
__export(cli_exports, {
  leaseKeyFile: () => leaseKeyFile,
  main: () => main
});
module.exports = __toCommonJS(cli_exports);

// node_modules/tsup/assets/cjs_shims.js
var getImportMetaUrl = () => typeof document === "undefined" ? new URL(`file:${__filename}`).href : document.currentScript && document.currentScript.tagName.toUpperCase() === "SCRIPT" ? document.currentScript.src : new URL("main.js", document.baseURI).href;
var importMetaUrl = /* @__PURE__ */ getImportMetaUrl();

// src/service/cli.ts
var import_node_child_process4 = require("child_process");
var import_node_fs12 = __toESM(require("fs"), 1);
var import_node_http2 = __toESM(require("http"), 1);
var import_node_path12 = __toESM(require("path"), 1);
var import_node_url5 = require("url");

// src/service/autostart.ts
var import_node_child_process = require("child_process");
var import_node_fs = __toESM(require("fs"), 1);
var import_node_os = __toESM(require("os"), 1);
var import_node_path = __toESM(require("path"), 1);
var import_node_url = require("url");
var SHORTCUT_FILE = "desktop-kit service.lnk";
var serviceBin = () => import_node_path.default.join(import_node_path.default.resolve(import_node_path.default.dirname((0, import_node_url.fileURLToPath)(importMetaUrl)), "..", ".."), "bin", "desktop-kit-service.mjs");
var startupFolder = (appData) => import_node_path.default.join(appData, "Microsoft", "Windows", "Start Menu", "Programs", "Startup");
function autostartShortcut(node, bin, appData) {
  return {
    file: import_node_path.default.join(startupFolder(appData), SHORTCUT_FILE),
    target: node,
    args: `"${bin}" start`,
    dir: import_node_path.default.dirname(import_node_path.default.dirname(bin)),
    windowStyle: 7,
    description: "desktop-kit local service (desktop-kit-service start)"
  };
}
var SHORTCUT_PS = [
  "$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:DKS_LINK)",
  "$s.TargetPath = $env:DKS_NODE",
  "$s.Arguments = $env:DKS_ARGS",
  "$s.WorkingDirectory = $env:DKS_DIR",
  "$s.WindowStyle = [int]$env:DKS_STYLE",
  "$s.Description = $env:DKS_DESC",
  "$s.Save()"
].join("; ");
var appDataOf = (env) => env.APPDATA || import_node_path.default.join(import_node_os.default.homedir(), "AppData", "Roaming");
function autostartOn(bin, env = process.env, node = process.execPath) {
  if (process.platform !== "win32") throw new Error("autostart is for Windows; elsewhere use the system's own (a systemd user unit or a login item)");
  const s = autostartShortcut(node, bin, appDataOf(env));
  import_node_fs.default.mkdirSync(import_node_path.default.dirname(s.file), { recursive: true });
  (0, import_node_child_process.execFileSync)("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", SHORTCUT_PS], {
    env: { ...env, DKS_LINK: s.file, DKS_NODE: s.target, DKS_ARGS: s.args, DKS_DIR: s.dir, DKS_STYLE: String(s.windowStyle), DKS_DESC: s.description },
    stdio: "pipe",
    windowsHide: true
  });
  return s;
}
function autostartOff(env = process.env) {
  const file = import_node_path.default.join(startupFolder(appDataOf(env)), SHORTCUT_FILE);
  if (!import_node_fs.default.existsSync(file)) return false;
  import_node_fs.default.rmSync(file, { force: true });
  return true;
}
function autostartFile(env = process.env) {
  const file = import_node_path.default.join(startupFolder(appDataOf(env)), SHORTCUT_FILE);
  return import_node_fs.default.existsSync(file) ? file : null;
}
function hostAutostart(bin, env = process.env) {
  return {
    get: () => autostartFile(env) !== null,
    set: (on) => {
      if (on) autostartOn(bin, env);
      else autostartOff(env);
    }
  };
}

// src/service/bind.ts
var LOOPBACK = "127.0.0.1";
function assertLoopbackHost(host) {
  if (host !== LOOPBACK) {
    throw new Error(`desktop-kit/service: refused to listen on ${JSON.stringify(host)}: the service listens on ${LOOPBACK} only`);
  }
}
async function listenLoopback(server, port, host = LOOPBACK) {
  assertLoopbackHost(host);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`desktop-kit/service: the port ${port} is not a port`);
  await new Promise((resolve, reject) => {
    const onError = (err) => {
      reject(err.code === "EADDRINUSE" ? new Error(`desktop-kit/service: ${LOOPBACK}:${port} is in use (is the service already running?)`) : err);
    };
    server.once("error", onError);
    server.listen({ port, host, exclusive: true }, () => {
      server.off("error", onError);
      resolve();
    });
  });
  const a = server.address();
  if (!a || typeof a === "string" || a.address !== LOOPBACK) {
    await new Promise((r) => server.close(r));
    throw new Error(`desktop-kit/service: the server came up on ${JSON.stringify(a)}, not ${LOOPBACK}; closed it`);
  }
  return a;
}
var INSPECTOR = /(^|\s)--(inspect|inspect-brk|inspect-wait|inspect-port|inspect-publish-uid)(=|\s|$)/;
function assertNoInspector(execArgv = process.execArgv, nodeOptions = process.env.NODE_OPTIONS ?? "") {
  const bad = [...execArgv, nodeOptions].find((a) => INSPECTOR.test(` ${a} `));
  if (bad) throw new Error("desktop-kit/service: refused to run with a Node inspector flag (a debugging port); start it with plain node");
}

// src/service/profile.ts
var import_node_crypto2 = require("crypto");
var import_node_fs3 = __toESM(require("fs"), 1);
var import_node_os2 = __toESM(require("os"), 1);
var import_node_path3 = __toESM(require("path"), 1);

// src/store/files.ts
var import_node_crypto = require("crypto");
var import_node_fs2 = __toESM(require("fs"), 1);
var import_node_path2 = __toESM(require("path"), 1);
var RETRY_CODES = /* @__PURE__ */ new Set(["EPERM", "EBUSY", "EACCES"]);
var RETRY_DELAYS_MS = [20, 50, 100, 200, 400, 800, 1e3];
var isRetryable = (err) => RETRY_CODES.has(err?.code ?? "");
var tmpName = (file) => `${file}.${(0, import_node_crypto.randomBytes)(6).toString("hex")}.tmp`;
var sleepSync = (ms) => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};
function writeFileAtomicSync(file, data) {
  import_node_fs2.default.mkdirSync(import_node_path2.default.dirname(file), { recursive: true });
  const tmp = tmpName(file);
  const fd = import_node_fs2.default.openSync(tmp, "w");
  try {
    import_node_fs2.default.writeFileSync(fd, data);
    import_node_fs2.default.fsyncSync(fd);
  } finally {
    import_node_fs2.default.closeSync(fd);
  }
  for (let attempt = 0; ; attempt++) {
    try {
      import_node_fs2.default.renameSync(tmp, file);
      return;
    } catch (err) {
      if (!isRetryable(err) || attempt >= RETRY_DELAYS_MS.length) {
        import_node_fs2.default.rmSync(tmp, { force: true });
        throw err;
      }
      sleepSync(RETRY_DELAYS_MS[attempt]);
    }
  }
}

// src/service/origins.ts
var CORS_METHODS = ["GET", "HEAD", "POST"];
var CORS_HEADERS = ["content-type", "authorization"];
function normalizeOrigin(origin) {
  const o = origin.trim();
  if (o === "*" || o.toLowerCase() === "null") throw new Error(`"${o}" is not allowed: name each app's origin`);
  let u;
  try {
    u = new URL(o);
  } catch {
    throw new Error(`${JSON.stringify(o)} is not an origin (scheme://host[:port])`);
  }
  if (u.username || u.password || u.search || u.hash || u.pathname !== "/" && u.pathname !== "") {
    throw new Error(`${JSON.stringify(o)} is not an origin: no path, query or user name`);
  }
  if (o.replace(/\/$/, "").toLowerCase() !== u.origin.toLowerCase()) throw new Error(`${JSON.stringify(o)} is not an origin`);
  if (u.hostname.includes("*")) throw new Error(`${JSON.stringify(o)}: wildcards are not allowed`);
  if (u.protocol === "https:") return u.origin;
  if (u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost")) return u.origin;
  throw new Error(`${JSON.stringify(o)} is not https (plain http only on 127.0.0.1 or localhost)`);
}
function isLoopbackOrigin(origin) {
  try {
    const u = new URL(origin);
    return u.protocol === "http:" && u.hostname === "127.0.0.1" && u.origin === origin;
  } catch {
    return false;
  }
}
function originAllowed(origin, allowed) {
  if (isLoopbackOrigin(origin)) return true;
  let canonical;
  try {
    canonical = new URL(origin).origin;
  } catch {
    return false;
  }
  return canonical === origin && allowed.includes(canonical);
}
function hostAllowed(host, port) {
  if (!host) return false;
  const h = host.toLowerCase();
  return h === `127.0.0.1:${port}` || h === `localhost:${port}`;
}
function checkRequest(req, port, allowed) {
  if (!hostAllowed(req.headers.host, port)) return { ok: false, status: 403, reason: "Host not allowed" };
  const origin = req.headers.origin;
  if (origin !== void 0) {
    return originAllowed(origin, allowed) ? { ok: true, origin } : { ok: false, status: 403, reason: "Origin not allowed" };
  }
  if (req.headers["sec-fetch-site"] === "cross-site") return { ok: false, status: 403, reason: "Origin not allowed" };
  return { ok: true };
}
function corsHeaders(origin) {
  return origin ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : { Vary: "Origin" };
}
function preflightHeaders(req, origin) {
  const method = String(req.headers["access-control-request-method"] ?? "").toUpperCase();
  if (!CORS_METHODS.includes(method)) return null;
  const asked = String(req.headers["access-control-request-headers"] ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
  if (asked.some((h) => !CORS_HEADERS.includes(h))) return null;
  const headers = {
    ...corsHeaders(origin),
    "Access-Control-Allow-Methods": CORS_METHODS.join(", "),
    "Access-Control-Allow-Headers": CORS_HEADERS.join(", "),
    "Access-Control-Max-Age": "600"
  };
  if (String(req.headers["access-control-request-private-network"] ?? "").toLowerCase() === "true") {
    headers["Access-Control-Allow-Private-Network"] = "true";
  }
  return headers;
}

// src/service/profile.ts
var APP_ID = /^[a-p]{32}$/;
var COLOR = /^#[0-9a-fA-F]{6}$/;
var ICON_FILE = /\.(ico|png)$/i;
var DEFAULT_PORT = 47380;
var SETTINGS_FILE = "service.json";
var CONTROL_FILE = "control.json";
var NAME = /^[a-z0-9][a-z0-9-]{0,47}$/;
function assertName(name, what = "service") {
  if (typeof name !== "string" || !NAME.test(name)) {
    throw new Error(`desktop-kit/service: the ${what} name ${JSON.stringify(name)} is not lower case letters, digits and hyphens`);
  }
}
function serviceHome(env = process.env) {
  if (env.DESKTOP_KIT_SERVICE_HOME) return import_node_path3.default.resolve(env.DESKTOP_KIT_SERVICE_HOME);
  if (process.platform === "win32") {
    const local = env.LOCALAPPDATA || import_node_path3.default.join(import_node_os2.default.homedir(), "AppData", "Local");
    return import_node_path3.default.join(local, "desktop-kit", "service");
  }
  return import_node_path3.default.join(env.XDG_STATE_HOME || import_node_path3.default.join(import_node_os2.default.homedir(), ".local", "state"), "desktop-kit", "service");
}
function repositoryOf(dir) {
  for (let d = import_node_path3.default.resolve(dir); ; d = import_node_path3.default.dirname(d)) {
    if (import_node_fs3.default.existsSync(import_node_path3.default.join(d, ".git"))) return d;
    if (import_node_path3.default.dirname(d) === d) return void 0;
  }
}
function assertOutsideRepository(home) {
  const repo = repositoryOf(home);
  if (repo) throw new Error(`desktop-kit/service: the settings folder ${home} is inside the repository ${repo}; it belongs in the user's profile`);
}
var isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
function assertPort(port) {
  if (typeof port !== "number" || !Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error(`desktop-kit/service: the port ${JSON.stringify(port)} is not a whole number from 1024 to 65535`);
  }
}
var PROJECT_ID = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
var DATABASE_ID = /^(\(default\)|[a-z][a-z0-9-]{2,61}[a-z0-9])$/;
function readFirestoreLease(v, warn) {
  if (!isObject(v)) throw new Error('desktop-kit/service: the lease setting { "firestore": ... } holds no object');
  const apps = {};
  for (const [app, e] of Object.entries(isObject(v.apps) ? v.apps : {})) {
    if (!NAME.test(app) || !isObject(e)) {
      warn(`ignored the lease entry ${JSON.stringify(app)}`);
      continue;
    }
    if (typeof e.projectId !== "string" || !PROJECT_ID.test(e.projectId)) {
      warn(`the lease of ${app} names no Firebase project id: it is never held here`);
      continue;
    }
    if (typeof e.keyFile !== "string" || !import_node_path3.default.isAbsolute(e.keyFile)) {
      warn(`the lease of ${app} names no absolute key file path: it is never held here`);
      continue;
    }
    if (e.databaseId !== void 0 && (typeof e.databaseId !== "string" || !DATABASE_ID.test(e.databaseId))) {
      warn(`the lease of ${app} names a doubtful database id: it is never held here`);
      continue;
    }
    apps[app] = { projectId: e.projectId, keyFile: e.keyFile, ...typeof e.databaseId === "string" ? { databaseId: e.databaseId } : {} };
  }
  return { preferred: v.preferred === true, apps };
}
function readLease(v, warn) {
  if (v === void 0 || v === "none") return "none";
  if (v === "solo") return "solo";
  if (isObject(v) && typeof v.module === "string" && import_node_path3.default.isAbsolute(v.module)) return { module: v.module };
  if (isObject(v) && "firestore" in v) return { firestore: readFirestoreLease(v.firestore, warn) };
  throw new Error(`desktop-kit/service: the lease setting ${JSON.stringify(v)} is not "none", "solo", { "firestore": ... } or { "module": "<absolute path>" }`);
}
function trayAppProblem(e) {
  if (typeof e.appId !== "string" || !APP_ID.test(e.appId)) return "names no Chrome app id (32 letters a to p)";
  if (e.name !== void 0 && (typeof e.name !== "string" || e.name.length > 40)) return "names a name that is not text of 40 characters at most";
  if (e.icon !== void 0 && (typeof e.icon !== "string" || !import_node_path3.default.isAbsolute(e.icon) || !ICON_FILE.test(e.icon))) return "names an icon that is not an absolute .ico or .png path";
  if (e.color !== void 0 && (typeof e.color !== "string" || !COLOR.test(e.color))) return "names a colour that is not #rrggbb";
  return void 0;
}
function readTray(v, warn) {
  if (v === void 0) return { on: true, apps: {} };
  if (!isObject(v)) {
    warn("ignored the tray setting: it is not an object, so no tray");
    return { on: false, apps: {} };
  }
  const apps = {};
  for (const [app, e] of Object.entries(isObject(v.apps) ? v.apps : {})) {
    if (!NAME.test(app) || !isObject(e)) {
      warn(`ignored the tray entry ${JSON.stringify(app)}`);
      continue;
    }
    const entry = { ...e };
    const problem = trayAppProblem(entry);
    if (problem) {
      warn(`the tray entry of ${app} ${problem}: it has no icon`);
      continue;
    }
    apps[app] = {
      appId: entry.appId,
      ...entry.name !== void 0 ? { name: entry.name } : {},
      ...entry.icon !== void 0 ? { icon: entry.icon } : {},
      ...entry.color !== void 0 ? { color: entry.color } : {}
    };
  }
  const tray = { on: v.on !== false, apps };
  if (typeof v.pwaKit === "string" && import_node_path3.default.isAbsolute(v.pwaKit)) tray.pwaKit = v.pwaKit;
  else if (v.pwaKit !== void 0) warn("ignored the tray's pwaKit folder: it is not an absolute path");
  return tray;
}
var isFirestoreLease = (s) => typeof s === "object" && "firestore" in s;
function parseSettings(raw, warn = () => {
}) {
  if (!isObject(raw)) throw new Error("desktop-kit/service: the settings file does not hold a JSON object");
  if ("host" in raw && raw.host !== LOOPBACK) {
    throw new Error(`desktop-kit/service: refused the host ${JSON.stringify(raw.host)} in the settings: the service listens on ${LOOPBACK} only`);
  }
  const m = raw.machine;
  if (!isObject(m) || typeof m.id !== "string" || !m.id || typeof m.name !== "string") {
    throw new Error("desktop-kit/service: the settings file names no machine");
  }
  const port = raw.port ?? DEFAULT_PORT;
  assertPort(port);
  const origins = [];
  for (const o of Array.isArray(raw.origins) ? raw.origins : []) {
    try {
      const n = normalizeOrigin(String(o));
      if (!origins.includes(n)) origins.push(n);
    } catch (err) {
      warn(`ignored the origin ${JSON.stringify(o)}: ${err.message}`);
    }
  }
  const services = {};
  for (const [name, e] of Object.entries(isObject(raw.services) ? raw.services : {})) {
    if (!NAME.test(name) || !isObject(e)) {
      warn(`ignored the service entry ${JSON.stringify(name)}`);
      continue;
    }
    const entry = { on: e.on === true };
    if (typeof e.module === "string" && import_node_path3.default.isAbsolute(e.module)) entry.module = e.module;
    else if (e.module !== void 0) {
      warn(`the service ${name} names no absolute module path: it stays off`);
      entry.on = false;
    }
    if (typeof e.app === "string" && NAME.test(e.app)) entry.app = e.app;
    if (e.kind === "leased" || e.kind === "local") entry.kind = e.kind;
    if (typeof e.manifest === "string" && NAME.test(e.manifest)) entry.manifest = e.manifest;
    if (e.offByHand === true) entry.offByHand = true;
    if (e.gone === true) entry.gone = true;
    services[name] = entry;
  }
  const settings = { machine: { id: m.id, name: m.name }, port, origins, services, lease: readLease(raw.lease, warn), tray: readTray(raw.tray, warn) };
  const originsFrom = {};
  for (const [o, app] of Object.entries(isObject(raw.originsFrom) ? raw.originsFrom : {})) {
    if (origins.includes(o) && typeof app === "string" && NAME.test(app)) originsFrom[o] = app;
  }
  if (Object.keys(originsFrom).length) settings.originsFrom = originsFrom;
  const originsOff = [];
  for (const o of Array.isArray(raw.originsOff) ? raw.originsOff : []) {
    try {
      const n = normalizeOrigin(String(o));
      if (!originsOff.includes(n)) originsOff.push(n);
    } catch {
    }
  }
  if (originsOff.length) settings.originsOff = originsOff;
  const pending = readPending(raw.pending);
  if (pending.length) settings.pending = pending;
  return settings;
}
function readPending(v) {
  const out = [];
  for (const p of Array.isArray(v) ? v : []) {
    if (!isObject(p) || typeof p.app !== "string" || !NAME.test(p.app) || typeof p.folder !== "string" || !import_node_path3.default.isAbsolute(p.folder)) continue;
    if (typeof p.module !== "string" || !p.module || p.why !== "missing" && p.why !== "error") continue;
    const entry = { app: p.app, folder: p.folder, module: p.module, why: p.why };
    if (typeof p.error === "string") entry.error = p.error;
    if (Array.isArray(p.build)) {
      const build = p.build.filter((s) => Array.isArray(s) && s.length > 0 && s.every((a) => typeof a === "string"));
      if (build.length) entry.build = build;
    }
    out.push(entry);
  }
  return out;
}
var defaultSettings = () => ({
  machine: { id: (0, import_node_crypto2.randomUUID)(), name: import_node_os2.default.hostname() },
  port: DEFAULT_PORT,
  origins: [],
  services: {},
  lease: "none",
  tray: { on: true, apps: {} }
});
var settingsFile = (home) => import_node_path3.default.join(home, SETTINGS_FILE);
function loadSettings(home, warn) {
  assertOutsideRepository(home);
  const file = settingsFile(home);
  let text2;
  try {
    text2 = import_node_fs3.default.readFileSync(file, "utf8");
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
    const fresh = defaultSettings();
    saveSettings(home, fresh);
    return fresh;
  }
  let raw;
  try {
    raw = JSON.parse(text2.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error(`desktop-kit/service: ${file} is not valid JSON; fix or delete it (deleting it turns every service off)`);
  }
  return parseSettings(raw, warn);
}
function saveSettings(home, settings) {
  assertOutsideRepository(home);
  writeFileAtomicSync(settingsFile(home), `${JSON.stringify(settings, null, 2)}
`);
}
function updateSettings(home, change) {
  const s = loadSettings(home);
  change(s);
  saveSettings(home, s);
  return s;
}
var isOn = (settings, name) => settings.services[name]?.on === true;
function registerService(home, name, entry) {
  assertName(name);
  if (entry.module !== void 0 && !import_node_path3.default.isAbsolute(entry.module)) throw new Error("desktop-kit/service: a service module is given by its absolute path");
  return updateSettings(home, (s) => {
    const was = s.services[name];
    const next = { ...was, ...entry, on: entry.on ?? was?.on ?? false };
    if (entry.on === true) delete next.offByHand;
    s.services[name] = next;
  });
}
function unregisterService(home, name) {
  let had = false;
  updateSettings(home, (s) => {
    had = name in s.services;
    delete s.services[name];
  });
  return had;
}
function setServiceOn(home, name, on) {
  return updateSettings(home, (s) => {
    const e = s.services[name];
    if (!e) throw new Error(`desktop-kit/service: no service ${name} is registered on this machine`);
    e.on = on;
    if (on) delete e.offByHand;
    else e.offByHand = true;
  });
}
function addOrigin(home, origin) {
  const n = normalizeOrigin(origin);
  updateSettings(home, (s) => {
    if (!s.origins.includes(n)) s.origins.push(n);
    if (s.originsFrom) {
      delete s.originsFrom[n];
      if (!Object.keys(s.originsFrom).length) delete s.originsFrom;
    }
    if (s.originsOff) {
      s.originsOff = s.originsOff.filter((o) => o !== n);
      if (!s.originsOff.length) delete s.originsOff;
    }
  });
  return n;
}
var firestoreOf = (s) => isFirestoreLease(s.lease) ? s.lease.firestore : { preferred: false, apps: {} };
function setFirestoreLease(home) {
  return updateSettings(home, (s) => {
    s.lease = { firestore: firestoreOf(s) };
  });
}
function setLeaseApp(home, app, entry) {
  assertName(app, "app");
  if (!PROJECT_ID.test(entry.projectId)) throw new Error(`desktop-kit/service: ${JSON.stringify(entry.projectId)} is not a Google Cloud project id`);
  if (!import_node_path3.default.isAbsolute(entry.keyFile)) throw new Error("desktop-kit/service: the key file is given by its absolute path");
  if (entry.databaseId !== void 0 && !DATABASE_ID.test(entry.databaseId)) {
    throw new Error(`desktop-kit/service: ${JSON.stringify(entry.databaseId)} is not a Firestore database id`);
  }
  return updateSettings(home, (s) => {
    const f = firestoreOf(s);
    f.apps[app] = { projectId: entry.projectId, keyFile: entry.keyFile, ...entry.databaseId ? { databaseId: entry.databaseId } : {} };
    s.lease = { firestore: f };
  });
}
function removeLeaseApp(home, app) {
  let was;
  updateSettings(home, (s) => {
    if (!isFirestoreLease(s.lease)) return;
    was = s.lease.firestore.apps[app];
    delete s.lease.firestore.apps[app];
  });
  return was;
}
function setLeasePreferred(home, preferred) {
  return updateSettings(home, (s) => {
    if (!isFirestoreLease(s.lease)) throw new Error('desktop-kit/service: the preferred machine is a setting of the shared lease; set "lease firestore" first');
    s.lease.firestore.preferred = preferred;
  });
}
function removeOrigin(home, origin) {
  let n;
  try {
    n = normalizeOrigin(origin);
  } catch {
    n = origin;
  }
  let had = false;
  updateSettings(home, (s) => {
    had = s.origins.includes(n);
    s.origins = s.origins.filter((o) => o !== n);
    if (s.originsFrom) {
      delete s.originsFrom[n];
      if (!Object.keys(s.originsFrom).length) delete s.originsFrom;
    }
    if (had && !(s.originsOff ?? []).includes(n)) s.originsOff = [...s.originsOff ?? [], n];
  });
  return had;
}
var trayOf = (s) => s.tray ??= { on: true, apps: {} };
function setTrayOn(home, on) {
  return updateSettings(home, (s) => {
    trayOf(s).on = on;
  });
}
function setTrayApp(home, app, entry) {
  assertName(app, "app");
  const problem = trayAppProblem(entry);
  if (problem) throw new Error(`desktop-kit/service: the tray entry of ${app} ${problem}`);
  return updateSettings(home, (s) => {
    trayOf(s).apps[app] = {
      appId: entry.appId,
      ...entry.name !== void 0 ? { name: entry.name } : {},
      ...entry.icon !== void 0 ? { icon: entry.icon } : {},
      ...entry.color !== void 0 ? { color: entry.color } : {}
    };
  });
}
function removeTrayApp(home, app) {
  let had = false;
  updateSettings(home, (s) => {
    const t = trayOf(s);
    had = app in t.apps;
    delete t.apps[app];
  });
  return had;
}
function setTrayPwaKit(home, folder) {
  if (folder !== void 0 && !import_node_path3.default.isAbsolute(folder)) throw new Error("desktop-kit/service: the pwa-kit folder is given by its absolute path");
  return updateSettings(home, (s) => {
    const t = trayOf(s);
    if (folder === void 0) delete t.pwaKit;
    else t.pwaKit = folder;
  });
}

// src/service/define.ts
function assertDefinition(d) {
  if (typeof d !== "object" || d === null) throw new Error("desktop-kit/service: a service definition is an object");
  const def = d;
  assertName(def.name);
  assertName(def.app, "app");
  if (def.kind !== "leased" && def.kind !== "local") {
    throw new Error(`desktop-kit/service: the service ${def.name} declares the kind ${JSON.stringify(def.kind)}, not "leased" or "local"`);
  }
  if (typeof def.start !== "function") throw new Error(`desktop-kit/service: the service ${def.name} has no start()`);
}
function definitionOf(mod) {
  const m = mod;
  const d = m?.default ?? m?.service;
  assertDefinition(d);
  return d;
}
function retryAtOf(x) {
  if (typeof x !== "object" || x === null || !("retryAt" in x)) return void 0;
  const v = x.retryAt;
  if (v === void 0 || v === null) return void 0;
  const ms = v instanceof Date ? v.getTime() : typeof v === "number" ? v : typeof v === "string" ? Date.parse(v) : Number.NaN;
  return Number.isFinite(ms) ? ms : Number.NaN;
}
var DAILY_RETRY_BACKOFF_MS = [15 * 6e4, 30 * 6e4, 60 * 6e4];
function retryDelayMs(failures) {
  return DAILY_RETRY_BACKOFF_MS[Math.max(0, Math.min(failures, DAILY_RETRY_BACKOFF_MS.length) - 1)];
}
var MIN_RETRY_MS = 6e4;
var DAILY_MAX_ATTEMPTS = 24;
function endOfDay(at) {
  return new Date(at.getFullYear(), at.getMonth(), at.getDate() + 1).getTime();
}
var HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
function assertTimeOfDay(at) {
  if (!HHMM.test(at)) throw new Error(`desktop-kit/service: ${JSON.stringify(at)} is not a time of day as HH:MM`);
}
function localDay(at) {
  const p = (n) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())}`;
}
function dueDay(now, at, lastDay) {
  assertTimeOfDay(at);
  const [h, m] = at.split(":").map(Number);
  const today = localDay(now);
  if (lastDay === today) return null;
  return now.getHours() * 60 + now.getMinutes() >= h * 60 + m ? today : null;
}

// src/service/host.ts
var import_node_crypto5 = require("crypto");
var import_node_fs11 = __toESM(require("fs"), 1);
var import_node_http = __toESM(require("http"), 1);
var import_node_path11 = __toESM(require("path"), 1);
var import_node_url4 = require("url");

// src/service/lease.ts
var import_node_url2 = require("url");

// src/service/firestore-rest.ts
var import_node_crypto3 = require("crypto");
var import_node_fs4 = __toESM(require("fs"), 1);
var import_node_path4 = __toESM(require("path"), 1);
var TOKEN_URL = "https://oauth2.googleapis.com/token";
var DATASTORE_SCOPE = "https://www.googleapis.com/auth/datastore";
var FIRESTORE_URL = "https://firestore.googleapis.com/v1";
function parseServiceAccountKey(text2) {
  let raw;
  try {
    raw = JSON.parse(text2.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("the key file is not JSON");
  }
  const k = raw;
  if (typeof raw !== "object" || raw === null || k.type !== "service_account") throw new Error('the key file is not a service account key ("type": "service_account")');
  if (typeof k.client_email !== "string" || !k.client_email.includes("@")) throw new Error("the key file names no service account (client_email)");
  if (typeof k.private_key !== "string" || !k.private_key.includes("PRIVATE KEY")) throw new Error("the key file holds no private key");
  return {
    client_email: k.client_email,
    private_key: k.private_key,
    ...typeof k.project_id === "string" ? { project_id: k.project_id } : {}
  };
}
function assertKeyFileOutsideRepository(file) {
  if (!import_node_path4.default.isAbsolute(file)) throw new Error("the key file is given by its absolute path");
  const repo = repositoryOf(import_node_path4.default.dirname(file));
  if (repo) throw new Error(`the key file is inside the repository ${repo}; it belongs in the user's profile`);
}
function readServiceAccountKey(file) {
  assertKeyFileOutsideRepository(file);
  let text2;
  try {
    text2 = import_node_fs4.default.readFileSync(file, "utf8");
  } catch (err) {
    throw new Error(`the key file could not be read (${err.code ?? "error"})`, { cause: err });
  }
  return parseServiceAccountKey(text2);
}
var b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
function signedAssertion(key, nowMs, scope = DATASTORE_SCOPE) {
  const iat = Math.floor(nowMs / 1e3);
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: key.client_email, scope, aud: TOKEN_URL, iat, exp: iat + 3600 })}`;
  const signature = (0, import_node_crypto3.createSign)("RSA-SHA256").update(unsigned).sign(key.private_key).toString("base64url");
  return `${unsigned}.${signature}`;
}
function serviceAccountToken(keyFile, o = {}) {
  const f = o.fetch ?? fetch;
  const now = o.now ?? Date.now;
  const timeoutMs = o.timeoutMs ?? 15e3;
  let cached;
  let pending;
  const fetchToken = async () => {
    const t = now();
    const assertion = signedAssertion(readServiceAccountKey(keyFile), t);
    const res = await f(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }).toString(),
      signal: AbortSignal.timeout(timeoutMs)
    });
    let body = {};
    try {
      body = await res.json();
    } catch {
    }
    if (!res.ok || typeof body.access_token !== "string") {
      const why = [typeof body.error === "string" ? body.error : "", typeof body.error_description === "string" ? body.error_description : ""].filter(Boolean).join(": ");
      throw new Error(`Google refused the service account's sign-in (${res.status}${why ? ` ${why}` : ""})`);
    }
    const seconds = Number(body.expires_in) > 0 ? Number(body.expires_in) : 3600;
    cached = { token: body.access_token, until: t + Math.max(60, seconds - 300) * 1e3 };
    return body.access_token;
  };
  return () => {
    if (cached && now() < cached.until) return Promise.resolve(cached.token);
    pending ??= fetchToken().finally(() => {
      pending = void 0;
    });
    return pending;
  };
}
function encodeValue(v) {
  if (v === null) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (typeof v === "string") return { stringValue: v };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number" && Number.isFinite(v)) return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  throw new Error("a value the lease cannot write to Firestore");
}
function decodeValue(f) {
  if (typeof f !== "object" || f === null) return void 0;
  const v = f;
  if ("stringValue" in v) return String(v.stringValue);
  if ("booleanValue" in v) return v.booleanValue === true;
  if ("nullValue" in v) return null;
  if ("timestampValue" in v) {
    const t = Date.parse(String(v.timestampValue));
    return Number.isNaN(t) ? void 0 : new Date(t);
  }
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  return void 0;
}
var encodeFields = (data) => Object.fromEntries(Object.entries(data).map(([k, v]) => [k, encodeValue(v)]));
function decodeFields(fields) {
  const out = {};
  if (typeof fields !== "object" || fields === null) return out;
  for (const [k, f] of Object.entries(fields)) {
    const v = decodeValue(f);
    if (v !== void 0) out[k] = v;
  }
  return out;
}
var CREATE_CONFLICT = /* @__PURE__ */ new Set(["ALREADY_EXISTS", "FAILED_PRECONDITION", "ABORTED"]);
var UPDATE_CONFLICT = /* @__PURE__ */ new Set(["FAILED_PRECONDITION", "ABORTED", "NOT_FOUND", "ALREADY_EXISTS"]);
function firestoreStore(o) {
  if (!PROJECT_ID.test(o.projectId)) throw new Error(`desktop-kit/service: ${JSON.stringify(o.projectId)} is not a Google Cloud project id`);
  const databaseId = o.databaseId ?? "(default)";
  if (!DATABASE_ID.test(databaseId)) throw new Error(`desktop-kit/service: ${JSON.stringify(databaseId)} is not a Firestore database id`);
  const f = o.fetch ?? fetch;
  const timeoutMs = o.timeoutMs ?? 15e3;
  const db = `projects/${o.projectId}/databases/${databaseId}`;
  const segments = (p) => p.split("/").map(encodeURIComponent).join("/");
  const base = `${FIRESTORE_URL}/${segments(db)}/documents`;
  const call2 = async (method, url, body) => {
    const token = await o.token();
    const res = await f(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...body === void 0 ? {} : { "Content-Type": "application/json" } },
      ...body === void 0 ? {} : { body: JSON.stringify(body) },
      signal: AbortSignal.timeout(timeoutMs)
    });
    let json;
    try {
      json = await res.json();
    } catch {
      json = void 0;
    }
    return { status: res.status, json };
  };
  const failed = (what, r) => {
    const e = r.json?.error;
    const status = typeof e?.status === "string" ? ` ${e.status}` : "";
    const message = typeof e?.message === "string" ? `: ${e.message}` : "";
    return new Error(`Firestore refused the ${what} (${r.status}${status}${message})`);
  };
  const commit = async (p, data, currentDocument, conflicts) => {
    const r = await call2("POST", `${base}:commit`, {
      writes: [{ update: { name: `${db}/documents/${p}`, fields: encodeFields(data) }, currentDocument }]
    });
    if (r.status === 200) return true;
    const code = r.json?.error?.status;
    if (typeof code === "string" && conflicts.has(code)) return false;
    throw failed("write", r);
  };
  return {
    async get(p) {
      const r = await call2("GET", `${base}/${segments(p)}`);
      if (r.status === 404 && r.json?.error?.status === "NOT_FOUND" && !/does not exist/i.test(typeof r.json.error.message === "string" ? r.json.error.message : "")) return null;
      const doc = r.json;
      if (r.status !== 200 || typeof doc?.updateTime !== "string") throw failed("read", r);
      return { data: decodeFields(doc.fields), version: doc.updateTime };
    },
    create: (p, data) => commit(p, data, { exists: false }, CREATE_CONFLICT),
    update: (p, data, version) => commit(p, data, { updateTime: version }, UPDATE_CONFLICT)
  };
}

// src/service/log.ts
var import_node_fs5 = __toESM(require("fs"), 1);
var import_node_path5 = __toESM(require("path"), 1);
var SECRET_PATTERNS = [
  // an Authorization header's value
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 [redacted]"],
  // key=value and "key": "value" for the usual secret names
  [/\b([\w-]*(?:token|secret|password|passwd|api[_-]?key|apikey|private[_-]?key|client[_-]?secret|cookie)[\w-]*)(["']?\s*[:=]\s*["']?)[^\s"'&,;}]+/gi, "$1$2[redacted]"],
  // a JSON Web Token (a Firebase ID token is one)
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, "[redacted]"],
  // a long run of key-like characters, letters and digits mixed (40 or more; a folder path has its separators)
  [/(?=[A-Za-z0-9+_-]*\d)(?=[A-Za-z0-9+_-]*[A-Za-z])[A-Za-z0-9+_-]{40,}={0,2}/g, "[redacted]"]
];
function redact(text2) {
  let t = text2;
  for (const [re, by] of SECRET_PATTERNS) t = t.replace(re, by);
  return t;
}
function publicMessage(err) {
  const raw = err instanceof Error ? err.message : String(err);
  const t = redact(raw).replace(/[A-Za-z]:\\[^\s'"]*/g, "<path>").replace(/(^|[\s'"(])\/(?:[\w.-]+\/)+[\w.-]*/g, "$1<path>").replace(/\s+/g, " ").trim();
  return t.length > 200 ? `${t.slice(0, 197)}...` : t;
}
var describe = (err) => err instanceof Error ? err.stack || err.message : String(err);
function fileLogger(file, o = {}) {
  const maxBytes = o.maxBytes ?? 1e6;
  const keep = o.keep ?? 3;
  const now = o.now ?? (() => /* @__PURE__ */ new Date());
  import_node_fs5.default.mkdirSync(import_node_path5.default.dirname(file), { recursive: true });
  const rotate = () => {
    let size;
    try {
      size = import_node_fs5.default.statSync(file).size;
    } catch {
      return;
    }
    if (size < maxBytes) return;
    try {
      import_node_fs5.default.rmSync(`${file}.${keep}`, { force: true });
      for (let i = keep - 1; i >= 1; i--) if (import_node_fs5.default.existsSync(`${file}.${i}`)) import_node_fs5.default.renameSync(`${file}.${i}`, `${file}.${i + 1}`);
      import_node_fs5.default.renameSync(file, `${file}.1`);
    } catch {
    }
  };
  const write = (level, scope, message) => {
    const line = `${now().toISOString()} ${level}${scope ? ` [${scope}]` : ""} ${redact(message)}`;
    try {
      rotate();
      import_node_fs5.default.appendFileSync(file, `${line}
`);
    } catch {
    }
    o.echo?.(line);
  };
  const make = (scope) => ({
    info: (m) => write("INFO", scope, m),
    warn: (m) => write("WARN", scope, m),
    error: (m, err) => write("ERROR", scope, err === void 0 ? m : `${m}: ${describe(err)}`),
    child: (s) => make(scope ? `${scope}/${s}` : s)
  });
  return make();
}

// src/service/lease-firestore.ts
var LEASE_TTL_MS = 9e5;
var LEASE_RENEW_MS = 3e5;
var LEASE_MARGIN_MS = 15e3;
var LEASE_RETRY_MS = 2e4;
var HAND_BACK_TIMEOUT_MS = 6e4;
var MAX_RUN_ATTEMPTS = 2;
var LEASES = "leases";
var JOBS = "jobs";
var SEGMENT = /^(?!\.\.?$)(?!__.*__$)[A-Za-z0-9._-]{1,128}$/;
var text = (v) => typeof v === "string" && v ? v : void 0;
var time = (v) => v instanceof Date ? v.getTime() : void 0;
function readLeaseDoc(d) {
  if (!d) return { preferred: false };
  const out = { preferred: d.preferred === true };
  const holder = text(d.holder);
  if (holder) out.holder = holder;
  const name = text(d.name);
  if (name) out.name = name;
  const expiresAt = time(d.expiresAt);
  if (expiresAt !== void 0) out.expiresAt = expiresAt;
  const wantedBy = text(d.wantedBy);
  if (wantedBy) out.wantedBy = wantedBy;
  const wantedName = text(d.wantedName);
  if (wantedName) out.wantedName = wantedName;
  const wantedAt = time(d.wantedAt);
  if (wantedAt !== void 0) out.wantedAt = wantedAt;
  return out;
}
function runPath(app, job, slot) {
  for (const s of [app, job, slot]) {
    if (!SEGMENT.test(s)) throw new Error(`desktop-kit/service: ${JSON.stringify(s)} cannot name a job's run (letters, digits, ".", "_" and "-")`);
  }
  return `${JOBS}/${app}/${job}/${slot}`;
}
var leasePath = (app) => `${LEASES}/${app}`;
function firestoreLease(o) {
  const { machine, log } = o;
  const preferred = o.preferred === true;
  const ttl = o.ttlMs ?? LEASE_TTL_MS;
  const renewMs = o.renewMs ?? LEASE_RENEW_MS;
  const margin = o.marginMs ?? LEASE_MARGIN_MS;
  const retryMs = o.retryMs ?? LEASE_RETRY_MS;
  const handBackTimeoutMs = o.handBackTimeoutMs ?? HAND_BACK_TIMEOUT_MS;
  const now = o.now ?? Date.now;
  const schedule = o.schedule !== false;
  const me = { id: machine.id, name: machine.name };
  const apps = /* @__PURE__ */ new Map();
  const listeners = /* @__PURE__ */ new Set();
  const pending = /* @__PURE__ */ new Set();
  const unconfiguredWarned = /* @__PURE__ */ new Set();
  let closed = false;
  const track = (p) => {
    pending.add(p);
    const done = () => {
      pending.delete(p);
    };
    p.then(done, done);
    return p;
  };
  const serial = (a, fn) => {
    const p = a.chain.then(fn);
    a.chain = p.then(() => void 0, () => void 0);
    return p;
  };
  const entry = (app) => {
    let a = apps.get(app);
    if (!a) {
      a = {
        app,
        wanted: false,
        holding: false,
        until: 0,
        asking: false,
        handingBack: false,
        unreachable: false,
        unconfigured: false,
        warned: false,
        chain: Promise.resolve(),
        told: ""
      };
      apps.set(app, a);
      a.told = told(a);
    }
    return a;
  };
  const storeOf = (app) => {
    let store;
    try {
      store = o.storeFor(app);
    } catch (err) {
      if (!unconfiguredWarned.has(app)) log.error(`the lease of ${app} has a store that could not be set up; its leased services never start here`, err);
      unconfiguredWarned.add(app);
      return void 0;
    }
    if (!store && !unconfiguredWarned.has(app)) {
      unconfiguredWarned.add(app);
      log.warn(`the lease of ${app} has no Firebase project set on this machine (desktop-kit-service lease app add); its leased services never start here`);
    }
    return store;
  };
  const holdsNow = (a) => !closed && a.wanted && a.holding && !a.handingBack && now() < a.until;
  const live = (d, t) => d?.holder !== void 0 && d.expiresAt !== void 0 && t < d.expiresAt + margin;
  const askOf = (d, t) => d.wantedBy && d.wantedBy !== me.id && d.wantedAt !== void 0 && t < d.wantedAt + ttl ? { by: d.wantedBy, name: d.wantedName ?? "", at: d.wantedAt } : null;
  const roleOf = (a) => {
    if (!a.wanted || closed) return "off";
    if (a.unconfigured) return "unconfigured";
    if (a.handingBack) return "handing-back";
    if (holdsNow(a)) return "holder";
    if (a.unreachable) return "unreachable";
    if (a.asking) return "asking";
    return "standby";
  };
  const stateOf = (a) => {
    const role = roleOf(a);
    if (holdsNow(a)) return { holds: true, holder: { ...me }, ...a.expiresAt !== void 0 ? { expiresAt: a.expiresAt } : {}, role };
    const d = a.seen;
    if (d?.holder && live(d, now())) {
      return { holds: false, holder: { id: d.holder, name: d.name ?? "" }, ...d.expiresAt !== void 0 ? { expiresAt: d.expiresAt } : {}, role };
    }
    return { holds: false, role };
  };
  function told(a) {
    const s = stateOf(a);
    return `${s.holds}|${s.role}|${s.holder?.id ?? ""}`;
  }
  const emit = (app) => Promise.allSettled([...listeners].map((l) => {
    try {
      return Promise.resolve(l(app));
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }));
  const tellIfChanged = (a) => {
    const s = told(a);
    if (s === a.told) return;
    a.told = s;
    void emit(a.app);
  };
  const leaseData = (holder, holderPreferred, expiresAt, ask, t) => ({
    holder: holder?.id ?? null,
    name: holder?.name ?? null,
    preferred: holder ? holderPreferred : false,
    expiresAt: expiresAt === null ? null : new Date(expiresAt),
    writtenAt: new Date(t),
    wantedBy: ask?.by ?? null,
    wantedName: ask ? ask.name : null,
    wantedAt: ask ? new Date(ask.at) : null
  });
  const hold = (a, expiresAt, data) => {
    a.holding = true;
    a.expiresAt = expiresAt;
    a.until = expiresAt - margin;
    a.asking = false;
    a.seen = readLeaseDoc(data);
  };
  const reachable = (a) => {
    if (a.unreachable) log.info(`the lease of ${a.app} can be reached again`);
    a.unreachable = false;
    a.warned = false;
  };
  const unreachable = (a, err) => {
    a.unreachable = true;
    if (a.warned) return;
    a.warned = true;
    const then = a.holding && now() < a.until ? `its leased services stop at ${new Date(a.until).toISOString()} unless it can be renewed by then` : "its leased services do not start here";
    log.warn(`the lease of ${a.app} could not be reached (${publicMessage(err)}); ${then}`);
  };
  const letGo = async (a) => {
    const store = storeOf(a.app);
    if (!store) return false;
    for (let attempt = 0; attempt < 4; attempt++) {
      const doc = await store.get(leasePath(a.app));
      if (!doc) return false;
      const d = readLeaseDoc(doc.data);
      const t = now();
      const mine = d.holder === me.id;
      if (!mine && d.wantedBy !== me.id) {
        a.seen = d;
        return false;
      }
      const data = mine ? leaseData(null, false, null, askOf(d, t), t) : leaseData(d.holder ? { id: d.holder, name: d.name ?? "" } : null, d.preferred, d.expiresAt ?? null, null, t);
      if (await store.update(leasePath(a.app), data, doc.version)) {
        a.seen = readLeaseDoc(data);
        return mine;
      }
    }
    return false;
  };
  const within = (p, ms, what) => new Promise((resolve) => {
    const t = setTimeout(() => {
      log.warn(`${what} took longer than ${ms} ms; going on`);
      resolve();
    }, ms);
    t.unref?.();
    p.then(() => {
      clearTimeout(t);
      resolve();
    }, () => {
      clearTimeout(t);
      resolve();
    });
  });
  const handBack = async (a, ask) => {
    log.info(`handing the lease of ${a.app} to ${ask.name || "the preferred machine"}, which asked for it: its leased services stop here first`);
    a.told = told(a);
    await within(emit(a.app), handBackTimeoutMs, `stopping the leased services of ${a.app}`);
    try {
      if (await serial(a, () => letGo(a))) log.info(`handed the lease of ${a.app} over`);
    } catch (err) {
      log.warn(`the lease of ${a.app} could not be handed over (${publicMessage(err)}); the hold runs out by itself`);
    } finally {
      a.holding = false;
      a.handingBack = false;
      after(a);
    }
  };
  const look = async (a) => {
    if (closed || a.handingBack) return void 0;
    const store = storeOf(a.app);
    if (!store) {
      a.unconfigured = true;
      a.holding = false;
      a.asking = false;
      return void 0;
    }
    a.unconfigured = false;
    const p = leasePath(a.app);
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        const doc = await store.get(p);
        const t = now();
        const d = readLeaseDoc(doc?.data);
        a.seen = d;
        reachable(a);
        if (closed || !a.wanted || a.handingBack) return void 0;
        const ask = askOf(d, t);
        if (doc && d.holder === me.id) {
          if (!preferred && ask) {
            a.handingBack = true;
            a.asking = false;
            return () => handBack(a, ask);
          }
          const expiresAt = t + ttl;
          const data = leaseData(me, preferred, expiresAt, ask, t);
          if (await store.update(p, data, doc.version)) {
            if (!a.holding) log.info(`holds the lease of ${a.app} again`);
            hold(a, expiresAt, data);
            return void 0;
          }
          continue;
        }
        if (a.holding) {
          a.holding = false;
          log.warn(`the lease of ${a.app} is held by ${d.name || "another machine"} now; its leased services stop here`);
        }
        if (!live(d, t)) {
          a.asking = false;
          if (!preferred && ask) return void 0;
          const expiresAt = t + ttl;
          const data = leaseData(me, preferred, expiresAt, ask, t);
          if (doc ? await store.update(p, data, doc.version) : await store.create(p, data)) {
            hold(a, expiresAt, data);
            log.info(`took the lease of ${a.app}`);
            return void 0;
          }
          continue;
        }
        if (!preferred || d.preferred || !doc) {
          a.asking = false;
          return void 0;
        }
        const askedLately = d.wantedBy === me.id && d.wantedAt !== void 0 && t < d.wantedAt + renewMs;
        if (!askedLately) {
          const data = { ...doc.data, wantedBy: me.id, wantedName: me.name, wantedAt: new Date(t) };
          if (!await store.update(p, data, doc.version)) continue;
          a.seen = readLeaseDoc(data);
          if (!a.asking) log.info(`asked ${d.name || "the holder"} to hand the lease of ${a.app} over`);
        }
        a.asking = true;
        return void 0;
      }
      return void 0;
    } catch (err) {
      unreachable(a, err);
      return void 0;
    }
  };
  const next = (a) => {
    if (a.unreachable || a.asking) return retryMs;
    if (a.holding) return renewMs;
    const d = a.seen;
    if (d?.holder && d.expiresAt !== void 0) return Math.max(50, Math.min(renewMs, d.expiresAt + margin - now() + 10));
    return renewMs;
  };
  function after(a) {
    clearTimeout(a.expiry);
    a.expiry = void 0;
    if (schedule && holdsNow(a)) {
      a.expiry = setTimeout(() => {
        a.expiry = void 0;
        tellIfChanged(a);
      }, Math.max(0, a.until - now()) + 5);
      a.expiry.unref?.();
    }
    tellIfChanged(a);
    clearTimeout(a.timer);
    a.timer = void 0;
    if (!schedule || closed || !a.wanted || a.handingBack) return;
    a.timer = setTimeout(() => {
      a.timer = void 0;
      void run(a);
    }, next(a));
    a.timer.unref?.();
  }
  const run = (a) => track((async () => {
    let followUp;
    try {
      followUp = await serial(a, () => look(a));
    } finally {
      if (!followUp) after(a);
    }
    if (followUp) await followUp();
  })());
  const lease = {
    mode: "firestore",
    preferred,
    state: (app) => {
      const a = apps.get(app);
      return a ? stateOf(a) : { holds: false, role: "off" };
    },
    want: (app) => {
      if (closed) return;
      const a = entry(app);
      if (a.wanted) return;
      a.wanted = true;
      if (schedule) void run(a);
    },
    release: (app) => {
      const a = apps.get(app);
      if (!a || !a.wanted) return Promise.resolve();
      a.wanted = false;
      a.asking = false;
      clearTimeout(a.timer);
      a.timer = void 0;
      clearTimeout(a.expiry);
      a.expiry = void 0;
      const had = a.holding || a.seen?.holder === me.id || a.seen?.wantedBy === me.id;
      a.holding = false;
      tellIfChanged(a);
      if (!had) return Promise.resolve();
      return track(serial(a, async () => {
        if (a.wanted) return;
        a.holding = false;
        try {
          if (await letGo(a)) log.info(`let the lease of ${app} go`);
        } catch (err) {
          log.warn(`the lease of ${app} could not be let go (${publicMessage(err)}); the hold runs out by itself`);
        }
      }));
    },
    claimRun: async (app, job, slot, options) => {
      const a = apps.get(app);
      if (!a || !holdsNow(a)) return false;
      const store = storeOf(app);
      if (!store) return false;
      const p = runPath(app, job, slot);
      const maxAttempts = Math.max(MAX_RUN_ATTEMPTS, Math.floor(options?.maxAttempts ?? 0));
      for (let attempt = 0; attempt < 4; attempt++) {
        const doc = await store.get(p);
        const t = now();
        const attempts = typeof doc?.data.attempts === "number" ? doc.data.attempts : 0;
        const running = { state: "running", holder: me.id, name: me.name, attempts: attempts + 1, startedAt: new Date(t), finishedAt: null };
        if (!doc) {
          if (await store.create(p, running)) return true;
          continue;
        }
        const ownFailure = options?.again === true && doc.data.state === "running" && doc.data.holder === me.id;
        if (doc.data.state !== "failed" && !ownFailure || attempts >= maxAttempts) return false;
        if (await store.update(p, running, doc.version)) return true;
      }
      return false;
    },
    finishRun: async (app, job, slot, ok) => {
      const store = storeOf(app);
      if (!store) return;
      const p = runPath(app, job, slot);
      for (let attempt = 0; attempt < 4; attempt++) {
        const doc = await store.get(p);
        if (!doc || doc.data.holder !== me.id || doc.data.state !== "running") return;
        if (await store.update(p, { ...doc.data, state: ok ? "done" : "failed", finishedAt: new Date(now()) }, doc.version)) return;
      }
    },
    onChange: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    check: (app) => run(entry(app)),
    settled: async () => {
      for (let i = 0; i < 100 && pending.size > 0; i++) await Promise.allSettled([...pending]);
    },
    close: async () => {
      if (closed) return;
      closed = true;
      const held = [];
      for (const a of apps.values()) {
        clearTimeout(a.timer);
        clearTimeout(a.expiry);
        a.timer = void 0;
        a.expiry = void 0;
        if (a.holding || a.handingBack || a.asking) {
          held.push(serial(a, () => letGo(a)).catch((err) => {
            log.warn(`the lease of ${a.app} could not be let go (${publicMessage(err)}); the hold runs out by itself`);
          }));
        }
        a.holding = false;
        a.asking = false;
      }
      await Promise.allSettled(held);
      listeners.clear();
    }
  };
  return lease;
}
function createFirestoreLease(c, overrides = {}) {
  const stores = /* @__PURE__ */ new Map();
  return firestoreLease({
    machine: c.machine,
    log: c.log,
    preferred: c.setting.preferred,
    storeFor: (app) => {
      const known = stores.get(app);
      if (known) return known;
      const e = c.setting.apps[app];
      if (!e) return void 0;
      const store = firestoreStore({
        projectId: e.projectId,
        ...e.databaseId ? { databaseId: e.databaseId } : {},
        token: serviceAccountToken(e.keyFile, { ...c.fetch ? { fetch: c.fetch } : {} }),
        ...c.fetch ? { fetch: c.fetch } : {}
      });
      stores.set(app, store);
      return store;
    },
    ...overrides
  });
}

// src/service/lease.ts
function noLease() {
  return {
    mode: "none",
    state: () => ({ holds: false }),
    want: () => {
    },
    release: async () => {
    },
    claimRun: () => Promise.resolve(false),
    onChange: () => () => {
    },
    close: async () => {
    }
  };
}
function soloLease(machine) {
  return {
    mode: "solo",
    state: () => ({ holds: true, holder: { id: machine.id, name: machine.name }, role: "holder" }),
    want: () => {
    },
    release: async () => {
    },
    claimRun: () => Promise.resolve(true),
    onChange: () => () => {
    },
    close: async () => {
    }
  };
}
function failClosed(lease, log) {
  return {
    get mode() {
      return lease.mode;
    },
    get preferred() {
      try {
        return lease.preferred === true ? true : void 0;
      } catch {
        return void 0;
      }
    },
    state: (app) => {
      try {
        const s = lease.state(app);
        return { holds: s?.holds === true, holder: s?.holder, expiresAt: s?.expiresAt, ...s?.role ? { role: s.role } : {} };
      } catch (err) {
        log.error(`the lease of ${app} could not be read; treated as not held`, err);
        return { holds: false };
      }
    },
    want: (app) => {
      try {
        lease.want(app);
      } catch (err) {
        log.error(`the lease of ${app} could not be asked for`, err);
      }
    },
    release: async (app) => {
      try {
        await lease.release(app);
      } catch (err) {
        log.error(`the lease of ${app} could not be let go`, err);
      }
    },
    claimRun: async (app, job, slot, options) => await lease.claimRun(app, job, slot, options) === true,
    finishRun: async (app, job, slot, ok) => {
      try {
        await lease.finishRun?.(app, job, slot, ok);
      } catch (err) {
        log.error(`the end of the run ${job} ${slot} could not be written`, err);
      }
    },
    onChange: (listener) => lease.onChange(listener),
    close: async () => {
      try {
        await lease.close();
      } catch (err) {
        log.error("the lease did not close cleanly", err);
      }
    }
  };
}
async function leaseFromSetting(setting, context) {
  if (setting === "none") return noLease();
  if (setting === "solo") return soloLease(context.machine);
  if (isFirestoreLease(setting)) {
    try {
      return createFirestoreLease({ ...context, setting: setting.firestore });
    } catch (err) {
      context.log.error("the shared lease did not start; no leased service runs", err);
      return noLease();
    }
  }
  try {
    const mod = await import((0, import_node_url2.pathToFileURL)(setting.module).href);
    const create = mod.createLease ?? mod.default;
    if (typeof create !== "function") throw new Error("the module exports no createLease");
    return await create(context);
  } catch (err) {
    context.log.error("the lease module did not load; no leased service runs", err);
    return noLease();
  }
}

// src/service/manifestSync.ts
var import_node_fs8 = __toESM(require("fs"), 1);
var import_node_path8 = __toESM(require("path"), 1);

// bin/setup/core.mjs
var import_node_child_process2 = require("child_process");
var import_node_fs6 = __toESM(require("fs"), 1);
var import_node_os3 = __toESM(require("os"), 1);
var import_node_path6 = __toESM(require("path"), 1);
var SETUP_FILE = "setup.json";
var NAME2 = /^[a-z0-9][a-z0-9-]{0,47}$/;
var VARIABLE = /^[A-Z][A-Z0-9_]*$/;
var ROLES = ["mini", "pc", "solo"];
function loadState(home) {
  try {
    const s = JSON.parse(import_node_fs6.default.readFileSync(import_node_path6.default.join(home, SETUP_FILE), "utf8"));
    return s && typeof s === "object" && s.schema === 1 ? s : null;
  } catch {
    return null;
  }
}
var KEY_MARKS = [
  new RegExp("-----BEGIN [A-Z ]*PRIVATE KEY-----"),
  new RegExp('"private_key(_id)?"\\s*:'),
  new RegExp('"type"\\s*:\\s*"service_account"'),
  new RegExp("AIza[0-9A-Za-z_-]{35}")
];
function looksLikeKeyMaterial(text2) {
  return KEY_MARKS.some((r) => r.test(text2));
}

// bin/setup/manifest.mjs
var import_node_fs7 = __toESM(require("fs"), 1);
var import_node_path7 = __toESM(require("path"), 1);
var MANIFEST_FILE = "desktop-kit.app.json";
var ASK_ID = /^[a-z][a-zA-Z0-9]*$/;
var PROJECT_ID2 = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
var DATABASE_ID2 = /^(\(default\)|[a-z][a-z0-9-]{2,61}[a-z0-9])$/;
var KINDS = ["plain", "keyfile", "secret"];
var ASK_KINDS = ["text", "https", "database", "path"];
var STEP_PROGRAMS = ["npm"];
var isObject2 = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
var nonEmpty = (v) => typeof v === "string" && v.trim() !== "";
var sameRepo = (a, b) => {
  const n = (s) => String(s).trim().toLowerCase().replace(/\/+$/, "").replace(/\.git$/, "");
  return n(a) === n(b);
};
function validateCatalog(raw) {
  const problems = [];
  if (!isObject2(raw) || raw.schema !== 1) throw new Error("the catalog is not schema 1");
  if (!Array.isArray(raw.apps) || raw.apps.length === 0) throw new Error("the catalog lists no apps");
  if (looksLikeKeyMaterial(JSON.stringify(raw))) throw new Error("the catalog holds something that looks like a key");
  const seen = /* @__PURE__ */ new Set();
  const apps = raw.apps.map((a, i) => {
    const where = `catalog app ${i + 1}`;
    if (!isObject2(a)) {
      problems.push(`${where} is not an object`);
      return null;
    }
    if (!nonEmpty(a.id) || !NAME2.test(a.id)) problems.push(`${where}: id ${JSON.stringify(a.id)} is not an app name`);
    else if (seen.has(a.id)) problems.push(`${where}: id ${a.id} is listed twice`);
    seen.add(a.id);
    if (!nonEmpty(a.name)) problems.push(`${where}: no name`);
    if (!nonEmpty(a.repo) || !a.repo.startsWith("https://")) problems.push(`${where}: repo must be an https address`);
    if (!nonEmpty(a.folder) || /[\\/:*?"<>|]/.test(a.folder) || a.folder === "." || a.folder === "..") problems.push(`${where}: folder must be a plain folder name`);
    return { id: a.id, name: a.name, repo: a.repo, folder: a.folder, ...nonEmpty(a.summary) ? { summary: a.summary } : {} };
  });
  if (problems.length) throw new Error(problems.join("\n"));
  return { schema: 1, apps };
}
function loadCatalog(kitDir) {
  const file = import_node_path7.default.join(kitDir, "catalog", "apps.json");
  let raw;
  try {
    raw = JSON.parse(import_node_fs7.default.readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`${file} could not be read (${e instanceof Error ? e.message : String(e)})`, { cause: e });
  }
  return validateCatalog(raw);
}
var placeholders = (text2) => [...String(text2).matchAll(/\{([a-zA-Z0-9]+)\}/g)].map((m) => m[1]);
function checkSteps(steps, where, problems) {
  if (steps === void 0) return [];
  if (!Array.isArray(steps)) {
    problems.push(`${where} must be a list of commands`);
    return [];
  }
  return steps.map((s, i) => {
    if (!Array.isArray(s) || s.length < 2 || !s.every(nonEmpty)) {
      problems.push(`${where} ${i + 1} must be a command and its arguments, like ["npm", "ci"]`);
      return [];
    }
    if (!STEP_PROGRAMS.includes(s[0])) problems.push(`${where} ${i + 1}: only ${STEP_PROGRAMS.join(", ")} may run, not ${JSON.stringify(s[0])}`);
    if (s.some((a) => /[&|<>^%\r\n]/.test(a))) problems.push(`${where} ${i + 1}: an argument holds a shell character`);
    return [...s];
  });
}
function validateManifest(raw, entry) {
  const problems = [];
  if (!isObject2(raw)) throw new Error("the manifest is not a JSON object");
  if (looksLikeKeyMaterial(JSON.stringify(raw))) throw new Error("the manifest holds something that looks like a key: a manifest carries names only");
  if (raw.schema !== 1) problems.push(`schema must be 1, not ${JSON.stringify(raw.schema)}`);
  if (!nonEmpty(raw.app) || !NAME2.test(raw.app)) problems.push(`app ${JSON.stringify(raw.app)} is not an app name`);
  if (!nonEmpty(raw.name)) problems.push("no name");
  if (!nonEmpty(raw.repo) || !raw.repo.startsWith("https://")) problems.push("repo must be an https address");
  if (entry) {
    if (raw.app !== entry.id) problems.push(`app is ${JSON.stringify(raw.app)}, the catalog calls it ${entry.id}`);
    if (nonEmpty(raw.repo) && !sameRepo(raw.repo, entry.repo)) problems.push(`repo ${raw.repo} is not the catalog's ${entry.repo}`);
  }
  const asks = [];
  if (raw.ask !== void 0 && !Array.isArray(raw.ask)) problems.push("ask must be a list");
  for (const [i, a] of (Array.isArray(raw.ask) ? raw.ask : []).entries()) {
    if (!isObject2(a) || !nonEmpty(a.id) || !ASK_ID.test(a.id)) {
      problems.push(`ask ${i + 1} needs an id like "site"`);
      continue;
    }
    if (asks.some((x) => x.id === a.id)) problems.push(`ask ${a.id} is there twice`);
    if (!nonEmpty(a.label)) problems.push(`ask ${a.id} needs a label`);
    if (a.from !== void 0 && !(nonEmpty(a.from) && VARIABLE.test(a.from))) problems.push(`ask ${a.id}: from must be a variable name`);
    if (a.kind !== void 0 && !ASK_KINDS.includes(a.kind)) problems.push(`ask ${a.id}: kind must be one of ${ASK_KINDS.join(", ")}`);
    if (a.default !== void 0 && typeof a.default !== "string") problems.push(`ask ${a.id}: default must be text`);
    asks.push({ id: a.id, label: a.label, kind: a.kind ?? "text", ...a.from ? { from: a.from } : {}, ...a.default !== void 0 ? { default: a.default } : {}, optional: a.optional === true });
  }
  const askIds = new Set(asks.map((a) => a.id));
  const checkPlaceholders = (text2, where) => {
    for (const id of placeholders(text2)) if (!askIds.has(id)) problems.push(`${where} uses {${id}}, which no ask gives`);
  };
  const install = checkSteps(raw.install, "install step", problems);
  const services = [];
  if (!Array.isArray(raw.services)) problems.push("services must be a list");
  for (const [i, s] of (Array.isArray(raw.services) ? raw.services : []).entries()) {
    if (!isObject2(s) || !nonEmpty(s.module)) {
      problems.push(`service ${i + 1} needs a module`);
      continue;
    }
    const m = s.module.replace(/\\/g, "/");
    if (m.startsWith("/") || /^[a-zA-Z]:/.test(m) || m.split("/").includes("..") || !/\.(mjs|js)$/.test(m)) problems.push(`service ${s.module}: the module must be a .mjs or .js path inside the app`);
    let roles;
    if (s.roles !== void 0) {
      if (!Array.isArray(s.roles) || s.roles.length === 0 || !s.roles.every((r) => ROLES.includes(r))) problems.push(`service ${s.module}: roles must be some of ${ROLES.join(", ")}`);
      else roles = [...s.roles];
    }
    const build = checkSteps(s.build, `service ${s.module} build step`, problems);
    services.push({ module: m, ...roles ? { roles } : {}, ...build.length ? { build } : {}, ...s.leased === true ? { leased: true } : {} });
  }
  const origins = [];
  if (raw.origins !== void 0 && !Array.isArray(raw.origins)) problems.push("origins must be a list");
  for (const o of Array.isArray(raw.origins) ? raw.origins : []) {
    if (!nonEmpty(o)) {
      problems.push("an origin is empty");
      continue;
    }
    checkPlaceholders(o, `origin ${o}`);
    if (!placeholders(o).length && !/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(o)) problems.push(`origin ${o} must be https://host`);
    origins.push(o);
  }
  const variables = [];
  if (raw.variables !== void 0 && !Array.isArray(raw.variables)) problems.push("variables must be a list");
  for (const [i, v] of (Array.isArray(raw.variables) ? raw.variables : []).entries()) {
    if (!isObject2(v) || !nonEmpty(v.name) || !VARIABLE.test(v.name)) {
      problems.push(`variable ${i + 1} needs a NAME_LIKE_THIS`);
      continue;
    }
    if (!KINDS.includes(v.kind)) problems.push(`variable ${v.name}: kind must be plain, keyfile or secret`);
    if (v.value !== void 0) {
      if (v.kind !== "plain") problems.push(`variable ${v.name}: a ${v.kind} variable never has a value in the manifest`);
      else if (typeof v.value !== "string") problems.push(`variable ${v.name}: value must be text`);
      else checkPlaceholders(v.value, `variable ${v.name}`);
    }
    if (variables.some((x) => x.name === v.name)) problems.push(`variable ${v.name} is there twice`);
    variables.push({ name: v.name, kind: v.kind, ...v.kind === "plain" && typeof v.value === "string" ? { value: v.value } : {}, optional: v.optional === true, ...nonEmpty(v.note) ? { note: v.note } : {} });
  }
  let lease;
  if (raw.lease !== void 0) {
    if (!isObject2(raw.lease) || !nonEmpty(raw.lease.app) || !NAME2.test(raw.lease.app)) problems.push("lease needs an app name");
    else {
      lease = { app: raw.lease.app };
      for (const [k, rule] of [["project", PROJECT_ID2], ["database", DATABASE_ID2]]) {
        const v = raw.lease[k];
        if (v === void 0) continue;
        if (!nonEmpty(v)) {
          problems.push(`lease ${k} must be text`);
          continue;
        }
        if (placeholders(v).length) checkPlaceholders(v, `lease ${k}`);
        else if (!rule.test(v)) problems.push(`lease ${k} ${JSON.stringify(v)} is not a valid id`);
        lease[k] = v;
      }
    }
  }
  if (variables.some((v) => v.kind === "keyfile") && !lease) problems.push("a keyfile variable needs a lease (its key is the lease key kept in the profile)");
  if (problems.length) throw new Error(problems.join("\n"));
  return { schema: 1, app: raw.app, name: raw.name, repo: raw.repo, ask: asks, install, services, origins, variables, ...lease ? { lease } : {} };
}
var servicesFor = (manifest, role) => manifest.services.filter((s) => !s.roles || s.roles.includes(role));

// src/service/manifestSync.ts
var isObject3 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var keyOf = (p) => {
  const r = import_node_path8.default.resolve(p);
  return process.platform === "win32" ? r.toLowerCase() : r;
};
var ROOT_SEARCH_LEVELS = 6;
function roleOfLease(lease) {
  if (lease === "solo") return "solo";
  if (isFirestoreLease(lease) && lease.firestore.preferred) return "mini";
  return "pc";
}
function readAppManifest(folder, entry) {
  let text2;
  try {
    text2 = import_node_fs8.default.readFileSync(import_node_path8.default.join(folder, MANIFEST_FILE), "utf8");
  } catch (err) {
    const code = err.code;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    return { ok: false, error: `could not be read (${code ?? "error"})` };
  }
  if (looksLikeKeyMaterial(text2)) return { ok: false, error: "holds something that looks like a key: a manifest carries names only" };
  let raw;
  try {
    raw = JSON.parse(text2.replace(/^\uFEFF/, ""));
  } catch {
    return { ok: false, error: "is not valid JSON" };
  }
  if (!isObject3(raw)) return { ok: false, error: "is not a JSON object" };
  const origins = Array.isArray(raw.origins) ? raw.origins : [];
  try {
    return { ok: true, manifest: validateManifest({ ...raw, origins: [] }, entry), origins };
  } catch (err) {
    const first = (err instanceof Error ? err.message : String(err)).split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 3).join("; ");
    return { ok: false, error: `is not a valid manifest: ${first}` };
  }
}
function appRootOf(moduleFile) {
  let d = import_node_path8.default.dirname(import_node_path8.default.resolve(moduleFile));
  for (let i = 0; i < ROOT_SEARCH_LEVELS; i++) {
    if (import_node_fs8.default.existsSync(import_node_path8.default.join(d, MANIFEST_FILE))) return d;
    if (import_node_fs8.default.existsSync(import_node_path8.default.join(d, ".git"))) return void 0;
    const up = import_node_path8.default.dirname(d);
    if (up === d) return void 0;
    d = up;
  }
  return void 0;
}
function createManifestSync(o) {
  const { home, log, importModule } = o;
  const failedImports = /* @__PURE__ */ new Map();
  let complaints = /* @__PURE__ */ new Set();
  let lastApps;
  const run = async () => {
    const now = /* @__PURE__ */ new Set();
    const complain = (message) => {
      now.add(message);
      if (!complaints.has(message)) log.warn(message);
    };
    try {
      return await runOnce(complain);
    } finally {
      complaints = now;
    }
  };
  const findApps = (complain, snapshot) => {
    const apps = [];
    const watch = [];
    const seen = /* @__PURE__ */ new Set();
    const byId = /* @__PURE__ */ new Map();
    const consider = (folder, expect = {}, missingIsNews = false) => {
      if (typeof folder !== "string" || !import_node_path8.default.isAbsolute(folder)) return;
      const k = keyOf(folder);
      if (seen.has(k)) return;
      seen.add(k);
      const r = readAppManifest(folder, expect.entry);
      if (r === null) {
        if (missingIsNews) complain(`${folder} is listed by the setup but holds no ${MANIFEST_FILE}: nothing to register from it`);
        return;
      }
      watch.push(folder);
      if (!r.ok) {
        complain(`the manifest in ${folder} ${r.error}; what it lists stays as it is`);
        return;
      }
      if (expect.id !== void 0 && r.manifest.app !== expect.id) {
        complain(`the manifest in ${folder} is of the app ${r.manifest.app}, the setup calls that folder ${expect.id}: it is ignored`);
        return;
      }
      const dup = byId.get(r.manifest.app);
      if (dup) {
        complain(`${folder} holds the manifest of ${r.manifest.app}, which ${dup.folder} holds too: the first one is used`);
        return;
      }
      const root = { id: r.manifest.app, folder, manifest: r.manifest, origins: r.origins };
      byId.set(root.id, root);
      apps.push(root);
    };
    const state = loadState(home);
    for (const [id, a] of Object.entries(state?.apps ?? {})) consider(a?.folder, { id }, true);
    const kitFolder = o.kitFolder ?? state?.kit?.folder;
    if (typeof state?.appsFolder === "string" && import_node_path8.default.isAbsolute(state.appsFolder) && kitFolder) {
      let catalog;
      try {
        catalog = loadCatalog(kitFolder);
      } catch (err) {
        if (import_node_fs8.default.existsSync(import_node_path8.default.join(kitFolder, "catalog", "apps.json"))) complain(`the catalog could not be read (${publicMessage(err)}): the apps in the apps folder are not looked for`);
      }
      for (const entry of catalog?.apps ?? []) consider(import_node_path8.default.join(state.appsFolder, entry.folder), { id: entry.id, entry });
    }
    for (const e of Object.values(snapshot.services)) {
      if (!e.module || !import_node_path8.default.isAbsolute(e.module)) continue;
      const root = appRootOf(e.module);
      if (root) consider(root);
    }
    return { apps, watch };
  };
  const runOnce = async (complain) => {
    const snapshot = loadSettings(home);
    const state = loadState(home);
    const role = o.role ?? (state && ROLES.includes(state.role) ? state.role : roleOfLease(snapshot.lease));
    const { apps, watch } = findApps(complain, snapshot);
    const ids = apps.map((a) => a.id).sort().join(", ");
    if (ids !== lastApps) {
      log.info(ids ? `installed apps with a manifest: ${ids} (this machine is ${role})` : "no installed app with a manifest found");
      lastApps = ids;
    }
    const listed = /* @__PURE__ */ new Map();
    for (const app of apps) {
      listed.set(app.id, servicesFor(app.manifest, role).map((s2) => {
        const file = import_node_path8.default.join(app.folder, ...s2.module.split("/"));
        return { module: s2.module, file, key: keyOf(file), ...s2.build?.length ? { build: s2.build } : {} };
      }));
    }
    const registered = /* @__PURE__ */ new Set();
    for (const e of Object.values(snapshot.services)) if (e.module) registered.add(keyOf(e.module));
    const defs = /* @__PURE__ */ new Map();
    for (const list of listed.values()) {
      for (const m of list) {
        if (registered.has(m.key) || defs.has(m.key)) continue;
        let mtime;
        try {
          mtime = import_node_fs8.default.statSync(m.file).mtimeMs;
        } catch {
          continue;
        }
        const failed = failedImports.get(m.key);
        if (failed && failed.mtime === mtime) {
          defs.set(m.key, { error: failed.error });
          continue;
        }
        try {
          const def = definitionOf(await importModule(m.file));
          defs.set(m.key, { name: def.name, app: def.app, kind: def.kind });
          failedImports.delete(m.key);
        } catch (err) {
          const error = publicMessage(err);
          failedImports.set(m.key, { mtime, error });
          defs.set(m.key, { error });
        }
      }
    }
    const s = loadSettings(home);
    const lines = [];
    let changed = false;
    const byPath = /* @__PURE__ */ new Map();
    for (const [name, e] of Object.entries(s.services)) if (e.module) byPath.set(keyOf(e.module), name);
    const pendingByApp = /* @__PURE__ */ new Map();
    for (const app of apps) {
      const list = listed.get(app.id) ?? [];
      const keys = new Set(list.map((m) => m.key));
      const pending2 = [];
      const pend = (m, why, error, alreadyRegistered = false) => {
        pending2.push({ app: app.id, folder: app.folder, module: m.module, why, ...error ? { error } : {}, ...m.build ? { build: m.build } : {} });
        const steps = m.build?.map((b) => b.join(" ")).join(", then ");
        complain(why === "missing" ? `${m.module} of ${app.id} is not there yet${steps ? ` (build it: ${steps}, in ${app.folder})` : ""}; ${alreadyRegistered ? "it is registered, and starts once its file is there" : "it is registered once its file is there"}` : `${m.module} of ${app.id} could not be loaded (${error}); it is registered once it loads`);
      };
      for (const m of list) {
        const present = import_node_fs8.default.existsSync(m.file);
        const name = byPath.get(m.key);
        if (name) {
          const e = s.services[name];
          if (e.manifest !== app.id) {
            e.manifest = app.id;
            if (!e.on) e.offByHand = true;
            changed = true;
            lines.push(`took over ${name} from the manifest of ${app.id}: it was registered by hand, it stays ${e.on ? "on" : "off"}`);
          } else if (e.gone) {
            delete e.gone;
            changed = true;
            if (!e.on && !e.offByHand) {
              e.on = true;
              lines.push(`${name} is in the manifest of ${app.id} again: switched on`);
            } else lines.push(`${name} is in the manifest of ${app.id} again${e.on ? "" : ", but stays off (switched off by hand)"}`);
          }
          if (!present) pend(m, "missing", void 0, true);
          continue;
        }
        if (!present) {
          pend(m, "missing");
          continue;
        }
        const d = defs.get(m.key);
        if (!d) continue;
        if ("error" in d) {
          pend(m, "error", d.error);
          continue;
        }
        if (s.services[d.name]) {
          complain(`${m.module} of ${app.id} defines the service ${d.name}, which is registered from another module already: left as it is`);
          continue;
        }
        s.services[d.name] = { module: m.file, app: d.app, kind: d.kind, on: true, manifest: app.id };
        byPath.set(m.key, d.name);
        changed = true;
        lines.push(`registered ${d.name} (${d.kind}, ${d.app}) from the manifest of ${app.id}, switched on`);
      }
      for (const [name, e] of Object.entries(s.services)) {
        if (e.manifest !== app.id || e.gone || !e.module || keys.has(keyOf(e.module))) continue;
        e.gone = true;
        changed = true;
        lines.push(`${name} is gone from the manifest of ${app.id}: ${e.on ? "switched off" : "it was off already"} (not deleted)`);
        e.on = false;
      }
      pendingByApp.set(app.id, pending2);
    }
    const before = JSON.stringify(s.pending ?? []);
    const keep = (s.pending ?? []).filter((p) => !pendingByApp.has(p.app) && import_node_fs8.default.existsSync(p.folder));
    const pending = [...keep, ...[...pendingByApp.values()].flat()].sort((a, b) => `${a.app}/${a.module}`.localeCompare(`${b.app}/${b.module}`));
    if (JSON.stringify(pending) !== before) {
      changed = true;
      if (pending.length) s.pending = pending;
      else delete s.pending;
    }
    const listedBy = /* @__PURE__ */ new Map();
    for (const app of apps) {
      for (const raw of app.origins) {
        if (typeof raw !== "string") {
          complain(`an origin in the manifest of ${app.id} is not text: refused`);
          continue;
        }
        if (placeholders(raw).length) continue;
        let origin;
        try {
          origin = normalizeOrigin(raw);
        } catch (err) {
          complain(`refused the origin ${JSON.stringify(raw)} of the manifest of ${app.id}: ${err instanceof Error ? err.message : String(err)}`);
          continue;
        }
        const by = listedBy.get(origin) ?? [];
        if (!by.includes(app.id)) by.push(app.id);
        listedBy.set(origin, by);
      }
    }
    for (const [origin, by] of listedBy) {
      if (s.originsOff?.includes(origin)) continue;
      if (s.origins.includes(origin)) {
        const from = s.originsFrom?.[origin];
        if (from && !by.includes(from)) {
          (s.originsFrom ??= {})[origin] = by[0];
          changed = true;
        }
        continue;
      }
      s.origins.push(origin);
      (s.originsFrom ??= {})[origin] = by[0];
      changed = true;
      lines.push(`allowed the origin ${origin} from the manifest of ${by[0]}`);
    }
    const read = new Set(apps.map((a) => a.id));
    for (const [origin, from] of Object.entries(s.originsFrom ?? {})) {
      if (!read.has(from) || listedBy.has(origin)) continue;
      s.origins = s.origins.filter((x) => x !== origin);
      delete s.originsFrom?.[origin];
      changed = true;
      lines.push(`the origin ${origin} is gone from the manifest of ${from}: removed`);
    }
    if (s.originsFrom && !Object.keys(s.originsFrom).length) delete s.originsFrom;
    if (changed) {
      saveSettings(home, s);
      for (const l of lines) log.info(l);
    }
    return { changed, apps: apps.map((a) => a.id), watch };
  };
  return { run };
}

// src/service/tray.ts
var import_node_child_process3 = require("child_process");
var import_node_fs9 = __toESM(require("fs"), 1);
var import_node_path9 = __toESM(require("path"), 1);
var import_node_readline = __toESM(require("readline"), 1);
var import_node_url3 = require("url");
var TRAY_STATE_FILE = "tray.json";
var TIP_MAX = 63;
var MAX_ACTIONS = 8;
var PING_MS = 25e3;
var TRAY_RESTARTS = 3;
var TRAY_STABLE_MS = 10 * 6e4;
var TRAY_RESTART_DELAY_MS = 2e3;
var ICON_CHECK_MS = 3e4;
var ACTION_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$/;
var TITLE_MAX = 60;
var STATUS_MAX = 120;
var MENU_MAX = 16;
var MENU_TOKEN = /^(?:open|actions|services|pending|pause|autostart|hide|quit|exit|-|action:[A-Za-z0-9][A-Za-z0-9_.-]{0,39})$/;
var DEFAULT_MENU = ["open", "-", "actions", "-", "services", "-", "pending", "pause", "-", "hide"];
var EXIT_ID = "exit";
var CLOSE_DELAY_MS = 1500;
var CLOSE_RETRY_MS = 2e3;
var CLOSE_PASSES = 4;
var EXIT_WAIT_MS = 15e3;
var EXIT_DONE_DELAY_MS = 500;
var MAX_ORIGINS = 4;
var MAX_TITLES = 4;
var WINDOW_TITLE_MAX = 80;
function iconStamp(file) {
  if (!file) return void 0;
  try {
    const st = import_node_fs9.default.statSync(file);
    return st.isFile() ? `${Math.floor(st.mtimeMs)}-${st.size}` : void 0;
  } catch {
    return void 0;
  }
}
var emptyTrayState = () => ({ page: 0, services: {}, pending: 0, actions: [], paused: false, exited: false });
var whole = (n) => typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
var trayCount = (s) => whole(s.page) + Object.values(s.services).reduce((a, n) => a + whole(n), 0);
var trayLabel = (count) => count < 1 ? "" : count > 99 ? "99+" : String(Math.floor(count));
var cut = (text2, max) => text2.length <= max ? text2 : `${text2.slice(0, max - 3)}...`;
var trayStatusText = (text2) => text2.replace(new RegExp("\\p{Cc}+", "gu"), " ").replace(/\s+/g, " ").trim().slice(0, STATUS_MAX);
function trayTip(name, s, status, update) {
  const n = trayCount(s);
  const pending = whole(s.pending);
  const line = s.status ? s.status : `${n} new${n ? "" : " (none)"}`;
  const note = update ? updateTip(update) : "";
  return cut(
    `${name}: ${line}${pending ? `, ${pending} changes waiting` : ""}${s.paused ? " (timed jobs paused)" : ""}${status ? ` - ${status}` : ""}`,
    TIP_MAX - note.length
  ) + note;
}
var menuText = (text2) => cut(text2, TITLE_MAX).replace(/&/g, "&&");
var SERVICE_ENTRY_MAX = 12;
var UPDATE_ID = "update";
var updateEntry = (u) => u.state === "ready" ? { id: UPDATE_ID, text: "Restart to update", bold: true } : { id: UPDATE_ID, text: u.state === "waiting" ? "Restarting when the running jobs finish..." : "Restarting...", disabled: true };
var updateTip = (u) => u.state === "ready" ? " - update ready" : u.state === "waiting" ? " - update waits for jobs" : " - restarting";
var exitEntry = () => ({ id: EXIT_ID, text: "Exit" });
var EXIT_WAIT_ID = "exit-wait";
var exitWaitEntry = () => ({ id: EXIT_WAIT_ID, text: "Exit (open its window once first)", disabled: true });
function trayMenu(name, s, entries = {}, autostart = false, update) {
  const pending = whole(s.pending);
  const items = [];
  const placed = /* @__PURE__ */ new Set();
  const add = (item) => {
    if (placed.has(item.id)) return;
    placed.add(item.id);
    items.push(item);
  };
  const action = (a) => {
    add({ id: `action:${a.id}`, text: menuText(a.title) });
  };
  for (const entry of s.menu?.length ? s.menu : DEFAULT_MENU) {
    if (entry === "-") items.push({ sep: true });
    else if (entry === "open") add({ id: "open", text: menuText(`Open ${name}`), bold: true });
    else if (entry === "actions") s.actions.forEach(action);
    else if (entry.startsWith("action:")) {
      const a = s.actions.find((x) => `action:${x.id}` === entry);
      if (a) action(a);
    } else if (entry === "services") {
      if (placed.has("services")) continue;
      placed.add("services");
      for (const service of Object.keys(entries).sort()) {
        for (const e of entries[service] ?? []) {
          if ("sep" in e) {
            items.push({ sep: true });
            continue;
          }
          items.push({ id: `svc:${service}:${e.id}`, text: menuText(e.text), ...e.checked !== void 0 ? { checked: e.checked } : {}, ...e.disabled ? { disabled: true } : {} });
        }
      }
    } else if (entry === "pending") add({ id: "pending", text: `Changes waiting for the desktop: ${pending}`, disabled: !pending });
    else if (entry === "pause") add({ id: "pause", text: "Pause timed jobs", checked: s.paused });
    else if (entry === "autostart") add({ id: "autostart", text: "Start with Windows", checked: autostart });
    else if (entry === "hide") add({ id: "hide", text: "Hide this icon until next close" });
  }
  if (update) {
    items.push({ sep: true });
    items.push(updateEntry(update));
  }
  items.push({ sep: true });
  items.push(s.linked ? exitEntry() : exitWaitEntry());
  return items.filter((item, i) => !item.sep || i > 0 && !items[i - 1].sep && items.slice(i + 1).some((x) => !x.sep));
}
var trayName = (app, conf) => conf.name?.trim() || app;
var appWord = (text2) => text2.normalize("NFKD").replace(new RegExp("\\p{M}", "gu"), "").toLowerCase().replace(/[^a-z0-9]/g, "");
function trayView(app, conf, s, hidden, entries = {}, status, autostart = false, update) {
  const name = trayName(app, conf);
  return {
    app,
    tip: trayTip(name, s, status, update),
    label: trayLabel(trayCount(s)),
    visible: !hidden,
    ...conf.icon ? { icon: conf.icon } : {},
    ...conf.color ? { color: conf.color } : {},
    letter: (name.match(/[\p{L}\p{N}]/u)?.[0] ?? "?").toUpperCase(),
    menu: trayMenu(name, s, entries, autostart, update)
  };
}
function asciiJson(v) {
  return JSON.stringify(v).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}
function readAction(a) {
  if (typeof a !== "object" || a === null) return void 0;
  const { id, title, url } = a;
  if (typeof id !== "string" || !ACTION_ID.test(id) || typeof title !== "string" || !title.trim() || typeof url !== "string") return void 0;
  try {
    new URL(url);
  } catch {
    return void 0;
  }
  return { id, title: title.trim().slice(0, TITLE_MAX), url };
}
function readAppState(raw) {
  const s = emptyTrayState();
  if (typeof raw !== "object" || raw === null) return s;
  const r = raw;
  s.page = whole(r.page);
  s.pending = whole(r.pending);
  s.paused = r.paused === true;
  s.exited = r.exited === true || r.quit === true;
  if (r.linked === true) s.linked = true;
  if (Array.isArray(r.origins)) {
    const origins = r.origins.map(pageOrigin).filter((o) => o !== void 0);
    const unique = origins.filter((o, i) => origins.indexOf(o) === i).slice(-MAX_ORIGINS);
    if (unique.length) s.origins = unique;
  }
  if (Array.isArray(r.titles)) {
    const titles = r.titles.map(windowTitle).filter((x) => x !== void 0);
    const unique = titles.filter((x, i) => titles.indexOf(x) === i).slice(-MAX_TITLES);
    if (unique.length) s.titles = unique;
  }
  if (typeof r.services === "object" && r.services !== null) {
    for (const [k, v] of Object.entries(r.services)) if (whole(v)) s.services[k] = whole(v);
  }
  if (Array.isArray(r.actions)) s.actions = r.actions.map(readAction).filter((a) => !!a).slice(0, MAX_ACTIONS);
  if (typeof r.status === "string" && trayStatusText(r.status)) s.status = trayStatusText(r.status);
  if (Array.isArray(r.menu)) {
    const menu = r.menu.filter((t) => typeof t === "string" && MENU_TOKEN.test(t)).slice(0, MENU_MAX);
    if (menu.length) s.menu = menu;
  }
  return s;
}
var isMenu = (m) => Array.isArray(m) && m.length <= MENU_MAX && m.every((t) => typeof t === "string" && MENU_TOKEN.test(t));
function readTrayState(home) {
  const out = {};
  try {
    const raw = JSON.parse(import_node_fs9.default.readFileSync(import_node_path9.default.join(home, TRAY_STATE_FILE), "utf8"));
    for (const [app, s] of Object.entries(typeof raw.apps === "object" && raw.apps !== null ? raw.apps : {})) out[app] = readAppState(s);
  } catch {
  }
  return out;
}
function clearExitedInFile(home, app) {
  const file = import_node_path9.default.join(home, TRAY_STATE_FILE);
  let text2;
  try {
    text2 = import_node_fs9.default.readFileSync(file, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return false;
    throw e;
  }
  const raw = JSON.parse(text2);
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error(`${TRAY_STATE_FILE} does not hold an object`);
  const entry = raw.apps && Object.prototype.hasOwnProperty.call(raw.apps, app) ? raw.apps[app] : void 0;
  if (typeof entry !== "object" || entry === null || entry.exited !== true && entry.quit !== true) return false;
  entry.exited = false;
  delete entry.quit;
  writeFileAtomicSync(file, `${JSON.stringify(raw, null, 2)}
`);
  return true;
}
var TRAY_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -AssemblyName System.Windows.Forms",
  "Add-Type -AssemblyName System.Drawing",
  "Add-Type -AssemblyName UIAutomationClient",
  "Add-Type -AssemblyName UIAutomationTypes",
  "$r = New-Object System.IO.StreamReader([Console]::OpenStandardInput())",
  "function Send($o) { try { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress)); [Console]::Out.Flush() } catch { } }",
  "function Hex($v, $d) { if (-not $v) { return $d }; try { return [System.Drawing.ColorTranslator]::FromHtml([string]$v) } catch { return $d } }",
  "function Pill($g, $b, $x, $y, $w, $h) { $g.FillEllipse($b, [float]$x, [float]$y, [float]$h, [float]$h); $g.FillEllipse($b, [float]($x + $w - $h), [float]$y, [float]$h, [float]$h); if ($w -gt $h) { $g.FillRectangle($b, [float]($x + $h / 2), [float]$y, [float]($w - $h), [float]$h) } }",
  "function Center($g, $t, $f, $b, $x, $y, $w, $h) { $sf = New-Object System.Drawing.StringFormat; $sf.Alignment = [System.Drawing.StringAlignment]::Center; $sf.LineAlignment = [System.Drawing.StringAlignment]::Center; $g.DrawString([string]$t, $f, $b, (New-Object System.Drawing.RectangleF([float]$x, [float]$y, [float]$w, [float]$h)), $sf); $sf.Dispose() }",
  "function Face($j) { $k = [string]$j.app + '|' + [string]$j.label + '|' + [string]$j.icon + '|' + [string]$j.stamp + '|' + [string]$j.color + '|' + [string]$j.letter; if ($s.faces.ContainsKey($k)) { return $s.faces[$k] }; $b = New-Object System.Drawing.Bitmap(32, 32); $g = [System.Drawing.Graphics]::FromImage($b); $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias; $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAlias; $done = $false; if ($j.icon) { try { $p = [string]$j.icon; if ($p.ToLower().EndsWith('.ico')) { $ico = New-Object System.Drawing.Icon($p, 32, 32); $img = $ico.ToBitmap(); $ico.Dispose() } else { $img = [System.Drawing.Image]::FromFile($p) }; if ($img.Width -ne 32 -or $img.Height -ne 32) { $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic; $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality }; $g.DrawImage($img, 0, 0, 32, 32); $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::Default; $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Default; $img.Dispose(); $done = $true } catch { } }; if (-not $done) { $tb = New-Object System.Drawing.SolidBrush((Hex $j.color ([System.Drawing.Color]::FromArgb(58, 90, 64)))); Pill $g $tb 1 1 30 30; $tb.Dispose(); $f = New-Object System.Drawing.Font('Segoe UI', 17, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel); Center $g $j.letter $f ([System.Drawing.Brushes]::White) 0 1 32 32; $f.Dispose() }; if ($j.label) { $f = New-Object System.Drawing.Font('Segoe UI', 13, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel); $tw = [int][Math]::Ceiling($g.MeasureString([string]$j.label, $f, 64, [System.Drawing.StringFormat]::GenericTypographic).Width); $w = [Math]::Min(32, [Math]::Max(19, $tw + 8)); $x = 32 - $w; Pill $g ([System.Drawing.Brushes]::White) $x 0 $w 19; $red = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(232, 17, 35)); Pill $g $red ($x + 1) 1 ($w - 2) 17; $red.Dispose(); Center $g $j.label $f ([System.Drawing.Brushes]::White) $x 0 $w 19; $f.Dispose() }; $g.Dispose(); $ic = [System.Drawing.Icon]::FromHandle($b.GetHicon()); $b.Dispose(); $s.faces[$k] = $ic; return $ic }",
  "function SetMenu($e, $a, $items) { $old = $e.ni.ContextMenuStrip; $m = New-Object System.Windows.Forms.ContextMenuStrip; foreach ($it in @($items)) { if ($it.sep) { [void]$m.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator)); continue }; $i = New-Object System.Windows.Forms.ToolStripMenuItem([string]$it.text); $i.Tag = $a + '|' + [string]$it.id; if ($it.bold) { $i.Font = New-Object System.Drawing.Font($i.Font, [System.Drawing.FontStyle]::Bold) }; if ($it.disabled) { $i.Enabled = $false }; if ($it.checked) { $i.Checked = $true }; $i.Add_Click({ param($o, $ev) $t = [string]$o.Tag; $n = $t.IndexOf('|'); Send @{ app = $t.Substring(0, $n); click = $t.Substring($n + 1) } }); [void]$m.Items.Add($i) }; $e.ni.ContextMenuStrip = $m; if ($old) { $old.Dispose() } }",
  "function SetIcon($j) { $a = [string]$j.app; $e = $s.icons[$a]; if (-not $e) { $ni = New-Object System.Windows.Forms.NotifyIcon; $ni.Tag = $a; $ni.Add_MouseClick({ param($o, $ev) if ($ev.Button -eq [System.Windows.Forms.MouseButtons]::Left) { Send @{ app = [string]$o.Tag; click = 'open' } } }); $e = @{ ni = $ni; menu = '' }; $s.icons[$a] = $e }; $e.ni.Icon = (Face $j); $e.ni.Text = [string]$j.tip; $mk = ConvertTo-Json -InputObject @($j.menu) -Compress -Depth 4; if ($mk -ne $e.menu) { SetMenu $e $a $j.menu; $e.menu = $mk }; $e.ni.Visible = [bool]$j.visible }",
  "function DropIcon($a) { $e = $s.icons[$a]; if ($e) { $e.ni.Visible = $false; $e.ni.Dispose(); $s.icons.Remove($a) } }",
  "function Balloon($j) { $e = $s.icons[[string]$j.app]; if ([string]::IsNullOrWhiteSpace([string]$j.text)) { return }; if ($e -and $e.ni.Visible) { $e.ni.ShowBalloonTip(6000, [string]$j.title, [string]$j.text, [System.Windows.Forms.ToolTipIcon]::Info) } }",
  "function CloseApp($j) { $n = 0; $sep = '\\s+[-|:' + [char]0x2013 + [char]0x2014 + [char]0x00b7 + ']\\s+'; try { $A = [System.Windows.Automation.AutomationElement]; $ws = $A::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, (New-Object System.Windows.Automation.PropertyCondition($A::ClassNameProperty, 'Chrome_WidgetWin_1'))); foreach ($w in $ws) { try { $nm = [string]$w.Current.Name; if ($nm -match 'Google Chrome' -or $nm -match 'Microsoft.{0,2}Edge') { continue }; $pn = ''; try { $pn = [System.Diagnostics.Process]::GetProcessById([int]$w.Current.ProcessId).ProcessName } catch { }; if ($pn -ne 'chrome') { continue }; $hit = $false; foreach ($x in @($j.names)) { if ($x -and ($nm -eq [string]$x -or $nm -match ('^' + [regex]::Escape([string]$x) + $sep))) { $hit = $true } }; if (-not $hit) { $d = $w.FindFirst([System.Windows.Automation.TreeScope]::Descendants, (New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, [System.Windows.Automation.ControlType]::Document))); if ($d) { $u = [string]$d.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value; try { $o = ([System.Uri]$u).GetLeftPart([System.UriPartial]::Authority) } catch { $o = '' }; if ($o -and (@($j.origins) -contains $o)) { $hit = $true } } }; if ($hit) { $w.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern).Close(); $n++ } } catch { } } } catch { }; Send @{ closed = [string]$j.app; n = $n } }",
  "function ShellCheck() { try { $A = [System.Windows.Automation.AutomationElement]; $e = $A::RootElement.FindFirst([System.Windows.Automation.TreeScope]::Children, (New-Object System.Windows.Automation.PropertyCondition($A::ClassNameProperty, 'Shell_TrayWnd'))); if ($e -eq $null) { return }; $h = [int]$e.Current.NativeWindowHandle; if ($s.tw -and $h -ne $s.tw) { foreach ($x in @($s.icons.Values)) { if ($x.ni.Visible) { $x.ni.Visible = $false; $x.ni.Visible = $true } }; Send @{ readded = $true } }; $s.tw = $h } catch { } }",
  "[Console]::Out.WriteLine('ready')",
  "[Console]::Out.Flush()",
  "$init = $r.ReadLine() | ConvertFrom-Json",
  "$s = @{ bp = [System.Diagnostics.Process]::GetProcessById([int]$init.pid); icons = @{}; faces = @{} }",
  "$ctx = New-Object System.Windows.Forms.ApplicationContext",
  "$tm = New-Object System.Windows.Forms.Timer",
  "$tm.Interval = 250",
  "$s.t = $r.ReadLineAsync()",
  "$tm.Add_Tick({ try { if ($s.bp.HasExited) { $ctx.ExitThread(); return }; while ($s.t.IsCompleted) { $l = $s.t.Result; if ($l -eq $null) { $ctx.ExitThread(); return }; $s.t = $r.ReadLineAsync(); $j = $l | ConvertFrom-Json; if ($j.set) { SetIcon $j.set }; if ($j.remove) { DropIcon ([string]$j.remove) }; if ($j.notify) { Balloon $j.notify }; if ($j.close) { CloseApp $j.close }; if ($j.exit) { $ctx.ExitThread(); return } } } catch { Send @{ error = [string]$_.Exception.Message }; $ctx.ExitThread() } })",
  "$shw = New-Object System.Windows.Forms.Timer",
  "$shw.Interval = 5000",
  "$shw.Add_Tick({ ShellCheck })",
  "$tm.Start()",
  "ShellCheck",
  "$shw.Start()",
  "Send @{ up = $true }",
  "[System.Windows.Forms.Application]::Run($ctx)",
  "$tm.Stop()",
  "$shw.Stop()",
  "foreach ($x in @($s.icons.Values)) { $x.ni.Visible = $false; $x.ni.Dispose() }",
  "[Environment]::Exit(0)"
].join("; ");
var powershellPath = (env = process.env) => import_node_path9.default.join(env.SystemRoot ?? env.windir ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
var trayArgs = () => ["-NoProfile", "-NonInteractive", "-STA", "-WindowStyle", "Hidden", "-Command", "-"];
var ENV_KEEP = /* @__PURE__ */ new Set([
  "SYSTEMROOT",
  "WINDIR",
  "SYSTEMDRIVE",
  "TEMP",
  "TMP",
  "USERPROFILE",
  "USERNAME",
  "USERDOMAIN",
  "COMPUTERNAME",
  "APPDATA",
  "LOCALAPPDATA",
  "HOMEDRIVE",
  "HOMEPATH",
  "PATH",
  "PATHEXT",
  "COMSPEC",
  "PROGRAMFILES",
  "PROGRAMFILES(X86)",
  "PROGRAMW6432",
  "PROGRAMDATA",
  "COMMONPROGRAMFILES",
  "PROCESSOR_ARCHITECTURE",
  "NUMBER_OF_PROCESSORS",
  "OS"
]);
function trayEnv(env = process.env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) if (v !== void 0 && ENV_KEEP.has(k.toUpperCase())) out[k] = v;
  return out;
}
function spawnTrayHost() {
  const p = (0, import_node_child_process3.spawn)(powershellPath(), trayArgs(), { env: trayEnv(), windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  const lines = [];
  const exits = [];
  let err = "";
  let ended = false;
  let exitCode = null;
  const detail = () => err.trim().slice(-400) || void 0;
  const exit = (code) => {
    if (ended) return;
    ended = true;
    exitCode = code;
    for (const cb of exits) cb(code, detail());
  };
  import_node_readline.default.createInterface({ input: p.stdout }).on("line", (l) => {
    for (const cb of lines) cb(l.trim());
  });
  p.stderr.on("data", (d) => {
    err = (err + d.toString()).slice(-2e3);
  });
  p.on("exit", (code) => exit(code));
  p.on("error", (e) => {
    err += e.message;
    exit(null);
  });
  p.stdin.on("error", () => void 0);
  p.stdin.write(`${TRAY_SCRIPT}
`);
  return {
    write: (l) => {
      if (!p.stdin.destroyed && p.stdin.writable) p.stdin.write(`${l}
`);
    },
    end: () => {
      if (!p.stdin.destroyed) p.stdin.end();
    },
    kill: () => {
      p.kill();
    },
    onLine: (cb) => {
      lines.push(cb);
    },
    onExit: (cb) => {
      if (ended) cb(exitCode, detail());
      else exits.push(cb);
    }
  };
}
async function loadOpenApp(pwaKit, importModule) {
  const specs = ["pwa-kit/browser"];
  if (pwaKit) {
    const file = import_node_path9.default.join(pwaKit, "dist", "browser", "index.js");
    specs.push((0, import_node_url3.pathToFileURL)(file).href, file);
  }
  for (const spec of specs) {
    try {
      const m = await importModule(spec);
      const openApp = m?.openApp;
      if (typeof openApp === "function") return (o) => openApp(o);
    } catch {
    }
  }
  return void 0;
}
function checkEntries(entries) {
  if (!Array.isArray(entries) || entries.length > SERVICE_ENTRY_MAX) {
    throw new Error(`desktop-kit/service: a service's tray entries are a list of ${SERVICE_ENTRY_MAX} at most`);
  }
  const seen = /* @__PURE__ */ new Set();
  return entries.map((e) => {
    if (typeof e !== "object" || e === null) throw new Error("desktop-kit/service: a tray entry is an object");
    if ("sep" in e) return { sep: true };
    if (typeof e.id !== "string" || !ACTION_ID.test(e.id)) {
      throw new Error(`desktop-kit/service: the tray entry id ${JSON.stringify(e.id)} is not letters, digits, "_", "." and "-" (40 at most)`);
    }
    if (seen.has(e.id)) throw new Error(`desktop-kit/service: two tray entries have the id ${e.id}`);
    seen.add(e.id);
    if (typeof e.text !== "string" || !e.text.trim()) throw new Error(`desktop-kit/service: the tray entry ${e.id} has no text`);
    return { id: e.id, text: e.text.trim(), ...e.checked !== void 0 ? { checked: e.checked === true } : {}, ...e.disabled ? { disabled: true } : {} };
  });
}
var Tray = class {
  constructor(o) {
    this.o = o;
    this.state = readTrayState(o.home);
    this.platform = o.platform ?? process.platform;
    let changed = false;
    for (const [app, s] of Object.entries(this.state)) {
      if (!s.exited || s.linked) continue;
      s.exited = false;
      changed = true;
      o.log.info(`${app}: running again (it had exited, but no page of it has ever opened its event stream, so no window of it could have brought it back)`);
    }
    if (changed) this.save();
  }
  o;
  setting = { on: false, apps: {} };
  state;
  /** app -> service -> what the service has on the menu */
  svc = /* @__PURE__ */ new Map();
  hidden = /* @__PURE__ */ new Set();
  autostart;
  streams = /* @__PURE__ */ new Map();
  child;
  up = false;
  sent = /* @__PURE__ */ new Map();
  restarts = 0;
  startedAt = 0;
  restartTimer;
  /** While the host is up: the look at each icon file again (a rewritten file is drawn again; DK.TRAY.ICON-FOLLOWS). */
  iconTimer;
  gaveUp = false;
  stopped = false;
  warnedPlatform = false;
  warnedLauncher = false;
  launcher;
  platform;
  update;
  /** Clicks on a service's entry that have not finished: work the host lets end before it restarts. */
  clicking = 0;
  /** The names a page used for an app that are not the tray's key for it (said once each in the log; DK.TRAY.EXIT.GONE). */
  aliased = /* @__PURE__ */ new Set();
  /** app -> the timer of the host's next close pass of its windows (after an Exit) */
  closing = /* @__PURE__ */ new Map();
  /** app -> when its Exit was clicked (ms): kept while the app has exited, to count the longest wait for a page that is saving */
  exitedAt = /* @__PURE__ */ new Map();
  /** The exited apps whose page said it is saving before its window closes (`exiting: true` in its report) and has not said it is done. */
  saving = /* @__PURE__ */ new Set();
  /** app -> the close pass that is waiting for a page that is saving (its timer, in `closing`, is the longest wait) */
  holdingPass = /* @__PURE__ */ new Map();
  /** Takes the tray setting (at the start and on each reload): the host starts, follows or ends with it. */
  configure(setting) {
    const next = setting ?? { on: false, apps: {} };
    if (next.pwaKit !== this.setting.pwaKit) this.launcher = void 0;
    const before = this.setting;
    this.setting = next;
    for (const app of Object.keys(before.apps)) {
      if (!this.enabled(app)) {
        this.sent.delete(app);
        if (this.up) this.child?.write(asciiJson({ remove: app }));
        this.closeStreams(app);
        this.stopClosing(app);
        this.forgetExitWait(app);
      }
    }
    if (!this.shouldRun()) {
      this.endHost();
      return;
    }
    if (!this.child && !this.restartTimer) {
      this.gaveUp = false;
      this.restarts = 0;
      this.startHost();
      return;
    }
    this.renderAll();
  }
  /** Shows (or, with undefined, clears) the update note on every icon: the tooltip's ending and the menu's last entry. */
  setUpdate(update) {
    if (update === void 0 ? this.update === void 0 : this.update?.state === update.state) return;
    this.update = update;
    this.renderAll();
  }
  /** Whether the menu offers "Restart to update" (the host can restart itself). */
  get canRestart() {
    return this.o.restart !== void 0;
  }
  /** Clicks on a service's entry still being handled (a click may start work the host must not cut off). */
  busy() {
    return this.clicking;
  }
  /** Whether the tray has an icon for this app (the switch on, the app named in the setting). */
  enabled(app) {
    return this.setting.on && Object.prototype.hasOwnProperty.call(this.setting.apps, app);
  }
  /**
   * DK.TRAY.EXIT.GONE: the tray's key for the app a page names in its routes (`/tray/<name>`, `/tray/<name>/events`). The
   * key itself, or else the one app whose key or tray name (`name` in the setting) is the same word as the page's name
   * (appWord): Brick Tracker's page says `bricktracker`, the tray's key for it is `lego-tracker` and its name "Brick
   * Tracker", and a page built so has linked (and so offers Exit) without being built again. A name that fits two apps, or
   * none, is no app (undefined). The first page to use a name that is not the key is told in the log.
   */
  resolve(name) {
    if (!this.setting.on) return void 0;
    if (this.enabled(name)) return name;
    const word = appWord(name);
    if (!word) return void 0;
    const hits = Object.entries(this.setting.apps).filter(([key, conf]) => appWord(key) === word || appWord(trayName(key, conf)) === word).map(([key]) => key);
    if (hits.length !== 1) return void 0;
    if (!this.aliased.has(name)) {
      this.aliased.add(name);
      this.o.log.info(`${hits[0]}: a page names it "${name}" (the tray's key for it is "${hits[0]}"); taken as the same app, but the page should use the key`);
    }
    return hits[0];
  }
  /** The menu's Pause timed jobs: the host skips the app's every() and daily() runs while it is checked. */
  paused(app) {
    return this.enabled(app) && this.state[app]?.paused === true;
  }
  /** The app has exited on this PC (the tray's Exit, ServiceTray.exit): no icon, no jobs, until a window of it opens. */
  exited(app) {
    return this.enabled(app) && this.state[app]?.exited === true;
  }
  /** The app's timed jobs are held back: paused from the menu, or the app has exited. */
  held(app) {
    return this.paused(app) || this.exited(app);
  }
  /** A service's part of its app's tray (ServiceContext.tray); `release` ends it when the service stops. */
  forService(app, service, autostart) {
    let apps = this.svc.get(app);
    if (!apps) {
      apps = /* @__PURE__ */ new Map();
      this.svc.set(app, apps);
    }
    const b = { entries: [], windows: [], dead: false };
    apps.set(service, b);
    return {
      setEntries: (entries) => {
        const list = checkEntries(entries);
        if (b.dead) return;
        b.entries = list;
        this.render(app);
      },
      onClick: (cb) => {
        if (!b.dead) b.click = cb;
      },
      notify: (title, text2) => {
        if (!b.dead) this.notify(app, title, text2);
      },
      setStatus: (text2) => {
        if (b.dead) return;
        b.status = text2?.trim() || void 0;
        this.render(app);
      },
      windowOpen: () => this.open(app),
      onWindow: (cb) => {
        if (!b.dead) b.windows.push(cb);
      },
      exit: () => {
        if (!b.dead) this.exitApp(app, `${service} (ctx.tray.exit)`);
      },
      quit: () => {
        if (!b.dead) this.exitApp(app, `${service} (ctx.tray.quit)`);
      },
      autostart
    };
  }
  /** The service stopped: its entries, status, click and window handlers go. */
  release(app, service) {
    const b = this.svc.get(app)?.get(service);
    if (!b) return;
    b.dead = true;
    this.svc.get(app)?.delete(service);
    this.render(app);
  }
  /** A balloon from the app's icon: only while the host draws it (Windows, the icon shown). */
  notify(app, title, text2) {
    const conf = this.enabled(app) ? this.setting.apps[app] : void 0;
    if (!conf || !this.up || !this.child || this.exited(app)) return;
    const body = cut(String(text2).trim(), 255);
    if (!body) {
      this.o.log.warn(`${app}: no balloon sent: its text is empty`);
      return;
    }
    const line = asciiJson({ notify: { app, title: cut(String(title).trim() || trayName(app, conf), TIP_MAX), text: body } });
    this.child.write(line);
  }
  /** A service's share of its app's count (ServiceContext.setCount). */
  setCount(app, service, n) {
    if (!this.enabled(app)) return;
    this.change(app, (s) => {
      if (whole(n)) s.services[service] = whole(n);
      else delete s.services[service];
    });
  }
  addCount(app, service, n) {
    if (!this.enabled(app)) return;
    this.setCount(app, service, whole(this.appState(app).services[service]) + Math.floor(Number.isFinite(n) ? n : 0));
  }
  /** A page's report. Returns an error for a body that is not a report; actions not of the page's origin are dropped. */
  report(app, body, origin) {
    if (typeof body !== "object" || body === null || Array.isArray(body)) return { error: "The body is not a JSON object" };
    const b = body;
    for (const k of ["count", "pending"]) {
      if (b[k] !== void 0 && (typeof b[k] !== "number" || !Number.isFinite(b[k]) || b[k] < 0)) return { error: `${k} is not a number of 0 or more` };
    }
    if (b.actions !== void 0 && !Array.isArray(b.actions)) return { error: "actions is not a list" };
    if (b.status !== void 0 && typeof b.status !== "string") return { error: "status is not a text" };
    if (b.title !== void 0 && typeof b.title !== "string") return { error: "title is not a text" };
    if (b.exiting !== void 0 && typeof b.exiting !== "boolean") return { error: "exiting is not true or false" };
    if (b.menu !== void 0 && !isMenu(b.menu)) return { error: `menu is not a list of up to ${MENU_MAX} menu entries` };
    if (typeof b.exiting === "boolean") this.noteExiting(app, b.exiting);
    if (Object.keys(b).every((k) => k === "exiting")) return { ok: true };
    const actions = Array.isArray(b.actions) ? b.actions.map(readAction).filter((a) => !!a && sameOrigin(a.url, origin)).slice(0, MAX_ACTIONS) : void 0;
    this.change(app, (s) => {
      noteOrigin(s, origin);
      if (typeof b.title === "string") noteTitle(s, b.title);
      if (b.count !== void 0) {
        s.page = whole(b.count);
        s.services = {};
      }
      if (b.pending !== void 0) s.pending = whole(b.pending);
      if (actions) s.actions = actions;
      if (typeof b.status === "string") {
        const status = trayStatusText(b.status);
        if (status) s.status = status;
        else delete s.status;
      }
      if (isMenu(b.menu)) {
        if (b.menu.length) s.menu = [...b.menu];
        else delete s.menu;
      }
    });
    return { ok: true };
  }
  /**
   * GET /tray/<app>/events: the page's stream, open while its window is. Its end clears "Hide this icon until next
   * close"; a stream that starts while the app has exited ends the exit (the app was opened again: a window of it, the pin
   * or the Start menu). The page's origin is kept, to find the app's windows by it when it exits.
   */
  connect(app, req, res, headers) {
    res.writeHead(200, {
      ...headers,
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      Connection: "keep-alive"
    });
    res.write(": open\n\n");
    let set = this.streams.get(app);
    if (!set) {
      set = /* @__PURE__ */ new Set();
      this.streams.set(app, set);
    }
    set.add(res);
    const seen = pageOrigin(req.headers.origin);
    if (!this.appState(app).linked) {
      this.change(app, (s) => {
        s.linked = true;
      });
      this.o.log.info(`${app}: a page of it opened its event stream for the first time; its menu offers Exit from now on`);
    }
    if (seen && !(this.state[app]?.origins ?? []).includes(seen)) this.change(app, (s) => {
      noteOrigin(s, seen);
    });
    this.unexit(app, "a window opened");
    if (set.size === 1) this.tellWindows(app, true);
    const ping = setInterval(() => {
      res.write(": ping\n\n");
    }, PING_MS);
    let closed = false;
    const done = () => {
      if (closed) return;
      closed = true;
      clearInterval(ping);
      const s = this.streams.get(app);
      s?.delete(res);
      if (s && s.size === 0) {
        this.streams.delete(app);
        if (this.hidden.delete(app)) this.render(app);
        this.noteExiting(app, false);
        this.tellWindows(app, false);
      }
    };
    req.on("close", done);
    res.on("close", done);
  }
  /** Whether a page of the app has its stream open. */
  open(app) {
    return (this.streams.get(app)?.size ?? 0) > 0;
  }
  /** A click on the icon (`open`) or on a menu entry. */
  async click(app, id) {
    const conf = this.enabled(app) ? this.setting.apps[app] : void 0;
    if (!conf) return;
    if (this.exited(app)) return;
    if (id === EXIT_ID || id === "quit") {
      this.exitApp(app, "its tray menu");
      return;
    }
    if (id.startsWith("svc:")) {
      await this.serviceClick(app, id.slice("svc:".length));
      return;
    }
    if (id === UPDATE_ID) {
      if (this.update?.state === "ready") this.o.restart?.();
      return;
    }
    if (id === "open" || id === "pending") {
      await this.launch(app, conf);
      return;
    }
    if (id === "pause") {
      this.change(app, (s) => {
        s.paused = !s.paused;
      });
      this.o.log.info(`${app}: timed jobs ${this.paused(app) ? "paused" : "running again"}`);
      return;
    }
    if (id === "hide") {
      this.hidden.add(app);
      this.render(app);
      return;
    }
    if (id === "autostart") {
      if (!this.appState(app).menu?.includes("autostart")) return;
      try {
        const on = !this.autostartIsOn();
        await this.startup().set(on);
        this.o.log.info(`start with Windows ${on ? "on" : "off"} (the service's start at sign-in)`);
      } catch (err) {
        this.o.log.error("could not change Start with Windows", err);
      }
      this.renderAll();
      return;
    }
    if (id.startsWith("action:")) {
      const action = this.appState(app).actions.find((a) => a.id === id.slice("action:".length));
      if (!action) return;
      if (this.open(app)) {
        this.send(app, { id: action.id, url: action.url });
        await this.launch(app, conf);
      } else {
        await this.launch(app, conf, [`--app-launch-url-for-shortcuts-menu-item=${action.url}`]);
      }
    }
  }
  /** What `tray status` and the cases read. */
  status() {
    const apps = {};
    for (const app of Object.keys(this.setting.apps)) {
      const s = this.appState(app);
      apps[app] = { count: trayCount(s), pending: whole(s.pending), paused: s.paused, exited: s.exited, linked: s.linked === true, hidden: this.hidden.has(app), open: this.open(app) };
    }
    return { on: this.setting.on, drawing: this.up, apps };
  }
  /** The view of an app's icon as it is now (undefined when the tray has none for it: not named, or the app has exited). */
  view(app) {
    const conf = this.enabled(app) ? this.setting.apps[app] : void 0;
    if (!conf || this.exited(app)) return void 0;
    const s = this.appState(app);
    const entries = {};
    const statuses = [];
    for (const [service, b] of [...this.svc.get(app) ?? []].sort(([a], [z]) => a < z ? -1 : a > z ? 1 : 0)) {
      if (b.entries.length) entries[service] = b.entries;
      if (b.status) statuses.push(b.status);
    }
    const v = trayView(app, conf, s, this.hidden.has(app), entries, statuses.join("; ") || void 0, s.menu?.includes("autostart") ? this.autostartIsOn() : false, this.update);
    const stamp = iconStamp(conf.icon);
    return stamp ? { ...v, stamp } : v;
  }
  async stop() {
    this.stopped = true;
    for (const app of [...this.closing.keys()]) this.stopClosing(app);
    for (const app of [...this.streams.keys()]) this.closeStreams(app);
    const child = this.child;
    this.endHost();
    if (child) {
      await new Promise((resolve) => {
        const t = setTimeout(() => {
          try {
            child.kill();
          } catch {
          }
          resolve();
        }, 3e3);
        child.onExit(() => {
          clearTimeout(t);
          resolve();
        });
      });
    }
  }
  // ---- inside ----
  shouldRun() {
    if (this.stopped || !this.setting.on || Object.keys(this.setting.apps).length === 0) return false;
    if (this.platform !== "win32") {
      if (!this.warnedPlatform) this.o.log.info(`the tray draws on Windows only; none on ${this.platform}`);
      this.warnedPlatform = true;
      return false;
    }
    return true;
  }
  /** A click on a service's entry (`<service>:<entry id>`); ignored while the app has exited (it has no icon then). */
  async serviceClick(app, rest) {
    if (this.exited(app)) return;
    const i = rest.indexOf(":");
    const service = rest.slice(0, i);
    const entry = rest.slice(i + 1);
    const b = i > 0 ? this.svc.get(app)?.get(service) : void 0;
    if (!b?.click || !b.entries.some((e) => "id" in e && e.id === entry)) return;
    this.clicking++;
    try {
      await b.click(entry);
    } catch (err) {
      this.o.log.error(`${service}: the tray entry ${entry} failed`, err);
    } finally {
      this.clicking--;
    }
  }
  /**
   * Exit (DK.TRAY.EXIT): the state is kept, the icon is removed, every open page gets an `exit` event (and, for a page
   * built before it, the old `action` event with the id `quit`) and may close its window (a fast path: Chrome refuses it
   * for a window that has moved), the host stops the app's services and timed jobs, and the tray host closes what is left
   * of the app's windows (the way that works). The pages' streams are not ended: a page
   * that reconnects would look like the app opening again.
   */
  exitApp(app, by) {
    if (!this.enabled(app) || this.appState(app).exited) return;
    if (!this.appState(app).linked) {
      this.o.log.warn(`${app}: not exited (${by}): no page of it has ever opened its event stream, so no window of it could bring it back`);
      return;
    }
    this.hidden.delete(app);
    this.saving.delete(app);
    this.exitedAt.set(app, Date.now());
    this.change(app, (s) => {
      s.exited = true;
    });
    this.o.log.info(`${app}: exited by ${by}; no icon, no timed jobs or services until a window of it opens`);
    this.sendEvent(app, "exit", { app });
    this.sendEvent(app, "action", { id: "quit" });
    this.o.onExitChange?.(app, true);
    this.scheduleClose(app, 1);
  }
  /**
   * An exited app runs again: its icon, jobs and services come back as at a normal start. A window of it opening does it
   * (its stream connecting), and so does `tray unexit` (the control route) for an app that cannot or will not open one.
   * Returns whether the app had exited.
   */
  unexit(app, why = "tray unexit") {
    if (!this.appState(app).exited) return false;
    this.stopClosing(app);
    this.forgetExitWait(app);
    this.change(app, (s) => {
      s.exited = false;
    });
    this.o.log.info(`${app}: running again (${why})`);
    this.o.onExitChange?.(app, false);
    return true;
  }
  /** The host's pass `pass` over the app's windows, after the pages had time to close their own (`after` ms when the caller says). */
  scheduleClose(app, pass, after) {
    this.stopClosing(app);
    const ms = after ?? (pass === 1 ? this.o.closeDelayMs ?? CLOSE_DELAY_MS : this.o.closeRetryMs ?? CLOSE_RETRY_MS);
    const timer = setTimeout(() => {
      this.closePass(app, pass);
    }, ms);
    timer.unref();
    this.closing.set(app, timer);
  }
  stopClosing(app) {
    const t = this.closing.get(app);
    if (t) clearTimeout(t);
    this.closing.delete(app);
    this.holdingPass.delete(app);
  }
  /**
   * DK.TRAY.EXIT.BT-SHEET-ON-EXIT: a page's note (`exiting` in its report, POST /tray/<app>) that it is saving before its
   * window closes (true) or is done (false). Only an app that has exited is held: a note at any other time is not heard.
   * While a page is saving no close pass goes to the host (the window is not closed under the save): the pass that was due
   * waits, at most exitWaitMs after the Exit's click, and follows exitDoneMs after the page says it is done. A page that
   * sends no note keeps the timing as it was. One page's "done" ends the wait for all of the app's pages (the report has
   * no page id), and so does the last stream of the app ending.
   */
  noteExiting(app, exiting) {
    if (!this.exited(app)) return;
    if (exiting) {
      this.saving.add(app);
      return;
    }
    if (!this.saving.delete(app)) return;
    this.o.log.info(`${app}: its page is done saving; its windows are closed in a moment`);
    this.releaseHeldClose(app);
  }
  /** A close pass that was held for a page that is saving goes ahead exitDoneMs from now. */
  releaseHeldClose(app) {
    const pass = this.holdingPass.get(app);
    if (pass === void 0) return;
    this.scheduleClose(app, pass, this.o.exitDoneMs ?? EXIT_DONE_DELAY_MS);
  }
  /** How long a close pass of the app still waits for a page that is saving (ms); 0 for none, or once the longest wait is over. */
  exitWaitLeft(app) {
    if (!this.saving.has(app)) return 0;
    const left = (this.o.exitWaitMs ?? EXIT_WAIT_MS) - (Date.now() - (this.exitedAt.get(app) ?? 0));
    if (left > 0) return left;
    this.saving.delete(app);
    const total = this.o.exitWaitMs ?? EXIT_WAIT_MS;
    this.o.log.warn(`${app}: its page was still saving ${total % 1e3 === 0 ? `${total / 1e3} s` : `${total} ms`} after Exit; its windows are closed anyway`);
    return 0;
  }
  /** Ends everything the Exit's wait for a saving page kept (the app came back, or is no longer in the tray). */
  forgetExitWait(app) {
    this.saving.delete(app);
    this.exitedAt.delete(app);
    this.holdingPass.delete(app);
  }
  /**
   * Asks the tray host to close the app's windows through UI Automation (WindowPattern.Close on its own top-level Chrome
   * windows, found by the page origins the tray has seen or by the app's name; never a tabbed browser window). At least
   * two passes, as Chrome shows a window's page to UI Automation only after the first query; up to CLOSE_PASSES while a
   * page of the app still has its stream open. A window that stays open is a warning: the exit stands.
   */
  closePass(app, pass) {
    this.closing.delete(app);
    this.holdingPass.delete(app);
    if (this.stopped || !this.exited(app)) return;
    if (pass > CLOSE_PASSES) {
      if (this.open(app)) this.o.log.warn(`${app}: a window of it is still open after Exit; it stays exited (a window of it opening ends that)`);
      return;
    }
    const waitMs = this.exitWaitLeft(app);
    if (waitMs > 0) {
      this.o.log.info(`${app}: its page is saving before its window closes; the windows are closed when it is done, ${Math.ceil(waitMs / 1e3)} s at most`);
      this.scheduleClose(app, pass, waitMs);
      this.holdingPass.set(app, pass);
      return;
    }
    const conf = this.setting.apps[app];
    if (this.up && this.child && conf) {
      this.child.write(asciiJson({ close: { app, names: windowNames(trayName(app, conf), this.appState(app).titles), origins: this.appState(app).origins ?? [] } }));
    }
    const left = this.open(app);
    if (pass < 2 || left && pass < CLOSE_PASSES) this.scheduleClose(app, pass + 1);
    else if (left) this.scheduleClose(app, CLOSE_PASSES + 1);
  }
  tellWindows(app, open) {
    for (const [service, b] of this.svc.get(app) ?? []) {
      for (const cb of b.windows) {
        try {
          cb(open);
        } catch (err) {
          this.o.log.error(`${service}: its window handler failed`, err);
        }
      }
    }
  }
  appState(app) {
    return this.state[app] ??= emptyTrayState();
  }
  startup() {
    return this.autostart ??= this.o.autostart ?? hostAutostart(serviceBin());
  }
  /** Whether the service starts at sign-in now (the check mark of Start with Windows). */
  autostartIsOn() {
    try {
      return this.startup().get();
    } catch {
      return false;
    }
  }
  /** An `action` event to every open page of the app. */
  send(app, data) {
    this.sendEvent(app, "action", data);
  }
  /** A server-sent event to every open page of the app. */
  sendEvent(app, event, data) {
    const text2 = `event: ${event}
data: ${JSON.stringify(data)}

`;
    for (const res of this.streams.get(app) ?? []) {
      try {
        res.write(text2);
      } catch {
      }
    }
  }
  change(app, fn) {
    const s = this.appState(app);
    const before = trayCount(s);
    fn(s);
    if (trayCount(s) > before) this.hidden.delete(app);
    this.save();
    this.render(app);
  }
  save() {
    try {
      import_node_fs9.default.mkdirSync(this.o.home, { recursive: true });
      writeFileAtomicSync(import_node_path9.default.join(this.o.home, TRAY_STATE_FILE), `${JSON.stringify({ apps: this.state }, null, 2)}
`);
    } catch (err) {
      this.o.log.error("could not keep the tray counts", err);
    }
  }
  render(app) {
    if (!this.up || !this.child) return;
    const v = this.view(app);
    if (!v) {
      if (this.exited(app) && this.sent.delete(app)) this.child.write(asciiJson({ remove: app }));
      return;
    }
    const line = asciiJson({ set: v });
    if (this.sent.get(app) === line) return;
    this.sent.set(app, line);
    this.child.write(line);
  }
  renderAll() {
    for (const app of Object.keys(this.setting.apps)) this.render(app);
  }
  closeStreams(app) {
    for (const res of this.streams.get(app) ?? []) res.end();
    this.streams.delete(app);
  }
  startHost() {
    this.restartTimer = void 0;
    if (!this.shouldRun()) return;
    let child;
    try {
      child = (this.o.spawn ?? spawnTrayHost)();
    } catch (err) {
      this.o.log.error("could not start the tray host", err);
      this.gaveUp = true;
      return;
    }
    this.child = child;
    this.up = false;
    this.sent.clear();
    this.startedAt = Date.now();
    child.onLine((l) => {
      this.line(child, l);
    });
    child.onExit((code, detail) => {
      this.hostEnded(child, code, detail);
    });
  }
  line(child, l) {
    if (child !== this.child) return;
    if (l === "ready") {
      child.write(asciiJson({ pid: this.o.pid ?? process.pid }));
      return;
    }
    let m;
    try {
      m = JSON.parse(l);
    } catch {
      return;
    }
    if (typeof m !== "object" || m === null) return;
    if (m.up === true) {
      this.up = true;
      this.o.log.info("the tray is up");
      this.renderAll();
      this.watchIcons();
      return;
    }
    if (typeof m.click === "string" && typeof m.app === "string") {
      this.click(m.app, m.click).catch((err) => {
        this.o.log.error("a tray click failed", err);
      });
      return;
    }
    if (m.readded === true) {
      this.o.log.info("the taskbar started again: the tray icons were added again");
      return;
    }
    if (typeof m.closed === "string" && typeof m.n === "number") {
      if (m.n > 0) this.o.log.info(`${m.closed}: the tray host closed ${m.n} window${m.n === 1 ? "" : "s"} of it`);
      return;
    }
    if (typeof m.error === "string") this.o.log.warn(`the tray host failed: ${m.error}`);
  }
  hostEnded(child, code, detail) {
    if (child !== this.child) return;
    this.child = void 0;
    this.up = false;
    this.unwatchIcons();
    this.sent.clear();
    if (!this.shouldRun()) return;
    if (Date.now() - this.startedAt > TRAY_STABLE_MS) this.restarts = 0;
    if (this.restarts >= TRAY_RESTARTS) {
      this.gaveUp = true;
      this.o.log.error(`the tray host ended (${code ?? "no code"}${detail ? `: ${detail}` : ""}) ${TRAY_RESTARTS + 1} times; no tray until the service is reloaded`);
      return;
    }
    this.restarts++;
    this.o.log.warn(`the tray host ended (${code ?? "no code"}${detail ? `: ${detail}` : ""}); started again`);
    this.restartTimer = setTimeout(() => {
      this.startHost();
    }, this.o.restartDelayMs ?? TRAY_RESTART_DELAY_MS);
  }
  endHost() {
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = void 0;
    }
    const child = this.child;
    this.child = void 0;
    this.up = false;
    this.unwatchIcons();
    this.sent.clear();
    if (!child) return;
    try {
      child.write(asciiJson({ exit: true }));
      child.end();
    } catch {
    }
  }
  /**
   * DK.TRAY.ICON-FOLLOWS: while the host is up, each icon file is looked at again every ICON_CHECK_MS. A change (the stamp in
   * the view) sends the app's icon again, and the host draws it afresh; nothing is sent while nothing changed (render's line
   * is the same). The timer never keeps the service's process alive.
   */
  watchIcons() {
    this.unwatchIcons();
    this.iconTimer = setInterval(() => {
      if (this.up) this.renderAll();
    }, this.o.iconCheckMs ?? ICON_CHECK_MS);
    this.iconTimer.unref();
  }
  unwatchIcons() {
    if (this.iconTimer) {
      clearInterval(this.iconTimer);
      this.iconTimer = void 0;
    }
  }
  async launch(app, conf, extraArgs) {
    let open = this.o.openApp;
    if (!open) {
      this.launcher ??= loadOpenApp(this.setting.pwaKit, this.o.importModule ?? ((spec) => import(spec)));
      open = await this.launcher;
    }
    if (!open) {
      if (!this.warnedLauncher) {
        this.o.log.warn(`could not open ${app}: pwa-kit/browser does not load here (install pwa-kit next to desktop-kit, or name its folder with "tray pwa-kit <folder>"); the tray stays`);
      }
      this.warnedLauncher = true;
      return;
    }
    try {
      await open({ appId: conf.appId, ...extraArgs ? { extraArgs } : {} });
    } catch (err) {
      this.o.log.error(`could not open ${app}`, err);
    }
  }
};
function pageOrigin(value) {
  if (typeof value !== "string") return void 0;
  try {
    const u = new URL(value);
    if (u.protocol === "https:" || u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost")) return u.origin;
  } catch {
  }
  return void 0;
}
function noteOrigin(s, origin) {
  const o = pageOrigin(origin);
  if (!o) return;
  s.origins = [...(s.origins ?? []).filter((x) => x !== o), o].slice(-MAX_ORIGINS);
}
function windowTitle(value) {
  if (typeof value !== "string") return void 0;
  const t = value.replace(new RegExp("\\p{Cc}", "gu"), " ").replace(/\s+/g, " ").trim().slice(0, WINDOW_TITLE_MAX).trim();
  return t || void 0;
}
function noteTitle(s, title) {
  const x = windowTitle(title);
  if (!x) return;
  s.titles = [...(s.titles ?? []).filter((y) => y !== x), x].slice(-MAX_TITLES);
}
function windowNames(name, titles = []) {
  const names = [name, ...titles];
  return names.filter((x, i) => x && names.indexOf(x) === i);
}
function sameOrigin(url, origin) {
  try {
    const u = new URL(url);
    if (origin) return u.origin === origin;
    return u.protocol === "https:" || u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost");
  } catch {
    return false;
  }
}
async function readJsonBody(req, max = 16 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) throw Object.assign(new Error("The body is too large"), { status: 413 });
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "null");
  } catch {
    throw Object.assign(new Error("The body is not JSON"), { status: 400 });
  }
}

// src/service/update.ts
var import_node_crypto4 = require("crypto");
var import_node_fs10 = __toESM(require("fs"), 1);
var import_node_path10 = __toESM(require("path"), 1);
var BUILT = /\.(?:[cm]?js)$/;
var APP_CODE = /\.(?:[cm]?[jt]s)$/;
var NOT_CODE = /(?:\.test\.|\.spec\.|\.d\.[cm]?ts$)/;
var SKIP_FOLDERS = /* @__PURE__ */ new Set(["node_modules", ".git", "coverage"]);
var MAX_FILES = 600;
var MAX_UP = 12;
function walk(root, dir, depth, accept, out) {
  let entries;
  try {
    entries = import_node_fs10.default.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  for (const e of entries) {
    if (out.length >= MAX_FILES) return;
    const full = import_node_path10.default.join(dir, e.name);
    if (e.isDirectory()) {
      if (depth > 0 && !SKIP_FOLDERS.has(e.name)) walk(root, full, depth - 1, accept, out);
    } else if (e.isFile() && accept.test(e.name) && !NOT_CODE.test(e.name)) {
      try {
        const st = import_node_fs10.default.statSync(full);
        out.push({ rel: import_node_path10.default.relative(root, full).replace(/\\/g, "/"), size: st.size, mtimeMs: st.mtimeMs });
      } catch {
      }
    }
  }
}
function gitRootOf(from) {
  let dir = import_node_path10.default.resolve(from);
  for (let i = 0; i < MAX_UP; i++) {
    if (import_node_fs10.default.existsSync(import_node_path10.default.join(dir, ".git"))) return dir;
    const up = import_node_path10.default.dirname(dir);
    if (up === dir) return void 0;
    dir = up;
  }
  return void 0;
}
var SHA = /^[0-9a-f]{40}$/;
var readText = (file) => {
  try {
    return import_node_fs10.default.readFileSync(file, "utf8");
  } catch {
    return void 0;
  }
};
function commitOf(from) {
  const root = gitRootOf(from);
  if (!root) return void 0;
  let gitDir = import_node_path10.default.join(root, ".git");
  try {
    if (import_node_fs10.default.statSync(gitDir).isFile()) {
      const m = /^gitdir:\s*(.+?)\s*$/m.exec(readText(gitDir) ?? "");
      if (!m) return void 0;
      gitDir = import_node_path10.default.resolve(root, m[1]);
    }
  } catch {
    return void 0;
  }
  const head = (readText(import_node_path10.default.join(gitDir, "HEAD")) ?? "").trim();
  if (SHA.test(head)) return head;
  const ref = /^ref:\s*(\S+)$/.exec(head)?.[1];
  if (!ref) return void 0;
  const common = (readText(import_node_path10.default.join(gitDir, "commondir")) ?? "").trim();
  const dirs = [gitDir, ...common ? [import_node_path10.default.resolve(gitDir, common)] : []];
  for (const d of dirs) {
    const v = (readText(import_node_path10.default.join(d, ref)) ?? "").trim();
    if (SHA.test(v)) return v;
  }
  for (const d of dirs) {
    for (const line of (readText(import_node_path10.default.join(d, "packed-refs")) ?? "").split(/\r?\n/)) {
      const m = /^([0-9a-f]{40}) (\S+)$/.exec(line);
      if (m && m[2] === ref) return m[1];
    }
  }
  return void 0;
}
function versionOf(from) {
  const stop = gitRootOf(from);
  let dir = import_node_path10.default.resolve(from);
  for (let i = 0; i < MAX_UP; i++) {
    const text2 = readText(import_node_path10.default.join(dir, "package.json"));
    if (text2 !== void 0) {
      try {
        const v = JSON.parse(text2).version;
        if (typeof v === "string" && v) return v;
      } catch {
      }
    }
    const up = import_node_path10.default.dirname(dir);
    if (up === dir || dir === stop) return void 0;
    dir = up;
  }
  return void 0;
}
function stampOf(files, version, commit) {
  const h = (0, import_node_crypto4.createHash)("sha1");
  for (const f of files) h.update(`${f.rel}\0${f.size}\0${Math.round(f.mtimeMs)}
`);
  h.update(`v=${version ?? ""}
c=${commit ?? ""}`);
  const newest = files.reduce((n, f) => Math.max(n, f.mtimeMs), 0);
  return { key: h.digest("hex"), ...version ? { version } : {}, ...commit ? { commit } : {}, fileTime: new Date(newest).toISOString() };
}
function stampKit(root) {
  if (!import_node_fs10.default.existsSync(import_node_path10.default.join(root, "dist", "service", "cli.js"))) throw new Error("the kit is not built");
  const files = [];
  walk(root, import_node_path10.default.join(root, "dist"), 4, BUILT, files);
  walk(root, import_node_path10.default.join(root, "bin"), 0, /^desktop-kit-service\.mjs$/, files);
  let version;
  try {
    version = JSON.parse(import_node_fs10.default.readFileSync(import_node_path10.default.join(root, "package.json"), "utf8")).version;
  } catch {
  }
  return stampOf(files, version, commitOf(root));
}
function stampModule(file) {
  const abs = import_node_path10.default.resolve(file);
  import_node_fs10.default.statSync(abs);
  const dir = import_node_path10.default.dirname(abs);
  const files = [];
  walk(dir, dir, 3, APP_CODE, files);
  if (!files.some((f) => f.rel === import_node_path10.default.basename(abs))) {
    const st = import_node_fs10.default.statSync(abs);
    files.push({ rel: import_node_path10.default.basename(abs), size: st.size, mtimeMs: st.mtimeMs });
  }
  return stampOf(files, versionOf(dir), commitOf(dir));
}
var codeInfo = (s) => ({
  ...s.version ? { version: s.version } : {},
  ...s.commit ? { commit: s.commit.slice(0, 7) } : {},
  fileTime: s.fileTime
});
function describeCode(c) {
  const parts = [];
  if (c.version) parts.push(c.version);
  if (c.commit) parts.push(`(${c.commit.slice(0, 7)})`);
  const head = parts.join(" ");
  const time2 = c.fileTime ? `files of ${c.fileTime.replace(/\.\d+Z$/, "Z")}` : "";
  return [head, time2].filter(Boolean).join(", ") || "unknown";
}

// src/service/host.ts
var CONTROL_HEADER = "x-desktop-kit-control";
var active = (s) => s.state === "starting" || s.state === "running";
function sendJson(res, status, body, extra = {}, head = false) {
  const text2 = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extra,
    "Content-Length": String(Buffer.byteLength(text2))
  });
  res.end(head ? void 0 : text2);
}
var sameToken = (given, token) => {
  if (typeof given !== "string") return false;
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && (0, import_node_crypto5.timingSafeEqual)(a, b);
};
async function withTimeout(p, ms) {
  let t;
  try {
    await Promise.race([Promise.resolve(p), new Promise((_, reject) => {
      t = setTimeout(() => reject(new Error(`did not stop within ${ms} ms`)), ms);
    })]);
  } finally {
    clearTimeout(t);
  }
}
async function importFile(file) {
  const { mtimeMs } = import_node_fs11.default.statSync(file);
  return import(`${(0, import_node_url4.pathToFileURL)(file).href}?v=${Math.round(mtimeMs)}`);
}
async function startServiceHost(o = {}) {
  assertNoInspector(o.execArgv, o.nodeOptions);
  const bindHost = o.host ?? LOOPBACK;
  assertLoopbackHost(bindHost);
  const home = import_node_path11.default.resolve(o.home ?? serviceHome());
  const log = o.log ?? fileLogger(import_node_path11.default.join(home, "logs", "service.log"));
  const now = o.now ?? (() => /* @__PURE__ */ new Date());
  const version = o.version ?? "0.0.0";
  const stopTimeoutMs = o.stopTimeoutMs ?? 1e4;
  const dailyCheckMs = o.dailyCheckMs ?? 3e4;
  const leasedEveryMinMs = o.leasedEveryMinMs ?? 6e4;
  const importModule = o.importModule ?? importFile;
  const updateCheckMs = o.updateCheckMs ?? 6e4;
  const updateSettleMs = o.updateSettleMs ?? 3e4;
  const updateDrainMs = o.updateDrainMs ?? 10 * 6e4;
  const autoRestart = o.autoRestart ?? true;
  const stampOfModule = o.stampModule ?? stampModule;
  let loadedKit = o.loadedKit;
  if (!loadedKit && o.kitRoot) {
    try {
      loadedKit = stampKit(o.kitRoot);
    } catch {
    }
  }
  let settings = loadSettings(home, (m) => log.warn(m));
  const machine = settings.machine;
  const inline = /* @__PURE__ */ new Map();
  for (const d of o.definitions ?? []) {
    assertDefinition(d);
    if (inline.has(d.name)) throw new Error(`desktop-kit/service: two definitions are named ${d.name}`);
    inline.set(d.name, d);
  }
  const leaseContext = { machine, log: log.child("lease"), dataDir: import_node_path11.default.join(home, "lease") };
  let leaseSetting = JSON.stringify(settings.lease);
  let lease = failClosed(o.lease ?? await leaseFromSetting(settings.lease, leaseContext), log);
  let unsubscribe = () => {
  };
  let leasedApps = /* @__PURE__ */ new Set();
  const slots = /* @__PURE__ */ new Map();
  const startedAt = now();
  const token = (0, import_node_crypto5.randomBytes)(32).toString("base64url");
  let port = 0;
  let stopping = false;
  const autostart = o.autostart ?? {
    get: () => false,
    set: () => {
      throw new Error("this host has no autostart");
    }
  };
  const tray = new Tray({
    autostart,
    ...o.tray || {},
    home,
    log: log.child("tray"),
    // an app exiting stops its services, a window of it opening starts them again (DK.TRAY.EXIT)
    onExitChange: (app, exited) => {
      if (o.tray) o.tray.onExitChange?.(app, exited);
      if (!stopping) enqueue(reconcile).catch((err) => log.error("could not follow the app exiting or opening", err));
    },
    // "Restart to update" is offered only by a host that can start its own successor
    ...o.onRestart ? { restart: () => {
      requestRestart("tray");
    } } : {}
  });
  const trayOn = o.tray !== false;
  let running = 0;
  let restarting = false;
  let restartAsked;
  let update;
  let candidate;
  let updateTimer;
  const autoOn = () => autoRestart && o.onRestart !== void 0 && now().getTime() >= (o.holdUpdatesUntil ?? 0);
  const holdingJobs = () => restarting || restartAsked !== void 0 || update !== void 0 && autoOn() && now().getTime() - update.since >= updateDrainMs;
  const begin = () => {
    if (holdingJobs()) return false;
    running++;
    return true;
  };
  const end = () => {
    running--;
    setImmediate(() => maybeRestart());
  };
  const trayUpdate = () => {
    if (!o.onRestart) return void 0;
    if (restarting) return { state: "restarting" };
    if (restartAsked !== void 0) return { state: "waiting" };
    return update ? { state: "ready" } : void 0;
  };
  const showUpdate = () => {
    tray.setUpdate(trayUpdate());
  };
  const maybeRestart = () => {
    if (restarting || stopping || !o.onRestart) return;
    if (restartAsked === void 0 && !(update !== void 0 && autoOn())) return;
    showUpdate();
    if (running > 0 || tray.busy() > 0) return;
    restarting = true;
    showUpdate();
    log.info(`restarting to load ${update ? update.what.join(", ") : "the code on disk"}`);
    stop().then(() => o.onRestart?.(), (err) => log.error("could not stop for the restart", err));
  };
  const requestRestart = (by) => {
    if (!o.onRestart || stopping) return void 0;
    if (restartAsked === void 0) {
      restartAsked = by;
      log.info(`a restart was asked from the ${by === "tray" ? "tray" : "command line"}${running ? `; ${running} running, it follows the last one` : ""}`);
    }
    showUpdate();
    setImmediate(() => maybeRestart());
    return restarting || running === 0 && tray.busy() === 0 ? "restarting" : "waiting";
  };
  const stampQuietly = (file) => {
    try {
      return stampOfModule(file);
    } catch {
      return void 0;
    }
  };
  const checkUpdate = () => {
    if (stopping || restarting) return;
    const at = now().getTime();
    const found = [];
    if (o.kitRoot && loadedKit) {
      try {
        const k = stampKit(o.kitRoot);
        if (k.key !== loadedKit.key) found.push({ name: "desktop-kit", key: k.key });
      } catch {
        return;
      }
    }
    for (const slot of slots.values()) {
      if (!slot.loaded || !slot.module) continue;
      const m = stampQuietly(slot.module);
      if (m && m.key !== slot.loaded.key) found.push({ name: slot.name, key: m.key });
    }
    if (!found.length) {
      if (candidate || update) {
        candidate = void 0;
        update = void 0;
        log.info("the code on disk is the code loaded again");
        showUpdate();
      }
      return;
    }
    const signature = found.map((f) => `${f.name}:${f.key}`).join(",");
    let cand = candidate;
    if (cand?.signature !== signature) {
      cand = { signature, at };
      candidate = cand;
      if (update) {
        update = void 0;
        showUpdate();
      }
    }
    if (!update && at - cand.at >= updateSettleMs) {
      update = { since: at, what: found.map((f) => f.name) };
      log.info(`the code on disk is newer than the code loaded (${update.what.join(", ")})${o.onRestart ? "" : "; restart the service to load it"}`);
      showUpdate();
    }
    maybeRestart();
  };
  let queue = Promise.resolve();
  const enqueue = (fn) => {
    const p = queue.then(fn);
    queue = p.then(() => void 0, () => void 0);
    return p;
  };
  const syncOptions = o.manifestSync === false ? void 0 : o.manifestSync ?? {};
  const kitFolder = syncOptions?.kitFolder ?? o.kitRoot;
  const manifestSync = syncOptions ? createManifestSync({
    home,
    importModule,
    log: log.child("manifest"),
    ...kitFolder ? { kitFolder } : {},
    ...syncOptions.role ? { role: syncOptions.role } : {}
  }) : void 0;
  const watchers = /* @__PURE__ */ new Map();
  let syncDebounce;
  let syncPoll;
  const runManifestSync = async () => {
    if (!manifestSync || stopping) return false;
    try {
      const r = await manifestSync.run();
      if (r.changed) settings = loadSettings(home, (m) => log.warn(m));
      watchManifests(r.watch);
      return r.changed;
    } catch (err) {
      log.error("the manifest sync failed", err);
      return false;
    }
  };
  const watchManifests = (folders) => {
    if (syncOptions?.watch === false || stopping) return;
    const wanted = new Set(folders.map((f) => import_node_path11.default.resolve(f)));
    for (const [folder, w] of watchers) {
      if (wanted.has(folder)) continue;
      w.close();
      watchers.delete(folder);
    }
    for (const folder of wanted) {
      if (watchers.has(folder)) continue;
      try {
        const w = import_node_fs11.default.watch(folder, { persistent: false }, (_event, file) => {
          if (file === null || file === void 0 || String(file) === MANIFEST_FILE) scheduleManifestSync(syncOptions?.debounceMs ?? 500);
        });
        w.on("error", () => {
          w.close();
          watchers.delete(folder);
        });
        watchers.set(folder, w);
      } catch {
      }
    }
  };
  const followManifests = () => enqueue(async () => {
    if (await runManifestSync()) await reconcile();
  }).catch((err) => log.error("could not follow the manifests", err));
  const scheduleManifestSync = (delay) => {
    if (stopping) return;
    clearTimeout(syncDebounce);
    syncDebounce = setTimeout(() => {
      void followManifests();
    }, delay);
    syncDebounce.unref();
  };
  const setState = (slot, state, error) => {
    if (slot.state !== state) slot.since = now().getTime();
    slot.state = state;
    slot.error = error;
    if (state !== "starting" && state !== "running") slot.note = void 0;
  };
  const loadDefinition = async (name) => {
    const own = inline.get(name);
    if (own) return own;
    const file = settings.services[name]?.module;
    if (!file) throw new Error(`the service ${name} has no module registered on this machine`);
    const def = definitionOf(await importModule(file));
    if (def.name !== name) throw new Error(`the module registered as ${name} defines the service ${def.name}`);
    return def;
  };
  const context = (slot, def, signal) => {
    const slog = log.child(def.name);
    const dataDir = import_node_path11.default.join(home, "data", def.name);
    import_node_fs11.default.mkdirSync(dataDir, { recursive: true });
    const appDataDir = import_node_path11.default.join(home, "apps", def.app);
    import_node_fs11.default.mkdirSync(appDataDir, { recursive: true });
    const dailyFile = import_node_path11.default.join(dataDir, ".daily.json");
    const retryFile = import_node_path11.default.join(dataDir, ".daily-retry.json");
    const track = (t) => {
      slot.timers.add(t);
      return t;
    };
    const leased = def.kind === "leased";
    const jobNames = /* @__PURE__ */ new Set();
    const nameJob = (given, fallback) => {
      let jobName = given ?? fallback;
      if (!NAME.test(jobName)) throw new Error(`desktop-kit/service: the job name ${JSON.stringify(jobName)} is not lower case letters, digits and hyphens`);
      if (jobNames.has(jobName)) {
        if (given !== void 0) throw new Error(`desktop-kit/service: ${def.name} has two jobs named ${jobName}`);
        let i = 2;
        while (jobNames.has(`${fallback}-${i}`)) i++;
        jobName = `${fallback}-${i}`;
      }
      jobNames.add(jobName);
      return jobName;
    };
    const claim = async (runJob, runSlot, warned, options) => {
      try {
        const mine = await lease.claimRun(def.app, runJob, runSlot, options);
        warned.on = false;
        return mine;
      } catch (err) {
        if (!warned.on) slog.warn(`${runJob} ${runSlot} could not be claimed through the lease (${publicMessage(err)}); not run, tried again later`);
        warned.on = true;
        return void 0;
      }
    };
    const finish = async (runJob, runSlot, ok) => {
      try {
        await lease.finishRun?.(def.app, runJob, runSlot, ok);
      } catch (err) {
        slog.error(`the end of ${runJob} ${runSlot} could not be written`, err);
      }
    };
    return {
      name: def.name,
      app: def.app,
      kind: def.kind,
      machine: { ...machine },
      log: slog,
      signal,
      dataDir,
      status(note) {
        if (signal.aborted) return;
        slot.note = typeof note === "string" && note.trim() ? publicMessage(note) : void 0;
      },
      appDataDir,
      get hostUrl() {
        return `http://${LOOPBACK}:${port}`;
      },
      tray: tray.forService(def.app, def.name, autostart),
      setCount: (n) => {
        tray.setCount(def.app, def.name, n);
      },
      addCount: (n) => {
        tray.addCount(def.app, def.name, n);
      },
      async work(fn) {
        running++;
        try {
          return await fn();
        } finally {
          end();
        }
      },
      every(ms, job, options) {
        if (!Number.isFinite(ms) || ms < 1e3) throw new Error("desktop-kit/service: every() runs at most once a second");
        if (leased && ms < leasedEveryMinMs) {
          throw new Error(`desktop-kit/service: a leased service's every() runs at most once every ${leasedEveryMinMs / 1e3} s (each run is claimed through the lease)`);
        }
        const jobName = nameJob(options?.name, `every-${Math.round(ms)}`);
        let busy = false;
        if (!leased) {
          const run = async () => {
            if (busy || signal.aborted || tray.held(def.app)) return;
            if (!begin()) return;
            busy = true;
            try {
              await job(signal);
            } catch (err) {
              slog.error("a timed job failed", err);
            } finally {
              busy = false;
              end();
            }
          };
          track(setInterval(() => {
            void run();
          }, ms));
          return;
        }
        const runJob = `${def.name}.${jobName}`;
        const warned = { on: false };
        const offset = Math.min(1e3, Math.floor(ms / 20));
        const tick = async () => {
          if (signal.aborted) return;
          const t = now().getTime();
          later(Math.floor(t / ms) * ms + ms - t + offset);
          if (busy || !lease.state(def.app).holds || tray.held(def.app)) return;
          if (!begin()) return;
          busy = true;
          try {
            const runSlot = new Date(Math.floor(t / ms) * ms).toISOString().replace(/:/g, "");
            if (await claim(runJob, runSlot, warned) !== true) return;
            let ok = false;
            if (!signal.aborted) {
              try {
                await job(signal);
                ok = true;
              } catch (err) {
                slog.error(`${jobName} ${runSlot} failed`, err);
              }
            }
            await finish(runJob, runSlot, ok);
          } finally {
            busy = false;
            end();
          }
        };
        const later = (delay) => {
          const timer = setTimeout(() => {
            slot.timers.delete(timer);
            void tick();
          }, delay);
          track(timer);
        };
        const t0 = now().getTime();
        later(Math.floor(t0 / ms) * ms + ms - t0 + offset);
      },
      daily(at, job, options) {
        assertTimeOfDay(at);
        const jobName = nameJob(options?.name, `daily-${at.replace(":", "")}`);
        const runJob = `${def.name}.${jobName}`;
        const warned = { on: false };
        let busy = false;
        const readMap = (file) => {
          try {
            const v = JSON.parse(import_node_fs11.default.readFileSync(file, "utf8"));
            return typeof v === "object" && v !== null && !Array.isArray(v) ? v : {};
          } catch {
            return {};
          }
        };
        const changeMap = (file, change) => {
          const m = readMap(file);
          change(m);
          writeFileAtomicSync(file, JSON.stringify(m));
        };
        const markDone = (day) => {
          changeMap(dailyFile, (m) => {
            m[jobName] = day;
          });
          if (jobName in readMap(retryFile)) changeMap(retryFile, (m) => {
            delete m[jobName];
          });
        };
        const when = (ms) => new Date(ms).toISOString();
        const check = async () => {
          if (busy || signal.aborted) return;
          const last = readMap(dailyFile);
          const day = dueDay(now(), at, last[jobName]);
          if (!day || tray.held(def.app)) return;
          const entry = readMap(retryFile)[jobName];
          const failed = entry && entry.day === day && Number.isFinite(entry.failures) && Number.isFinite(entry.retryAt) ? entry : void 0;
          if (failed && now().getTime() < failed.retryAt) return;
          if (!begin()) return;
          busy = true;
          try {
            if (leased) {
              if (!lease.state(def.app).holds) return;
              const mine = await claim(runJob, day, warned, { maxAttempts: DAILY_MAX_ATTEMPTS, ...failed ? { again: true } : {} });
              if (mine === void 0) return;
              if (!mine) {
                slog.info(failed ? `${jobName} for ${day} is not tried again: another machine has run it, or its attempts are used up` : `${jobName} for ${day} is run by another machine`);
                markDone(day);
                return;
              }
            }
            slog.info(`${jobName} for ${day} ${failed ? `started again (${failed.failures} failure${failed.failures === 1 ? "" : "s"} so far today)` : "started"}`);
            let outcome;
            let threw = false;
            try {
              outcome = await job(signal);
            } catch (err) {
              threw = true;
              outcome = err;
              slog.error(`${jobName} failed`, err);
            }
            const named = retryAtOf(outcome);
            const ok = !threw && named === void 0;
            if (ok) {
              markDone(day);
              slog.info(`${jobName} for ${day} done`);
            } else {
              const t = now().getTime();
              const cut2 = signal.aborted;
              const failures = (failed?.failures ?? 0) + (cut2 ? 0 : 1);
              const given = named !== void 0 && Number.isFinite(named) ? Math.max(named, t + MIN_RETRY_MS) : void 0;
              if (named !== void 0 && given === void 0) slog.warn(`${jobName} named a retry time that could not be read; the backoff is used`);
              const retryAt = cut2 ? t : given ?? t + retryDelayMs(failures);
              changeMap(retryFile, (m) => {
                m[jobName] = { day, failures, retryAt };
              });
              if (!cut2) {
                slog.warn(retryAt >= endOfDay(new Date(t)) ? `${jobName} for ${day} did not succeed (failure ${failures}); the day ends before ${when(retryAt)}, so it is not tried again today` : `${jobName} for ${day} did not succeed (failure ${failures}); tried again from ${when(retryAt)}${given !== void 0 ? " (the time the job named)" : ""}`);
              }
            }
            if (leased) await finish(runJob, day, ok);
          } catch (err) {
            slog.error(`${jobName} failed`, err);
          } finally {
            busy = false;
            end();
          }
        };
        track(setTimeout(() => {
          void check();
        }, Math.min(1e3, dailyCheckMs)));
        track(setInterval(() => {
          void check();
        }, dailyCheckMs));
      }
    };
  };
  const startSlot = async (slot) => {
    const def = slot.def;
    setState(slot, "starting");
    const abort = new AbortController();
    slot.abort = abort;
    try {
      const running2 = await def.start(context(slot, def, abort.signal));
      slot.running = running2 ?? {};
      setState(slot, "running");
      log.info(`started ${def.name} (${def.kind}, ${def.app})`);
    } catch (err) {
      abort.abort();
      for (const t of slot.timers) clearInterval(t);
      slot.timers.clear();
      slot.running = void 0;
      tray.release(def.app, def.name);
      setState(slot, "failed", publicMessage(err));
      log.error(`${def.name} failed to start`, err);
    }
  };
  const stopSlot = async (slot, next) => {
    if (!active(slot)) {
      setState(slot, next);
      return;
    }
    setState(slot, "stopping");
    slot.abort?.abort();
    for (const t of slot.timers) clearInterval(t);
    slot.timers.clear();
    try {
      await withTimeout(slot.running?.stop?.(), stopTimeoutMs);
    } catch (err) {
      log.error(`${slot.name} did not stop cleanly`, err);
    }
    slot.running = void 0;
    if (slot.def) tray.release(slot.def.app, slot.name);
    setState(slot, next);
    log.info(`stopped ${slot.name}${next === "waiting" ? " (the lease is held elsewhere)" : next === "exited" ? " (its app exited)" : ""}`);
  };
  const reconcile = async () => {
    if (stopping) return;
    const names = /* @__PURE__ */ new Set([...Object.keys(settings.services), ...inline.keys()]);
    for (const [name, slot] of slots) {
      if (!names.has(name)) {
        await stopSlot(slot, "off");
        slots.delete(name);
      }
    }
    const wanted = /* @__PURE__ */ new Set();
    for (const name of [...names].sort()) {
      let slot = slots.get(name);
      if (!slot) {
        slot = { name, state: "off", since: now().getTime(), timers: /* @__PURE__ */ new Set() };
        slots.set(name, slot);
      }
      if (!isOn(settings, name)) {
        await stopSlot(slot, "off");
        continue;
      }
      if (slot.state === "failed") continue;
      if (slot.def && slot.module !== settings.services[name]?.module && !inline.has(name)) {
        await stopSlot(slot, "off");
        slot.def = void 0;
      }
      if (!slot.def) {
        try {
          const file = settings.services[name]?.module;
          slot.loaded = file && !inline.has(name) ? stampQuietly(file) : void 0;
          slot.def = await loadDefinition(name);
          slot.module = file;
          if (slot.loaded) log.info(`loaded ${name}: ${describeCode(codeInfo(slot.loaded))}`);
        } catch (err) {
          setState(slot, "failed", publicMessage(err));
          log.error(`${name} could not be loaded`, err);
          continue;
        }
      }
      const def = slot.def;
      if (tray.exited(def.app)) {
        if (def.kind === "leased") {
          wanted.add(def.app);
          lease.want(def.app);
        }
        await stopSlot(slot, "exited");
        continue;
      }
      if (def.kind === "local") {
        if (!active(slot)) await startSlot(slot);
        continue;
      }
      wanted.add(def.app);
      lease.want(def.app);
      if (lease.state(def.app).holds) {
        if (!active(slot)) await startSlot(slot);
      } else {
        await stopSlot(slot, "waiting");
      }
    }
    for (const app of leasedApps) if (!wanted.has(app)) await lease.release(app);
    leasedApps = wanted;
  };
  const subscribe = () => {
    unsubscribe = lease.onChange(() => stopping ? void 0 : enqueue(reconcile).catch((err) => log.error("could not follow the lease", err)));
  };
  const reload = () => enqueue(async () => {
    if (stopping) return;
    settings = loadSettings(home, (m) => log.warn(m));
    for (const slot of slots.values()) {
      if (slot.state === "failed") {
        setState(slot, "off");
        slot.def = void 0;
      }
    }
    const next = JSON.stringify(settings.lease);
    if (!o.lease && next !== leaseSetting) {
      for (const slot of slots.values()) if (slot.def?.kind === "leased") await stopSlot(slot, "waiting");
      for (const app of leasedApps) await lease.release(app);
      leasedApps = /* @__PURE__ */ new Set();
      unsubscribe();
      await lease.close();
      lease = failClosed(await leaseFromSetting(settings.lease, leaseContext), log);
      leaseSetting = next;
      subscribe();
      log.info(`the lease is now ${lease.mode}`);
    }
    if (settings.port !== port && o.port === void 0) log.warn(`the port changed to ${settings.port}: it takes effect when the service restarts`);
    tray.configure(trayOn ? settings.tray : void 0);
    await runManifestSync();
    await reconcile();
    log.info("settings reloaded");
  });
  const viewLease = (s) => ({
    holds: s.holds,
    ...s.holder ? { holder: { id: s.holder.id, name: s.holder.name } } : {},
    ...s.expiresAt !== void 0 ? { expiresAt: new Date(s.expiresAt).toISOString() } : {},
    ...s.role ? { role: s.role } : {}
  });
  const hostCode = loadedKit ? codeInfo(loadedKit) : { version };
  const health = (app) => {
    const apps = {};
    for (const a of [...leasedApps].sort()) apps[a] = viewLease(lease.state(a));
    const services = [...slots.values()].sort((a, b) => a.name.localeCompare(b.name)).map((s) => {
      const entry = settings.services[s.name];
      const out = { name: s.name, state: s.state, since: new Date(s.since).toISOString() };
      const appName = s.def?.app ?? entry?.app;
      const kind = s.def?.kind ?? entry?.kind;
      if (appName) out.app = appName;
      if (kind) out.kind = kind;
      if (s.error) out.error = s.error;
      if (s.note) out.note = s.note;
      if (s.loaded) out.loaded = codeInfo(s.loaded);
      return out;
    });
    const restart = !o.onRestart ? "manual" : restarting ? "restarting" : restartAsked ? "waiting" : "ready";
    const h = {
      ok: true,
      service: "desktop-kit-service",
      version,
      machine: { id: machine.id, name: machine.name },
      startedAt: startedAt.toISOString(),
      code: {
        host: hostCode,
        ...update ? { update: { since: new Date(update.since).toISOString(), what: update.what, restart, jobs: running } } : {}
      },
      lease: { mode: lease.mode, ...lease.preferred ? { preferred: true } : {}, apps },
      services
    };
    if (app) {
      const s = viewLease(lease.state(app));
      apps[app] = s;
      h.app = {
        name: app,
        holdsLease: s.holds,
        ...s.holder ? { holder: s.holder } : {},
        ...s.expiresAt ? { expiresAt: s.expiresAt } : {},
        ...s.role ? { role: s.role } : {}
      };
    }
    return h;
  };
  const controlFile = import_node_path11.default.join(home, CONTROL_FILE);
  let stoppedResolve;
  const stopped = new Promise((r) => {
    stoppedResolve = r;
  });
  let stopPromise;
  const stop = () => {
    stopPromise ??= (async () => {
      clearInterval(updateTimer);
      clearInterval(syncPoll);
      clearTimeout(syncDebounce);
      for (const w of watchers.values()) w.close();
      watchers.clear();
      await enqueue(async () => {
        stopping = true;
        unsubscribe();
        for (const slot of slots.values()) await stopSlot(slot, "off");
        for (const app of leasedApps) await lease.release(app);
        leasedApps = /* @__PURE__ */ new Set();
      });
      await lease.close();
      await tray.stop();
      try {
        const c = JSON.parse(import_node_fs11.default.readFileSync(controlFile, "utf8"));
        if (c.token === token) import_node_fs11.default.rmSync(controlFile, { force: true });
      } catch {
      }
      await new Promise((r) => {
        server.close(() => r());
        server.closeAllConnections();
      });
      log.info("stopped");
      stoppedResolve();
    })();
    return stopPromise;
  };
  const control = async (req, res, url) => {
    if (req.headers.origin !== void 0 || req.headers["sec-fetch-site"] !== void 0 || !sameToken(req.headers[CONTROL_HEADER], token)) {
      sendJson(res, 403, { error: "Not allowed" });
      return;
    }
    if (req.method !== "POST") {
      sendJson(res, 405, { error: "Method not allowed" }, { Allow: "POST" });
      return;
    }
    if (url.pathname === "/control/stop") {
      sendJson(res, 200, { ok: true, stopping: true });
      setImmediate(() => {
        stop().then(() => o.onStopped?.(), (err) => log.error("could not stop", err));
      });
      return;
    }
    if (url.pathname === "/control/reload") {
      await reload();
      sendJson(res, 200, { ok: true, services: health().services });
      return;
    }
    if (url.pathname === "/control/tray-unexit") {
      const app = url.searchParams.get("app") ?? "";
      if (!NAME.test(app) || !tray.enabled(app)) {
        sendJson(res, 404, { error: "No tray for this app" });
        return;
      }
      sendJson(res, 200, { ok: true, unexited: tray.unexit(app, "tray unexit") });
      return;
    }
    if (url.pathname === "/control/restart") {
      const r = requestRestart("cli");
      if (!r) {
        sendJson(res, 409, { error: "This service cannot restart itself" });
        return;
      }
      sendJson(res, 200, { ok: true, restart: r, jobs: running });
      return;
    }
    sendJson(res, 404, { error: "Not found" });
  };
  const serviceRoute = (req, res, name, rest, url, cors) => {
    const slot = slots.get(name);
    if (!slot) {
      sendJson(res, 404, { error: "No such service" }, cors);
      return;
    }
    if (restarting) {
      sendJson(res, 503, { error: "Service restarting", state: "restarting" }, cors);
      return;
    }
    if (slot.state !== "running") {
      sendJson(res, 503, { error: "Service not running", state: slot.state }, cors);
      return;
    }
    const handler = slot.running?.http;
    if (!handler) {
      sendJson(res, 404, { error: "Not found" }, cors);
      return;
    }
    for (const [k, v] of Object.entries(cors)) res.setHeader(k, v);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    req.url = `${rest || "/"}${url.search}`;
    running++;
    res.once("close", end);
    let finished = false;
    const done = (err) => {
      if (finished) return;
      finished = true;
      if (res.headersSent) {
        if (err) log.error(`${name} failed a request`, err);
        res.end();
        return;
      }
      if (err) {
        log.error(`${name} failed a request`, err);
        sendJson(res, 500, { error: "Server error" });
      } else sendJson(res, 404, { error: "Not found" });
    };
    try {
      const out = handler(req, res, done);
      Promise.resolve(out).catch((err) => {
        done(err ?? new Error("failed"));
      });
    } catch (err) {
      done(err ?? new Error("failed"));
    }
  };
  const trayRoute = async (req, res, app, events, origin, cors) => {
    const key = NAME.test(app) ? tray.resolve(app) : void 0;
    if (key === void 0) {
      sendJson(res, 404, { error: "No tray for this app" }, cors);
      return;
    }
    if (events) {
      if (req.method !== "GET") {
        sendJson(res, 405, { error: "Method not allowed" }, { ...cors, Allow: "GET" });
        return;
      }
      tray.connect(key, req, res, cors);
      return;
    }
    if (req.method !== "POST") {
      sendJson(res, 405, { error: "Method not allowed" }, { ...cors, Allow: "POST" });
      return;
    }
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendJson(res, err.status ?? 400, { error: err.message }, cors);
      return;
    }
    const r = tray.report(key, body, origin);
    if ("error" in r) {
      sendJson(res, 400, r, cors);
      return;
    }
    sendJson(res, 200, r, cors);
  };
  const handle = async (req, res) => {
    const check = checkRequest(req, port, settings.origins);
    if (!check.ok) {
      sendJson(res, check.status, { error: check.reason });
      return;
    }
    const url = new URL(req.url ?? "/", `http://${LOOPBACK}`);
    const isControl = url.pathname.startsWith("/control/");
    if (req.method === "OPTIONS") {
      if (!check.origin) {
        res.writeHead(204, { Allow: "GET, HEAD, POST, OPTIONS", "Content-Length": "0" });
        res.end();
        return;
      }
      const headers = isControl ? null : preflightHeaders(req, check.origin);
      if (!headers) {
        sendJson(res, 403, { error: "Not allowed" });
        return;
      }
      res.writeHead(204, { ...headers, "Content-Length": "0" });
      res.end();
      return;
    }
    const cors = corsHeaders(check.origin);
    if (url.pathname === "/health") {
      if (req.method !== "GET" && req.method !== "HEAD") {
        sendJson(res, 405, { error: "Method not allowed" }, { ...cors, Allow: "GET, HEAD" });
        return;
      }
      const app = url.searchParams.get("app") ?? void 0;
      if (app !== void 0 && !NAME.test(app)) {
        sendJson(res, 400, { error: "Bad app name" }, cors);
        return;
      }
      sendJson(res, 200, health(app), cors, req.method === "HEAD");
      return;
    }
    if (isControl) {
      await control(req, res, url);
      return;
    }
    const t = /^\/tray\/([^/]+)(\/events)?$/.exec(url.pathname);
    if (t) {
      await trayRoute(req, res, t[1], !!t[2], check.origin, cors);
      return;
    }
    const m = /^\/services\/([^/]+)(\/.*)?$/.exec(url.pathname);
    if (m && NAME.test(m[1])) {
      serviceRoute(req, res, m[1], m[2] ?? "/", url, cors);
      return;
    }
    sendJson(res, 404, { error: "Not found" }, cors);
  };
  const server = import_node_http.default.createServer((req, res) => {
    handle(req, res).catch((err) => {
      log.error("a request failed", err);
      if (!res.headersSent) sendJson(res, 500, { error: "Server error" });
      else res.end();
    });
  });
  server.requestTimeout = 0;
  server.timeout = 0;
  try {
    port = (await listenLoopback(server, o.port ?? settings.port, bindHost)).port;
  } catch (err) {
    await lease.close();
    throw err;
  }
  if (o.control !== false) {
    const info = { pid: process.pid, port, token, startedAt: startedAt.toISOString(), version };
    writeFileAtomicSync(controlFile, `${JSON.stringify(info, null, 2)}
`);
  }
  tray.configure(trayOn ? settings.tray : void 0);
  subscribe();
  await enqueue(async () => {
    await runManifestSync();
    await reconcile();
  });
  log.info(`listening on http://${LOOPBACK}:${port} as ${machine.name}, lease ${lease.mode}`);
  log.info(`code: host ${describeCode(hostCode)}`);
  if (updateCheckMs > 0) {
    updateTimer = setInterval(checkUpdate, updateCheckMs);
    updateTimer.unref();
  }
  const manifestPollMs = syncOptions?.pollMs ?? 6e4;
  if (manifestSync && manifestPollMs > 0) {
    syncPoll = setInterval(() => {
      void followManifests();
    }, manifestPollMs);
    syncPoll.unref();
  }
  return {
    home,
    get port() {
      return port;
    },
    get url() {
      return `http://${LOOPBACK}:${port}`;
    },
    server,
    health,
    stateOf: (name) => slots.get(name)?.state,
    reload,
    stop,
    checkUpdate,
    stopped,
    tray
  };
}
function readControl(home) {
  try {
    const c = JSON.parse(import_node_fs11.default.readFileSync(import_node_path11.default.join(home, CONTROL_FILE), "utf8"));
    if (typeof c.port !== "number" || typeof c.token !== "string" || typeof c.pid !== "number") return null;
    return c;
  } catch {
    return null;
  }
}

// src/service/cli.ts
var USAGE = `desktop-kit-service <command>

  run                      the service in this window (Ctrl+C stops it)
  start                    the service in the background; waits until it answers
  stop                     stops the running service
  status                   which machine, the lease, and each service's state
  reload                   tells the running service to read its settings again
  restart                  restarts the running service (after the jobs that run) to load updated code

  services list
  services add <module> [--on]   registers an app's service (its module's absolute path); off unless --on
  services on <name>             switches it on on this machine
  services off <name>            switches it off on this machine
  services remove <name>

  origins list
  origins add <https://app.example>     an app's own site that may call the service
  origins remove <origin>

  lease                    shows the lease setting
  lease none | solo        none: no leased service runs here; solo: this machine always holds every lease
  lease firestore          the shared lease: one machine at a time (the mini PC and this PC)
  lease app add <app> [<key.json>] [--project <id>] [--database <id>]
                           an app's Firebase project and its service account key (copied into the profile)
  lease app remove <app>
  lease preferred on | off this machine is the preferred holder (the mini PC)
  lease module <file>      a lease module of your own

  tray [status]            the tray switch, its apps and their counts
  tray on | off            the tray on this machine (off on the mini PC)
  tray app <app> <chrome app id> [--name <name>] [--icon <file.ico|png>] [--color #rrggbb]
                           an icon for the app while the service runs; a click opens the installed app
  tray app-remove <app>
  tray unexit <app>        an exited app runs again (its icon, timed jobs and services), without opening a window of it
  tray pwa-kit <folder> | none   a built pwa-kit's folder, when desktop-kit cannot import pwa-kit

  autostart on | off | status   the Startup shortcut that runs "start" at sign-in (Windows)
  log [lines]              the end of the log file
  where                    the settings folder
`;
var kitRoot = () => import_node_path12.default.resolve(import_node_path12.default.dirname((0, import_node_url5.fileURLToPath)(importMetaUrl)), "..", "..");
var defaultBin = serviceBin;
function kitVersion(root) {
  try {
    return JSON.parse(import_node_fs12.default.readFileSync(import_node_path12.default.join(root, "package.json"), "utf8")).version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}
function call(port, method, route, token, timeoutMs = 5e3) {
  return new Promise((resolve) => {
    const req = import_node_http2.default.request({ host: LOOPBACK, port, method, path: route, headers: token ? { [CONTROL_HEADER]: token } : {}, timeout: timeoutMs }, (res) => {
      let text2 = "";
      res.setEncoding("utf8");
      res.on("data", (c) => {
        text2 += c;
      });
      res.on("end", () => {
        let body = text2;
        try {
          body = JSON.parse(text2);
        } catch {
        }
        resolve({ status: res.statusCode ?? 0, body });
      });
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(null));
    req.end();
  });
}
var sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function spawnService(bin, env, spawnIt) {
  const child = spawnIt(process.execPath, [bin, "run", "--quiet"], {
    cwd: import_node_path12.default.dirname(import_node_path12.default.dirname(bin)),
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env
  });
  let exitedEarly = null;
  child.once("exit", (code) => {
    exitedEarly = code ?? 1;
  });
  child.unref();
  return { exited: () => exitedEarly, kill: () => {
    try {
      child.kill();
    } catch {
    }
  } };
}
async function healthOf(home) {
  const control = readControl(home);
  let port = control?.port;
  if (port === void 0) {
    try {
      port = loadSettings(home).port;
    } catch {
      return null;
    }
  }
  const r = await call(port, "GET", "/health");
  if (!r || r.status !== 200 || r.body?.service !== "desktop-kit-service") return null;
  return { port, health: r.body };
}
function describeHealth(h, port) {
  const lines = [
    `desktop-kit service ${h.version} on ${h.machine.name} (machine ${h.machine.id}), since ${h.startedAt}`,
    `listening on http://${LOOPBACK}:${port}`,
    `lease: ${h.lease.mode}${h.lease.preferred ? " (this machine is the preferred holder)" : ""}`,
    // a service from before the code stamps tells nothing of its code: it is the one that needs the restart
    h.code ? `code: ${describeCode(h.code.host)}` : 'code: not reported (an older service: "stop", then "start", loads the current code)'
  ];
  const u = h.code?.update;
  if (u) {
    const how = u.restart === "ready" ? 'run "restart" (or use the tray) to load it' : u.restart === "waiting" ? `restarting when the ${u.jobs} running job${u.jobs === 1 ? "" : "s"} finish${u.jobs === 1 ? "es" : ""}` : u.restart === "restarting" ? "restarting now" : "this service runs in a window: stop it and run it again";
    lines.push(`update: newer code on disk (${u.what.join(", ")}) since ${u.since}; ${how}`);
  }
  for (const [app, l] of Object.entries(h.lease.apps)) {
    const who = l.holds ? "held by this machine" : l.holder ? `held by ${l.holder.name}` : "not held";
    lines.push(`  ${app}: ${who}${l.expiresAt ? ` until ${l.expiresAt}` : ""}${l.role ? ` [${l.role}]` : ""}`);
  }
  lines.push(h.services.length ? "services:" : "services: none registered");
  for (const s of h.services) {
    lines.push(`  ${s.name.padEnd(24)} ${(s.kind ?? "?").padEnd(7)} ${(s.app ?? "?").padEnd(18)} ${s.state.padEnd(8)} since ${s.since}${s.error ? `  (${s.error})` : ""}${s.note ? `  note: ${s.note}` : ""}`);
    if (s.loaded) lines.push(`  ${"".padEnd(24)} loaded: ${describeCode(s.loaded)}`);
  }
  return lines;
}
async function reloadRunning(home) {
  const control = readControl(home);
  if (!control) return false;
  const r = await call(control.port, "POST", "/control/reload", control.token, 3e4);
  return r?.status === 200;
}
var HOLD_AFTER_FAILED_MS = 30 * 6e4;
async function waitForService(home, waitMs, gone) {
  const until = Date.now() + waitMs;
  const step = Math.max(20, Math.min(250, Math.floor(waitMs / 10)));
  while (Date.now() < until) {
    await sleep(step);
    if (await healthOf(home)) return true;
    if (gone()) return false;
  }
  return false;
}
async function startWithRetry(again, start) {
  for (let i = 0; ; i++) {
    try {
      return await start();
    } catch (e) {
      if (!again || i >= 8) throw e;
      await sleep(500);
    }
  }
}
var pidAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM";
  }
};
async function main(argv, o = {}) {
  const env = o.env ?? process.env;
  const out = o.out ?? ((l) => console.log(l));
  const err = o.err ?? ((l) => console.error(l));
  const home = serviceHome(env);
  const bin = o.bin ?? defaultBin();
  const [cmd, sub, ...rest] = argv;
  try {
    switch (cmd) {
      case "run": {
        const quiet = argv.includes("--quiet");
        const log = fileLogger(import_node_path12.default.join(home, "logs", "service.log"), { echo: quiet ? void 0 : out });
        const root = o.kitRoot ?? kitRoot();
        const version = kitVersion(root);
        let loadedKit;
        try {
          loadedKit = stampKit(root);
        } catch {
        }
        let holdUpdatesUntil;
        for (let round = 0; ; round++) {
          let resolveExit;
          const exited = new Promise((r) => {
            resolveExit = r;
          });
          const host = await startWithRetry(round > 0, () => startServiceHost({
            home,
            log,
            version,
            kitRoot: root,
            ...loadedKit ? { loadedKit } : {},
            ...holdUpdatesUntil ? { holdUpdatesUntil } : {},
            onStopped: () => resolveExit(0),
            autostart: hostAutostart(bin, env),
            // only a service in the background restarts itself: one in a window is the user's to stop and run again
            ...quiet ? { onRestart: () => resolveExit("restart") } : {},
            ...o.host ?? {}
          }));
          const onSignal = () => {
            host.stop().then(() => resolveExit(0), () => resolveExit(1));
          };
          process.once("SIGINT", onSignal);
          process.once("SIGTERM", onSignal);
          process.once("SIGBREAK", onSignal);
          const result = await exited;
          process.off("SIGINT", onSignal);
          process.off("SIGTERM", onSignal);
          process.off("SIGBREAK", onSignal);
          if (result !== "restart") return result;
          if (!import_node_fs12.default.existsSync(bin)) {
            log.error(`the restart cannot start ${bin}: it is missing; this service goes on with the code it has`);
            holdUpdatesUntil = Date.now() + HOLD_AFTER_FAILED_MS;
            continue;
          }
          const successor = spawnService(bin, env, o.spawn ?? import_node_child_process4.spawn);
          if (await waitForService(home, o.successorWaitMs ?? 2e4, () => successor.exited() !== null)) {
            log.info("the restarted service answers; this process ends");
            return 0;
          }
          successor.kill();
          holdUpdatesUntil = Date.now() + HOLD_AFTER_FAILED_MS;
          log.error(`the restarted service did not come up (${successor.exited() === null ? "no answer" : `it ended with ${successor.exited()}`}); this service goes on with the code it has, and tries no restart for 30 minutes`);
        }
      }
      case "start": {
        const running = await healthOf(home);
        if (running) {
          out(`already running on ${running.health.machine.name}, port ${running.port}`);
          return 0;
        }
        if (!import_node_fs12.default.existsSync(bin)) {
          err(`desktop-kit-service: ${bin} is missing`);
          return 1;
        }
        const child = spawnService(bin, env, o.spawn ?? import_node_child_process4.spawn);
        for (let i = 0; i < 60; i++) {
          await sleep(250);
          const h = await healthOf(home);
          if (h) {
            for (const l of describeHealth(h.health, h.port)) out(l);
            return 0;
          }
          if (child.exited() !== null) break;
        }
        err(`desktop-kit-service: the service did not come up; the end of ${import_node_path12.default.join(home, "logs", "service.log")}:`);
        for (const l of tail(import_node_path12.default.join(home, "logs", "service.log"), 15)) err(`  ${l}`);
        return 1;
      }
      case "stop": {
        const control = readControl(home);
        if (!control) {
          out("not running");
          return 0;
        }
        await call(control.port, "POST", "/control/stop", control.token);
        for (let i = 0; i < 60; i++) {
          if (!await healthOf(home)) {
            out("stopped");
            return 0;
          }
          await sleep(250);
        }
        if (pidAlive(control.pid)) {
          process.kill(control.pid);
          out(`stopped (process ${control.pid} ended)`);
          return 0;
        }
        err("desktop-kit-service: the service still answers");
        return 1;
      }
      case "status": {
        const h = await healthOf(home);
        if (!h) {
          out("not running");
          return 3;
        }
        for (const l of describeHealth(h.health, h.port)) out(l);
        return 0;
      }
      case "reload": {
        if (!await reloadRunning(home)) {
          out("not running");
          return 3;
        }
        out("reloaded");
        return 0;
      }
      case "restart": {
        const control = readControl(home);
        const before = control ? await healthOf(home) : null;
        if (!control || !before) {
          out("not running");
          return 3;
        }
        const r = await call(control.port, "POST", "/control/restart", control.token, 1e4);
        if (r?.status === 404 || r?.status === 409) {
          err(r.status === 404 ? 'desktop-kit-service: this service is from before restart existed: run "stop", then "start"' : "desktop-kit-service: this service runs in a window and cannot restart itself: stop it and run it again");
          return 1;
        }
        if (r?.status !== 200) {
          err("desktop-kit-service: the service did not take the restart");
          return 1;
        }
        const body = r.body;
        if (body.restart === "waiting") {
          out(`restart asked: ${body.jobs ?? 0} job${body.jobs === 1 ? "" : "s"} still running, the service restarts when they finish (no new job starts meanwhile)`);
          return 0;
        }
        for (let i = 0; i < 120; i++) {
          await sleep(250);
          const h = await healthOf(home);
          if (h && h.health.startedAt !== before.health.startedAt) {
            out("restarted");
            for (const l of describeHealth(h.health, h.port)) out(l);
            return 0;
          }
        }
        err(`desktop-kit-service: the service did not come back within 30 s; the end of ${import_node_path12.default.join(home, "logs", "service.log")}:`);
        for (const l of tail(import_node_path12.default.join(home, "logs", "service.log"), 15)) err(`  ${l}`);
        return 1;
      }
      case "services":
        return await servicesCommand(home, sub, rest, out, err);
      case "origins":
        return await originsCommand(home, sub, rest, out, err);
      case "tray":
        return await trayCommand(home, sub, rest, out, err);
      case "lease":
        return await leaseCommand(home, sub, rest, out, err);
      case "autostart": {
        if (sub === "on") {
          const s = autostartOn(bin, env);
          out(`autostart on: ${s.file} runs ${s.target} ${s.args}`);
          return 0;
        }
        if (sub === "off") {
          out(autostartOff(env) ? "autostart off" : "autostart was off");
          return 0;
        }
        if (sub === "status" || !sub) {
          const f = autostartFile(env);
          out(f ? `autostart on: ${f}` : "autostart off");
          return 0;
        }
        err(USAGE);
        return 2;
      }
      case "log": {
        const n = Number(sub ?? 40);
        for (const l of tail(import_node_path12.default.join(home, "logs", "service.log"), Number.isFinite(n) && n > 0 ? n : 40)) out(l);
        return 0;
      }
      case "where":
        out(home);
        return 0;
      case void 0:
      case "help":
      case "--help":
      case "-h":
        out(USAGE);
        return 0;
      default:
        err(USAGE);
        return 2;
    }
  } catch (e) {
    err(`desktop-kit-service: ${e.message}`);
    return 1;
  }
}
async function servicesCommand(home, sub, rest, out, err) {
  const after = async (what) => out(`${what}${await reloadRunning(home) ? " (the running service follows it now)" : ""}`);
  switch (sub) {
    case void 0:
    case "list": {
      const s = loadSettings(home);
      const running = await healthOf(home);
      const names = Object.keys(s.services).sort();
      if (!names.length) out("no service registered on this machine");
      for (const name of names) {
        const e = s.services[name];
        const state = running?.health.services.find((x) => x.name === name)?.state ?? "not running";
        const from = e.manifest ? `manifest:${e.manifest}` : "by hand";
        const notes = [
          ...e.gone ? ["gone from its manifest"] : [],
          ...e.offByHand && !e.on ? ["off by hand: a manifest sync keeps it off"] : []
        ];
        out(`${name.padEnd(24)} ${(e.on ? "on" : "off").padEnd(4)} ${(e.kind ?? "?").padEnd(7)} ${(e.app ?? "?").padEnd(18)} ${state.padEnd(12)} ${from.padEnd(22)} ${e.module ?? "(in process)"}${notes.length ? `  (${notes.join("; ")})` : ""}`);
      }
      for (const p of s.pending ?? []) {
        const steps = p.build?.map((b) => b.join(" ")).join(" && ");
        out(`${p.module.padEnd(24)} ${"-".padEnd(4)} ${"?".padEnd(7)} ${p.app.padEnd(18)} ${"pending".padEnd(12)} ${`manifest:${p.app}`.padEnd(22)} ${p.why === "missing" ? `not built yet${steps ? `: run "${steps}" in ${p.folder}` : ""}` : `does not load (${p.error ?? "error"})`}`);
      }
      return 0;
    }
    case "add": {
      const file = rest.find((a) => !a.startsWith("--"));
      if (!file) {
        err("services add <module> [--on]");
        return 2;
      }
      const abs = import_node_path12.default.resolve(file);
      if (!import_node_fs12.default.existsSync(abs)) {
        err(`desktop-kit-service: ${abs} is not there`);
        return 1;
      }
      const def = definitionOf(await import((0, import_node_url5.pathToFileURL)(abs).href));
      registerService(home, def.name, { module: abs, app: def.app, kind: def.kind, ...rest.includes("--on") ? { on: true } : {} });
      const on = loadSettings(home).services[def.name]?.on === true;
      await after(`registered ${def.name} (${def.kind}, ${def.app}), ${on ? "on" : "off"} on this machine`);
      return 0;
    }
    case "on":
    case "off": {
      const name = rest[0];
      if (!name) {
        err(`services ${sub} <name>`);
        return 2;
      }
      setServiceOn(home, name, sub === "on");
      await after(`${name} is ${sub} on this machine`);
      return 0;
    }
    case "remove": {
      const name = rest[0];
      if (!name) {
        err("services remove <name>");
        return 2;
      }
      const listedBy = loadSettings(home).services[name]?.manifest;
      if (!unregisterService(home, name)) {
        out(`${name} was not registered`);
        return 0;
      }
      await after(`removed ${name}${listedBy ? ` (the manifest of ${listedBy} lists it, so the service registers it again; "services off ${name}" keeps it off)` : ""}`);
      return 0;
    }
    default:
      err(USAGE);
      return 2;
  }
}
async function originsCommand(home, sub, rest, out, err) {
  switch (sub) {
    case void 0:
    case "list": {
      const s = loadSettings(home);
      if (!s.origins.length) {
        out(`no origins (pages on http://${LOOPBACK} only)`);
        return 0;
      }
      const width = Math.max(...s.origins.map((o) => o.length));
      for (const o of s.origins) {
        const from = s.originsFrom?.[o];
        out(`${o.padEnd(width)}  ${from ? `manifest:${from}` : "by hand"}`);
      }
      return 0;
    }
    case "add":
    case "remove": {
      const origin = rest[0];
      if (!origin) {
        err(`origins ${sub} <origin>`);
        return 2;
      }
      const what = sub === "add" ? `added ${addOrigin(home, origin)}` : removeOrigin(home, origin) ? `removed ${origin}` : `${origin} was not in the list`;
      out(`${what}${await reloadRunning(home) ? " (the running service follows it now)" : ""}`);
      return 0;
    }
    default:
      err(USAGE);
      return 2;
  }
}
async function trayCommand(home, sub, rest, out, err) {
  const after = async (what) => out(`${what}${await reloadRunning(home) ? " (the running service follows it now)" : ""}`);
  switch (sub) {
    case void 0:
    case "status": {
      const s = loadSettings(home);
      const t = s.tray ?? { on: true, apps: {} };
      const counts = readTrayState(home);
      const apps = Object.keys(t.apps).sort();
      out(`tray: ${t.on ? "on" : "off"}${apps.length ? "" : " (no app named, so no icon)"}${process.platform === "win32" ? "" : ` (it draws on Windows only, not ${process.platform})`}`);
      if (t.pwaKit) out(`pwa-kit: ${t.pwaKit}`);
      for (const app of apps) {
        const a = t.apps[app];
        const c = counts[app];
        const state = c?.exited ? c.linked ? "exited (no icon, no timed jobs, until a window of it opens)" : `exited, but no page of it has ever linked: it runs again when the service starts, or now with "tray unexit ${app}"` : c ? `${trayCount(c)} new, ${c.pending} changes waiting${c.paused ? ", timed jobs paused" : ""}${c.status ? ` ("${c.status}")` : ""}${c.linked ? "" : " (no Exit until a page of it opens its stream)"}` : "nothing reported yet (no Exit until a page of it opens its stream)";
        out(`  ${app.padEnd(18)} ${a.appId}  ${a.name ?? app}  ${state}`);
      }
      return 0;
    }
    case "on":
    case "off": {
      setTrayOn(home, sub === "on");
      await after(`the tray is ${sub} on this machine`);
      return 0;
    }
    case "app": {
      const [app, appId] = rest;
      if (!app || !appId || app.startsWith("--") || appId.startsWith("--")) {
        err("tray app <app> <chrome app id> [--name <name>] [--icon <file.ico|png>] [--color #rrggbb]");
        return 2;
      }
      const name = flag(rest, "--name");
      const icon = flag(rest, "--icon");
      const color = flag(rest, "--color");
      setTrayApp(home, app, { appId, ...name ? { name } : {}, ...icon ? { icon: import_node_path12.default.resolve(icon) } : {}, ...color ? { color } : {} });
      await after(`the tray shows ${app} (${appId})`);
      return 0;
    }
    case "app-remove": {
      const app = rest[0];
      if (!app) {
        err("tray app-remove <app>");
        return 2;
      }
      if (!removeTrayApp(home, app)) {
        out(`${app} had no tray icon`);
        return 0;
      }
      await after(`removed ${app} from the tray`);
      return 0;
    }
    case "unexit": {
      const app = rest[0];
      if (!app || app.startsWith("--")) {
        err("tray unexit <app>");
        return 2;
      }
      const named = loadSettings(home).tray?.apps ?? {};
      if (!Object.prototype.hasOwnProperty.call(named, app)) {
        err(`desktop-kit-service: ${app} is not on the tray (tray status lists the apps)`);
        return 1;
      }
      const control = readControl(home);
      const r = control ? await call(control.port, "POST", `/control/tray-unexit?app=${encodeURIComponent(app)}`, control.token) : null;
      if (r?.status === 200) {
        out(r.body.unexited === true ? `${app} runs again: its icon, timed jobs and services are back` : `${app} had not exited`);
        return 0;
      }
      if (r) {
        err(r.status === 404 && r.body.error === "Not found" ? 'desktop-kit-service: this service is from before "tray unexit": run "restart" (an app that never linked runs again when it starts)' : `desktop-kit-service: the service did not take it (${r.body.error ?? r.status})`);
        return 1;
      }
      try {
        out(clearExitedInFile(home, app) ? `${app} is not exited any more; it runs when the service starts` : `${app} had not exited`);
      } catch (e) {
        err(`desktop-kit-service: could not end the exit of ${app} in ${import_node_path12.default.join(home, TRAY_STATE_FILE)}, ${app} is still exited (${e instanceof Error ? e.message : String(e)})`);
        return 1;
      }
      return 0;
    }
    case "pwa-kit": {
      const folder = rest[0];
      if (!folder) {
        err("tray pwa-kit <folder> | none");
        return 2;
      }
      if (folder === "none") {
        setTrayPwaKit(home, void 0);
        await after("the tray imports pwa-kit as a package");
        return 0;
      }
      const abs = import_node_path12.default.resolve(folder);
      if (!import_node_fs12.default.existsSync(import_node_path12.default.join(abs, "dist", "browser", "index.js"))) {
        err(`desktop-kit-service: ${abs} holds no built pwa-kit (dist/browser/index.js); run its build first`);
        return 1;
      }
      setTrayPwaKit(home, abs);
      await after(`the tray opens apps through ${abs}`);
      return 0;
    }
    default:
      err(USAGE);
      return 2;
  }
}
function describeLease(lease) {
  if (lease === "none") return ["lease: none (no leased service runs on this machine)"];
  if (lease === "solo") return ["lease: solo (this machine always holds every app's lease)"];
  if (!isFirestoreLease(lease)) return [`lease: the module ${lease.module}`];
  const f = lease.firestore;
  const apps = Object.keys(f.apps).sort();
  return [
    `lease: shared (Firestore), this machine ${f.preferred ? "is the preferred holder" : "is not the preferred holder"}`,
    ...apps.length ? apps.map((a) => {
      const e = f.apps[a];
      return `  ${a.padEnd(18)} project ${e.projectId}${e.databaseId ? `, database ${e.databaseId}` : ""}, key ${e.keyFile}`;
    }) : ['  no app yet: add one with "lease app add <app> <key.json>"']
  ];
}
var leaseKeyFile = (home, app) => import_node_path12.default.join(home, "lease", "keys", `${app}.json`);
function flag(args, name) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : void 0;
}
function positional(args, flags) {
  const outArgs = [];
  for (let i = 0; i < args.length; i++) {
    if (flags.includes(args[i])) {
      i++;
      continue;
    }
    if (!args[i].startsWith("--")) outArgs.push(args[i]);
  }
  return outArgs;
}
async function leaseCommand(home, sub, rest, out, err) {
  const after = async (lines) => {
    const followed = await reloadRunning(home);
    lines.forEach((l, i) => out(i === 0 && followed ? `${l} (the running service follows it now)` : l));
  };
  switch (sub) {
    case void 0:
      for (const l of describeLease(loadSettings(home).lease)) out(l);
      return 0;
    case "none":
    case "solo": {
      const lease = sub;
      updateSettings(home, (s) => {
        s.lease = lease;
      });
      await after(describeLease(lease));
      return 0;
    }
    case "module": {
      if (!rest[0]) {
        err("lease module <file>");
        return 2;
      }
      const lease = { module: import_node_path12.default.resolve(rest[0]) };
      updateSettings(home, (s) => {
        s.lease = lease;
      });
      await after(describeLease(lease));
      return 0;
    }
    case "firestore": {
      await after(describeLease(setFirestoreLease(home).lease));
      return 0;
    }
    case "preferred": {
      const v = rest[0];
      if (v !== "on" && v !== "off") {
        err("lease preferred on | off");
        return 2;
      }
      await after(describeLease(setLeasePreferred(home, v === "on").lease));
      return 0;
    }
    case "app":
      return await leaseAppCommand(home, rest, out, err, after);
    default:
      err(USAGE);
      return 2;
  }
}
async function leaseAppCommand(home, args, out, err, after) {
  const [verb, ...rest] = args;
  if (verb === "remove") {
    const app2 = rest[0];
    if (!app2) {
      err("lease app remove <app>");
      return 2;
    }
    const was = removeLeaseApp(home, app2);
    if (!was) {
      out(`${app2} had no shared lease set on this machine`);
      return 0;
    }
    const lines = [`${app2} is out of the shared lease on this machine (its leased services no longer run here)`];
    const own = leaseKeyFile(home, app2);
    if (import_node_path12.default.resolve(was.keyFile) === import_node_path12.default.resolve(own) && import_node_fs12.default.existsSync(own)) {
      import_node_fs12.default.rmSync(own, { force: true });
      lines.push(`deleted its key copy ${own}`);
    }
    await after(lines);
    return 0;
  }
  if (verb !== "add") {
    err("lease app add <app> [<key.json>] [--project <id>] [--database <id>]\nlease app remove <app>");
    return 2;
  }
  const [app, source] = positional(rest, ["--project", "--database"]);
  if (!app) {
    err("lease app add <app> [<key.json>] [--project <id>] [--database <id>]");
    return 2;
  }
  assertName(app, "app");
  const dest = leaseKeyFile(home, app);
  let text2;
  if (source) {
    const from = import_node_path12.default.resolve(source);
    try {
      text2 = import_node_fs12.default.readFileSync(from, "utf8");
    } catch (e) {
      err(`desktop-kit-service: ${from} could not be read (${e.code ?? "error"})`);
      return 1;
    }
  } else if (import_node_fs12.default.existsSync(dest)) {
    text2 = import_node_fs12.default.readFileSync(dest, "utf8");
  } else {
    err(`desktop-kit-service: give the service account's key file: lease app add ${app} <key.json>`);
    return 2;
  }
  const key = parseServiceAccountKey(text2);
  const projectId = flag(rest, "--project") ?? key.project_id;
  if (!projectId || !PROJECT_ID.test(projectId)) {
    err(`desktop-kit-service: ${projectId ? `${JSON.stringify(projectId)} is not a Google Cloud project id` : "the key names no project; give it with --project <id>"}`);
    return 2;
  }
  const databaseId = flag(rest, "--database");
  if (databaseId !== void 0 && !DATABASE_ID.test(databaseId)) {
    err(`desktop-kit-service: ${JSON.stringify(databaseId)} is not a Firestore database id`);
    return 2;
  }
  assertKeyFileOutsideRepository(dest);
  const copied = source !== void 0 && import_node_path12.default.resolve(source) !== dest;
  if (copied) {
    import_node_fs12.default.mkdirSync(import_node_path12.default.dirname(dest), { recursive: true });
    import_node_fs12.default.writeFileSync(dest, text2, { mode: 384 });
    try {
      import_node_fs12.default.chmodSync(dest, 384);
    } catch {
    }
  }
  const s = setLeaseApp(home, app, { projectId, keyFile: dest, ...databaseId ? { databaseId } : {} });
  await after([
    `${app} uses the shared lease in the project ${projectId}${databaseId ? `, database ${databaseId}` : ""}, signed in as ${key.client_email}`,
    `the key is kept at ${dest}`,
    ...source !== void 0 && copied ? [`delete the downloaded key file now (${import_node_path12.default.resolve(source)}): the copy in the profile is the one in use`] : [],
    ...isFirestoreLease(s.lease) && !s.lease.firestore.preferred ? ['this machine is not the preferred holder; on the mini PC run "lease preferred on"'] : []
  ]);
  return 0;
}
function tail(file, lines) {
  try {
    const text2 = import_node_fs12.default.readFileSync(file, "utf8");
    return text2.split(/\r?\n/).filter(Boolean).slice(-lines);
  } catch {
    return [];
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  leaseKeyFile,
  main
});
