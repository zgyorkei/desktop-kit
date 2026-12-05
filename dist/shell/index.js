// src/shell/origin.ts
var appOrigin = (port) => `http://localhost:${port}`;
function sameOrigin(url, origin) {
  if (!url) return false;
  try {
    return new URL(url).origin === new URL(origin).origin;
  } catch {
    return false;
  }
}
var isWebUrl = (url) => /^https?:\/\//i.test(url);
function assertFromApp(event, origin) {
  if (!sameOrigin(event.senderFrame?.url, origin)) throw new Error("Unexpected sender");
}

// src/shell/server.ts
import fs from "fs";
import http from "http";
import path from "path";
var TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".wasm": "application/wasm"
};
var isApi = (p) => p === "/api" || p.startsWith("/api/");
function staticFile(webDir, urlPath) {
  let rel;
  try {
    rel = decodeURIComponent(urlPath);
  } catch {
    return void 0;
  }
  if (rel.includes("\0")) return void 0;
  const root = path.resolve(webDir);
  const file = path.resolve(root, `.${rel}`);
  if (file !== root && !file.startsWith(root + path.sep)) return void 0;
  try {
    return fs.statSync(file).isFile() ? file : void 0;
  } catch {
    return void 0;
  }
}
function send(res, status, type, body, head = false) {
  res.writeHead(status, { "Content-Type": type, "Content-Length": Buffer.byteLength(body), "X-Content-Type-Options": "nosniff" });
  res.end(head ? void 0 : body);
}
function localHandler(o) {
  const notFoundJson = (res) => send(res, 404, "application/json; charset=utf-8", JSON.stringify({ error: "Not found" }));
  return (req, res) => {
    const url = new URL(req.url || "/", "http://localhost");
    if (isApi(url.pathname)) {
      if (!o.api) {
        notFoundJson(res);
        return;
      }
      o.api(req, res, (err) => {
        if (res.headersSent) {
          res.end();
          return;
        }
        if (err) send(res, 500, "application/json; charset=utf-8", JSON.stringify({ error: "Server error" }));
        else notFoundJson(res);
      });
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      send(res, 405, "text/plain; charset=utf-8", "Method not allowed");
      return;
    }
    const head = req.method === "HEAD";
    const file = url.pathname === "/" ? void 0 : staticFile(o.webDir, url.pathname);
    if (file) {
      send(res, 200, TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream", fs.readFileSync(file), head);
      return;
    }
    if (path.extname(url.pathname)) {
      send(res, 404, "text/plain; charset=utf-8", "Not found", head);
      return;
    }
    const index = staticFile(o.webDir, "/index.html");
    if (!index) {
      send(res, 503, "text/plain; charset=utf-8", "The web app is not built", head);
      return;
    }
    send(res, 200, TYPES[".html"], fs.readFileSync(index), head);
  };
}
function startLocalServer(o) {
  const server = http.createServer(localHandler(o));
  server.requestTimeout = 0;
  server.timeout = 0;
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(o.port, "127.0.0.1", () => resolve(server));
  });
}

// src/shell/paths.ts
import path2 from "path";
function secretPath(name, p) {
  return p.packaged || p.devProfile ? path2.join(p.userData, name) : path2.join(p.devDir, name);
}
function devProfile(o) {
  if (o.packaged) return { port: o.port };
  const dir = o.env[`${o.prefix}_USER_DATA`]?.trim();
  const n = Number(o.env[`${o.prefix}_PORT`]);
  return { ...dir ? { userData: path2.resolve(dir) } : {}, port: Number.isInteger(n) && n > 1024 && n < 65536 ? n : o.port };
}

// src/shell/run.ts
import { spawn as nodeSpawn } from "child_process";
import { createRequire } from "module";
import path3 from "path";
function electronEnv(env = process.env) {
  const out = { ...env };
  delete out.ELECTRON_RUN_AS_NODE;
  return out;
}
var DEBUG_ARG = /^--(?:remote-debugging-port|inspect(?:-brk)?|inspect-port)(?:=|$)/;
function runElectron(o) {
  const args = o.args ?? [];
  const bad = args.find((a) => DEBUG_ARG.test(a));
  if (bad) return Promise.reject(new Error(`${bad.split("=")[0]} is never passed to Electron`));
  const electron = o.electron ?? createRequire(path3.join(path3.resolve(o.appDir), "package.json"))("electron");
  const child = (o.spawn ?? nodeSpawn)(electron, [path3.resolve(o.appDir), ...args], { stdio: "inherit", env: electronEnv(o.env) });
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => resolve(code ?? 0));
  });
}

// src/shell/window.ts
var HIDDEN_ARG = "--hidden";
var startedHidden = (argv = process.argv) => argv.includes(HIDDEN_ARG);
function guardNavigation(contents, origin, shell) {
  contents.setWindowOpenHandler(({ url }) => {
    if (isWebUrl(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  contents.on("will-navigate", (e, url) => {
    if (sameOrigin(url, origin)) return;
    e.preventDefault();
    if (isWebUrl(url)) void shell.openExternal(url);
  });
}
function createMainWindow(electron, o) {
  const win = new electron.BrowserWindow({
    width: o.width ?? 1400,
    height: o.height ?? 900,
    ...o.minWidth ? { minWidth: o.minWidth } : {},
    ...o.minHeight ? { minHeight: o.minHeight } : {},
    ...o.title ? { title: o.title } : {},
    ...o.icon ? { icon: o.icon } : {},
    ...o.backgroundColor ? { backgroundColor: o.backgroundColor } : {},
    show: o.show ?? true,
    autoHideMenuBar: true,
    webPreferences: {
      preload: o.preload,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: o.backgroundThrottling ?? true
    }
  });
  guardNavigation(win.webContents, o.origin, electron.shell);
  if (o.hideOnClose) {
    const hide = o.hideOnClose;
    win.on("close", (e) => {
      if (!hide()) return;
      e.preventDefault();
      win.hide();
    });
  }
  void win.loadURL(new URL(o.page ?? "/", o.origin).toString());
  return win;
}
function showWindow(win) {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
function singleInstance(app, onSecondStart) {
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return false;
  }
  app.on("second-instance", onSecondStart);
  return true;
}
function appIpc(ipcMain, origin) {
  return {
    /** ipcRenderer.invoke: a foreign sender gets an error. */
    handle(channel, fn) {
      ipcMain.handle(channel, (event, ...args) => {
        assertFromApp(event, origin);
        return fn(event, ...args);
      });
    },
    /** ipcRenderer.send: a foreign sender is ignored. */
    on(channel, fn) {
      ipcMain.on(channel, (event, ...args) => {
        if (sameOrigin(event.senderFrame?.url, origin)) fn(event, ...args);
      });
    },
    /** ipcRenderer.sendSync: the value for the app's page, null for any other. */
    sync(channel, value) {
      ipcMain.on(channel, (event) => {
        event.returnValue = sameOrigin(event.senderFrame?.url, origin) ? value() : null;
      });
    },
    /** Removes a channel (both kinds). */
    remove(channel) {
      ipcMain.removeHandler(channel);
      ipcMain.removeAllListeners(channel);
    }
  };
}

// src/shell/tray.ts
function startsWithWindows(app) {
  return app.isPackaged && app.getLoginItemSettings({ path: process.execPath, args: [HIDDEN_ARG] }).openAtLogin;
}
function setStartWithWindows(app, on) {
  if (!app.isPackaged) return;
  app.setLoginItemSettings({ openAtLogin: on, path: process.execPath, args: [HIDDEN_ARG] });
}
function createTray(electron, o) {
  const tray = new electron.Tray(electron.nativeImage.createFromPath(o.icon));
  tray.setToolTip(o.tooltip);
  const { app } = electron;
  tray.setContextMenu(electron.Menu.buildFromTemplate([
    { label: o.openLabel ?? "Open", click: o.onOpen },
    ...o.items ?? [],
    ...o.startWithWindows && app.isPackaged ? [{
      label: o.startWithWindowsLabel ?? "Start with Windows",
      type: "checkbox",
      checked: startsWithWindows(app),
      click: (item) => setStartWithWindows(app, item.checked)
    }] : [],
    { type: "separator" },
    { label: o.quitLabel ?? "Quit", click: o.onQuit }
  ]));
  tray.on("click", o.onOpen);
  return tray;
}
function trayTooltip(tooltip, status) {
  const line = typeof status === "string" ? status.replace(/[\r\n]+/g, " ").trim().slice(0, 100) : "";
  return line ? `${tooltip}: ${line}` : tooltip;
}

// src/store/files.ts
import { randomBytes } from "crypto";
import fs2 from "fs";
import path4 from "path";
var RETRY_CODES = /* @__PURE__ */ new Set(["EPERM", "EBUSY", "EACCES"]);
var RETRY_DELAYS_MS = [20, 50, 100, 200, 400, 800, 1e3];
var isRetryable = (err) => RETRY_CODES.has(err?.code ?? "");
var tmpName = (file) => `${file}.${randomBytes(6).toString("hex")}.tmp`;
var sleepSync = (ms) => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};
function writeFileAtomicSync(file, data) {
  fs2.mkdirSync(path4.dirname(file), { recursive: true });
  const tmp = tmpName(file);
  const fd = fs2.openSync(tmp, "w");
  try {
    fs2.writeFileSync(fd, data);
    fs2.fsyncSync(fd);
  } finally {
    fs2.closeSync(fd);
  }
  for (let attempt = 0; ; attempt++) {
    try {
      fs2.renameSync(tmp, file);
      return;
    } catch (err) {
      if (!isRetryable(err) || attempt >= RETRY_DELAYS_MS.length) {
        fs2.rmSync(tmp, { force: true });
        throw err;
      }
      sleepSync(RETRY_DELAYS_MS[attempt]);
    }
  }
}

// src/shell/setup.ts
function openSetupWindow(electron, o) {
  const win = new electron.BrowserWindow({
    width: o.width ?? 680,
    height: o.height ?? 900,
    title: o.title,
    ...o.icon ? { icon: o.icon } : {},
    autoHideMenuBar: true,
    webPreferences: { preload: o.preload, contextIsolation: true, sandbox: true, nodeIntegration: false }
  });
  o.onWindow?.(win);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  return new Promise((resolve) => {
    let saved = null;
    const ctx = { window: win, done: (value) => {
      saved = value;
      win.close();
    } };
    const channels = Object.keys(o.channels);
    for (const channel of channels) {
      const handler = o.channels[channel];
      electron.ipcMain.handle(channel, (e, ...args) => {
        if (e.sender !== win.webContents) throw new Error("Unexpected sender");
        return handler(args, ctx);
      });
    }
    win.on("closed", () => {
      for (const channel of channels) electron.ipcMain.removeHandler(channel);
      o.onWindow?.(null);
      resolve(saved);
    });
    void win.loadFile(o.html);
  });
}
function saveSettingsFile(file, value) {
  writeFileAtomicSync(file, `${JSON.stringify(value, null, 2)}
`);
}
export {
  HIDDEN_ARG,
  appIpc,
  appOrigin,
  assertFromApp,
  createMainWindow,
  createTray,
  devProfile,
  electronEnv,
  guardNavigation,
  isWebUrl,
  localHandler,
  openSetupWindow,
  runElectron,
  sameOrigin,
  saveSettingsFile,
  secretPath,
  setStartWithWindows,
  showWindow,
  singleInstance,
  startLocalServer,
  startedHidden,
  startsWithWindows,
  staticFile,
  trayTooltip
};
