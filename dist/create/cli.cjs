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

// src/create/cli.ts
var cli_exports = {};
__export(cli_exports, {
  USAGE: () => USAGE,
  main: () => main
});
module.exports = __toCommonJS(cli_exports);

// node_modules/tsup/assets/cjs_shims.js
var getImportMetaUrl = () => typeof document === "undefined" ? new URL(`file:${__filename}`).href : document.currentScript && document.currentScript.tagName.toUpperCase() === "SCRIPT" ? document.currentScript.src : new URL("main.js", document.baseURI).href;
var importMetaUrl = /* @__PURE__ */ getImportMetaUrl();

// src/create/index.ts
var import_node_child_process = require("child_process");
var import_node_fs2 = __toESM(require("fs"), 1);
var import_node_path2 = __toESM(require("path"), 1);
var import_node_url = require("url");

// src/service/profile.ts
var import_node_crypto = require("crypto");
var import_node_fs = __toESM(require("fs"), 1);
var import_node_os = __toESM(require("os"), 1);
var import_node_path = __toESM(require("path"), 1);
var DEFAULT_PORT = 47380;

// src/create/index.ts
var APP_NAME = /^[a-z0-9][a-z0-9-]{0,41}$/;
var FIRST_APP_PORT = 47341;
var APP_PORT_STEP = 10;
var RENAMED = { gitignore: ".gitignore", "env.example": ".env.example" };
var SKIPPED = /* @__PURE__ */ new Set(["node_modules", "dist", "vendor", ".vercel"]);
function kitRoot() {
  return import_node_path2.default.resolve(import_node_path2.default.dirname((0, import_node_url.fileURLToPath)(importMetaUrl)), "..", "..");
}
function assertAppName(name) {
  if (typeof name !== "string" || !APP_NAME.test(name)) {
    throw new Error(`desktop-kit create: the app name ${JSON.stringify(name)} is not lower case letters, digits and hyphens (at most 42, a letter or digit first)`);
  }
}
var titleOf = (name) => name.split("-").filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
var envNameOf = (name) => name.toUpperCase().replace(/-/g, "_");
function tableCells(line) {
  const cells = [];
  let cell = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "\\" && i + 1 < line.length) cell += c + line[++i];
    else if (c === "|") {
      cells.push(cell.trim());
      cell = "";
    } else cell += c;
  }
  cells.push(cell.trim());
  return cells;
}
function portsInUse(readme) {
  const lines = readme.split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+Ports\b/.test(l));
  if (start < 0) return [];
  const rows = [];
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,2}\s/.test(line)) break;
    const cells = tableCells(line);
    if (cells.length < 4 || cells[0] !== "") continue;
    const port = Number(cells[2].replace(/`/g, ""));
    if (Number.isInteger(port) && port > 0) rows.push({ app: cells[1].replace(/\\([\\|])/g, "$1"), port });
  }
  return rows;
}
function nextFreePort(used) {
  const taken = /* @__PURE__ */ new Set([...used, DEFAULT_PORT]);
  for (let port = FIRST_APP_PORT; port < 49152; port += APP_PORT_STEP) if (!taken.has(port)) return port;
  throw new Error("desktop-kit create: no free port left below 49152");
}
function assertPort(port, used) {
  if (!Number.isInteger(port) || port < 1025 || port > 65535) throw new Error(`desktop-kit create: the port ${port} is not a whole number from 1025 to 65535`);
  if (port === DEFAULT_PORT) throw new Error(`desktop-kit create: ${port} is the local service's port`);
  const row = used.find((r) => r.port === port);
  if (row) throw new Error(`desktop-kit create: the port ${port} is ${row.app}'s (desktop-kit's README, "Ports")`);
}
function titleTargetOf(rel) {
  switch (import_node_path2.default.posix.extname(rel).toLowerCase()) {
    case ".ts":
    case ".tsx":
    case ".js":
    case ".jsx":
    case ".mjs":
    case ".cjs":
      return "js";
    case ".html":
    case ".htm":
    case ".svg":
    case ".xml":
      return "html";
    case ".json":
      return "json";
    case ".md":
      return "markdown";
    default:
      return "plain";
  }
}
function escapeTitle(title, target) {
  switch (target) {
    case "js":
      return title.replace(/[\\']/g, "\\$&");
    case "html":
      return title.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    case "json":
      return JSON.stringify(title).slice(1, -1);
    case "markdown":
      return title.replace(/[\\|]/g, "\\$&");
    default:
      return title;
  }
}
function fillTokens(text, values) {
  return text.replace(/__APP_(NAME|TITLE|PORT|ENV)__/g, (t) => values[t]);
}
var isEmptyOrMissing = (dir) => !import_node_fs2.default.existsSync(dir) || import_node_fs2.default.statSync(dir).isDirectory() && import_node_fs2.default.readdirSync(dir).length === 0;
function templateFiles(dir, rel = "") {
  const out = [];
  for (const e of import_node_fs2.default.readdirSync(import_node_path2.default.join(dir, rel), { withFileTypes: true })) {
    if (SKIPPED.has(e.name)) continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...templateFiles(dir, r));
    else if (e.isFile()) out.push(r);
  }
  return out.sort();
}
function targetPath(rel, values) {
  const filled = fillTokens(rel, values);
  return RENAMED[filled] ?? filled;
}
function createApp(o) {
  const out = o.out ?? (() => {
  });
  const env = o.env ?? process.env;
  assertAppName(o.name);
  const title = (o.title ?? titleOf(o.name)).trim();
  if (!title || /[\r\n<>`]/.test(title)) throw new Error("desktop-kit create: the title is empty or holds a line break, < > or a backtick");
  const root = o.root ?? kitRoot();
  const template = import_node_path2.default.join(root, "template");
  if (!import_node_fs2.default.existsSync(import_node_path2.default.join(template, "package.json"))) throw new Error(`desktop-kit create: no template at ${template}`);
  const used = portsInUse(import_node_fs2.default.readFileSync(import_node_path2.default.join(root, "README.md"), "utf8"));
  const port = o.port ?? nextFreePort(used.map((r) => r.port));
  assertPort(port, used);
  const folder = import_node_path2.default.resolve(o.folder);
  if (!isEmptyOrMissing(folder)) throw new Error(`desktop-kit create: ${folder} is not empty`);
  const values = { __APP_NAME__: o.name, __APP_TITLE__: title, __APP_PORT__: String(port), __APP_ENV__: envNameOf(o.name) };
  const files = [];
  for (const rel of templateFiles(template)) {
    const to = targetPath(rel, values);
    const bytes = import_node_fs2.default.readFileSync(import_node_path2.default.join(template, rel));
    const target = import_node_path2.default.join(folder, ...to.split("/"));
    import_node_fs2.default.mkdirSync(import_node_path2.default.dirname(target), { recursive: true });
    const forFile = { ...values, __APP_TITLE__: escapeTitle(title, titleTargetOf(rel)) };
    import_node_fs2.default.writeFileSync(target, bytes.includes(0) ? bytes : fillTokens(bytes.toString("utf8"), forFile));
    files.push(to);
  }
  out(`${title} (${o.name}) made in ${folder}, on http://127.0.0.1:${port}/`);
  const result = { folder, name: o.name, title, port, files, kits: false };
  if (o.kits === false) return result;
  const pwaKit = import_node_path2.default.resolve(o.pwaKit ?? env.PWA_KIT_DIR ?? import_node_path2.default.join(root, "..", "pwa-kit"));
  const args = ["--desktop-kit", root, "--pwa-kit", pwaKit, "--no-build=desktop-kit"];
  const runKits = o.runKits ?? ((cwd, a) => {
    (0, import_node_child_process.execFileSync)(process.execPath, [import_node_path2.default.join(cwd, "scripts", "kits-refresh.mjs"), ...a], { cwd, stdio: "inherit", env });
  });
  try {
    runKits(folder, args);
    result.kits = true;
  } catch (err) {
    result.kitsProblem = err instanceof Error ? err.message.split("\n")[0] : String(err);
  }
  return result;
}
function nextSteps(r) {
  const lines = [`cd ${r.folder}`];
  if (!r.kits) lines.push("npm run kits:refresh   (the kits into vendor/; --pwa-kit <dir> when pwa-kit is not beside desktop-kit)");
  lines.push(
    "npm install",
    'copy .env.example .env   (then the Firebase web config, README "The Firebase project")',
    "npm run check",
    "npm run dev",
    "git init"
  );
  lines.push(`and add a row to desktop-kit's README, "Ports": | ${escapeTitle(r.title, "markdown")} | ${r.port} |`);
  return lines;
}

// src/create/cli.ts
var USAGE = [
  'desktop-kit create <name> [folder] [--title "<title>"] [--port <port>] [--pwa-kit <dir>] [--no-kits]',
  "  <name>       the app's id: lower case letters, digits and hyphens (at most 42)",
  "  [folder]     where it is made (default ./<name>); made if missing, refused unless empty",
  "  --title      the name a person sees (default from <name>: brick-tracker gives Brick Tracker)",
  `  --port       its loopback port (default the next free one in the README's "Ports", from 47341 in steps of 10)`,
  "  --pwa-kit    pwa-kit's checkout for the kits step (default PWA_KIT_DIR, else pwa-kit beside desktop-kit)",
  "  --no-kits    skips the kits step (desktop-kit and pwa-kit packed into vendor/); run npm run kits:refresh later"
];
function main(argv, o = {}) {
  return new Promise((resolve) => resolve(run(argv, o)));
}
function run(argv, o) {
  const out = o.out ?? ((l) => console.log(l));
  const err = o.err ?? ((l) => console.error(l));
  const [cmd, ...rest] = argv;
  if (cmd === void 0 || cmd === "help" || cmd === "--help" || cmd === "-h") {
    USAGE.forEach((l) => out(l));
    return cmd === void 0 ? 1 : 0;
  }
  if (cmd !== "create") {
    err(`desktop-kit: unknown command ${JSON.stringify(cmd)}`);
    USAGE.forEach((l) => err(l));
    return 1;
  }
  const positional = [];
  let title;
  let port;
  let pwaKit;
  let kits = true;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    const value = () => {
      const v = rest[++i];
      if (v === void 0 || v.startsWith("--")) throw new Error(`desktop-kit create: ${a} needs a value`);
      return v;
    };
    try {
      if (a === "--title") title = value();
      else if (a === "--port") port = Number(value());
      else if (a === "--pwa-kit") pwaKit = value();
      else if (a === "--no-kits") kits = false;
      else if (a.startsWith("--")) throw new Error(`desktop-kit create: unknown option ${a}`);
      else positional.push(a);
    } catch (e) {
      err(e instanceof Error ? e.message : String(e));
      return 1;
    }
  }
  const [name, folder, extra] = positional;
  if (name === void 0 || extra !== void 0) {
    err(name === void 0 ? "desktop-kit create: the app's name is missing" : `desktop-kit create: one folder only (${extra} is one too many)`);
    USAGE.forEach((l) => err(l));
    return 1;
  }
  try {
    const r = createApp({
      name,
      folder: folder ?? name,
      title,
      port,
      kits,
      pwaKit,
      ...o.root ? { root: o.root } : {},
      ...o.env ? { env: o.env } : {},
      ...o.runKits ? { runKits: o.runKits } : {},
      out
    });
    out(`${r.files.length} files written`);
    if (kits && !r.kits) err(`the kits step failed: ${r.kitsProblem ?? "no reason given"}`);
    out("next:");
    nextSteps(r).forEach((l) => out(`  ${l}`));
    return 0;
  } catch (e) {
    err(e instanceof Error ? e.message : String(e));
    return 1;
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  USAGE,
  main
});
