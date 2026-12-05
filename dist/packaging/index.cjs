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

// src/packaging/index.ts
var packaging_exports = {};
__export(packaging_exports, {
  DEFAULT_SECRET_NAMES: () => DEFAULT_SECRET_NAMES,
  GOOGLE_API_KEY: () => GOOGLE_API_KEY,
  GOOGLE_CLIENT_ID: () => GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET: () => GOOGLE_CLIENT_SECRET,
  MIN_7ZIP: () => MIN_7ZIP,
  SQUIRREL_STUB_VERSION: () => SQUIRREL_STUB_VERSION,
  TOOLSETS: () => TOOLSETS,
  assertCleanWebBuild: () => assertCleanWebBuild,
  assertElectronBuilder26: () => assertElectronBuilder26,
  assertNoSecrets: () => assertNoSecrets,
  assertSquirrelStubbed: () => assertSquirrelStubbed,
  atLeast: () => atLeast,
  buildInstaller: () => buildInstaller,
  collectFeed: () => collectFeed,
  feedPublishConfig: () => feedPublishConfig,
  filesUnder: () => filesUnder,
  forbiddenValuesFrom: () => forbiddenValuesFrom,
  installerConfig: () => installerConfig,
  kitFolder: () => kitFolder,
  locate7zip: () => locate7zip,
  packageLeaks: () => packageLeaks,
  parse7zipVersion: () => parse7zipVersion,
  secretValuesFrom: () => secretValuesFrom,
  versionedName: () => versionedName,
  webBuildLeaks: () => webBuildLeaks
});
module.exports = __toCommonJS(packaging_exports);

// node_modules/tsup/assets/cjs_shims.js
var getImportMetaUrl = () => typeof document === "undefined" ? new URL(`file:${__filename}`).href : document.currentScript && document.currentScript.tagName.toUpperCase() === "SCRIPT" ? document.currentScript.src : new URL("main.js", document.baseURI).href;
var importMetaUrl = /* @__PURE__ */ getImportMetaUrl();

// src/packaging/sevenZip.ts
var import_node_child_process = require("child_process");
var import_node_fs = require("fs");
var import_node_path = __toESM(require("path"), 1);
var MIN_7ZIP = [26, 3];
function parse7zipVersion(output) {
  const m = /7-Zip\b[^\n]*?\b(\d+)\.(\d+)\b/.exec(output);
  return m ? [Number(m[1]), Number(m[2])] : null;
}
var atLeast = (v, min = MIN_7ZIP) => v[0] > min[0] || v[0] === min[0] && v[1] >= min[1];
function locate7zip(o = {}) {
  const env = o.env ?? process.env;
  const exists = o.exists ?? import_node_fs.existsSync;
  const run = o.run ?? ((exe2, args) => (0, import_node_child_process.execFileSync)(exe2, args, { encoding: "utf8", timeout: 15e3, windowsHide: true }));
  const candidates = [env.SEVENZIP_PATH, import_node_path.default.join(env.ProgramFiles || "C:\\Program Files", "7-Zip", "7z.exe")].filter((p) => !!p);
  const exe = candidates.find((p) => exists(p));
  if (!exe) {
    throw new Error("No installed 7-Zip found. electron-builder needs 7-Zip 26.03 or newer to compress the installer: install it to C:\\Program Files\\7-Zip (winget install 7zip.7zip) or point SEVENZIP_PATH at its 7z.exe.");
  }
  if (/[\\/]node_modules[\\/]/i.test(exe) || /^7za(\.exe)?$/i.test(import_node_path.default.basename(exe))) {
    throw new Error(`${exe} is a bundled 7-Zip; only the installed 7-Zip 26.03 or newer is used`);
  }
  const version = parse7zipVersion(run(exe, ["i"]));
  if (!version || !atLeast(version)) {
    throw new Error(`${exe} is 7-Zip ${version ? `${version[0]}.${String(version[1]).padStart(2, "0")}` : "(unknown version)"}; 26.03 or newer is required.`);
  }
  return { exe, version: `${version[0]}.${String(version[1]).padStart(2, "0")}` };
}

// src/packaging/guards.ts
var import_node_fs2 = require("fs");
var import_node_path2 = __toESM(require("path"), 1);
var GOOGLE_API_KEY = /AIza[0-9A-Za-z_-]{35}/;
var GOOGLE_CLIENT_ID = /[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com/;
var GOOGLE_CLIENT_SECRET = /GOCSPX-[0-9A-Za-z_-]+/;
function filesUnder(dir) {
  if (!(0, import_node_fs2.existsSync)(dir)) return [];
  if ((0, import_node_fs2.statSync)(dir).isFile()) return [dir];
  return (0, import_node_fs2.readdirSync)(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? filesUnder(import_node_path2.default.join(dir, e.name)) : [import_node_path2.default.join(dir, e.name)]);
}
function forbiddenValuesFrom(o) {
  const keys = o.keys ?? ["apiKey", "projectId", "appId"];
  const out = /* @__PURE__ */ new Set();
  for (const f of o.configFiles ?? []) {
    if (!(0, import_node_fs2.existsSync)(f)) continue;
    let cfg;
    try {
      cfg = JSON.parse((0, import_node_fs2.readFileSync)(f, "utf8"));
    } catch {
      continue;
    }
    const fb = cfg.firebase && typeof cfg.firebase === "object" ? cfg.firebase : cfg;
    for (const k of keys) if (typeof fb[k] === "string" && fb[k]) out.add(fb[k]);
  }
  const env = o.env ?? process.env;
  for (const n of o.envNames ?? []) if (env[n]) out.add(env[n]);
  return [...out];
}
function webBuildLeaks(dir, forbidden = []) {
  const values = forbidden.filter((v) => v.length >= 4);
  return filesUnder(dir).filter((f) => {
    const text = (0, import_node_fs2.readFileSync)(f).toString("latin1");
    return GOOGLE_API_KEY.test(text) || GOOGLE_CLIENT_ID.test(text) || values.some((v) => text.includes(v));
  });
}
function assertCleanWebBuild(dir, forbidden = [], hint = "Build it without the project built in.") {
  if (!(0, import_node_fs2.existsSync)(import_node_path2.default.join(dir, "index.html"))) throw new Error(`${dir} holds no web build (no index.html).`);
  const baked = webBuildLeaks(dir, forbidden);
  if (baked.length) {
    throw new Error(`The web build contains a key, a Google client id or a project it must not carry (${baked.map((f) => import_node_path2.default.relative(dir, f)).join(", ")}). ${hint}`);
  }
}
function secretValuesFrom(files) {
  const out = /* @__PURE__ */ new Set();
  for (const f of files) {
    if (!(0, import_node_fs2.existsSync)(f)) continue;
    const text = (0, import_node_fs2.readFileSync)(f, "utf8");
    for (const re of [GOOGLE_API_KEY, GOOGLE_CLIENT_SECRET]) for (const m of text.matchAll(new RegExp(re.source, "g"))) out.add(m[0]);
  }
  return [...out];
}
function packageLeaks(c) {
  const resources = import_node_path2.default.join(c.appOutDir, "resources");
  const asar = import_node_path2.default.join(resources, "app.asar");
  const named = (f) => c.secretNames.includes(import_node_path2.default.basename(f.replace(/\\/g, "/")));
  const inAsar = (0, import_node_fs2.existsSync)(asar) ? c.listAsar(asar).filter(named).map((f) => `app.asar${f.startsWith("/") || f.startsWith("\\") ? "" : "/"}${f.replace(/\\/g, "/")}`) : [];
  const loose = filesUnder(resources).filter((f) => f !== asar && named(f)).map((f) => import_node_path2.default.relative(c.appOutDir, f).replace(/\\/g, "/"));
  const values = c.secretValues.filter((v) => v.length >= 8);
  const scanned = [asar, ...filesUnder(import_node_path2.default.join(resources, "app.asar.unpacked"))].filter((f) => (0, import_node_fs2.existsSync)(f));
  const withValue = values.length ? scanned.filter((f) => {
    const t = (0, import_node_fs2.readFileSync)(f).toString("latin1");
    return values.some((v) => t.includes(v));
  }).map((f) => `${import_node_path2.default.relative(c.appOutDir, f).replace(/\\/g, "/")} (a secret value)`) : [];
  return [...inAsar, ...loose, ...withValue];
}
function assertNoSecrets(c) {
  const leaked = packageLeaks(c);
  if (!leaked.length) return;
  (0, import_node_fs2.rmSync)(c.appOutDir, { recursive: true, force: true });
  throw new Error(`Secrets found in the package (${leaked.join(", ")}); build discarded.`);
}
var SQUIRREL_STUB_VERSION = "0.0.0-stub";
function assertSquirrelStubbed(projectDir) {
  const p = import_node_path2.default.join(projectDir, "node_modules", "electron-winstaller", "package.json");
  if (!(0, import_node_fs2.existsSync)(p)) return;
  const version = JSON.parse((0, import_node_fs2.readFileSync)(p, "utf8")).version;
  if (version !== SQUIRREL_STUB_VERSION) {
    throw new Error(`electron-winstaller ${version ?? "(unknown)"} is installed: it vendors 7-Zip 16.04. Point the app's overrides at desktop-kit's stub (see desktop-kit's README, Packaging) and reinstall.`);
  }
}

// src/packaging/installer.ts
var import_node_fs4 = require("fs");
var import_node_module = require("module");
var import_node_path4 = __toESM(require("path"), 1);
var import_node_url = require("url");

// src/packaging/feed.ts
var import_node_crypto = __toESM(require("crypto"), 1);
var import_node_fs3 = __toESM(require("fs"), 1);
var import_node_path3 = __toESM(require("path"), 1);

// src/update/versions.ts
function feedVersion(yml) {
  const m = /^version:\s*['"]?([^'"\s]+)['"]?\s*$/m.exec(yml.replace(/\r\n/g, "\n"));
  return m ? m[1] : null;
}

// src/packaging/feed.ts
function feedPublishConfig(f) {
  return [{ provider: "generic", url: f.url.replace(/\/+$/, ""), ...f.channel ? { channel: f.channel } : {}, useMultipleRangeRequest: false }];
}
function assertElectronBuilder26(version) {
  const major = Number(/^(\d+)\./.exec(version)?.[1]);
  if (major !== 26) {
    throw new Error(
      `electron-builder ${version}: desktop-kit builds with electron-builder 26 only. Version 27 removes ELECTRON_BUILDER_7ZIP_PATH, the only way to give it the installed 7-Zip 26.03+; pin "electron-builder": "^26" in the app.`
    );
  }
}
var FEED_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
function versionedName(name, version) {
  const clean = name.replace(/\s+/g, "-");
  if (clean.includes(version)) return clean;
  const ext = /\.(exe|dmg|zip)$/i.exec(clean)?.[0] ?? "";
  const base = ext ? clean.slice(0, -ext.length) : clean;
  const out = `${base}-${version}${ext}`;
  if (!FEED_NAME.test(out)) throw new Error(`"${name}" cannot be a feed file name (letters, digits, dot, dash and underscore only)`);
  return out;
}
var sha512Of = (file) => import_node_crypto.default.createHash("sha512").update(import_node_fs3.default.readFileSync(file)).digest("base64");
function collectFeed(o) {
  const channel = o.channel ?? "latest";
  const buildDir = import_node_path3.default.resolve(o.buildDir);
  const outDir = import_node_path3.default.resolve(o.outDir);
  if (outDir.toLowerCase() === buildDir.toLowerCase()) throw new Error("collectFeed: outDir must not be the build folder");
  const ymlPath = import_node_path3.default.join(buildDir, `${channel}.yml`);
  if (!import_node_fs3.default.existsSync(ymlPath)) throw new Error(`collectFeed: no ${channel}.yml in ${buildDir}; was the installer built with InstallerOptions.update?`);
  const lines = import_node_fs3.default.readFileSync(ymlPath, "utf8").replace(/\r\n/g, "\n").split("\n");
  const version = feedVersion(lines.join("\n"));
  if (!version) throw new Error(`collectFeed: ${channel}.yml names no version`);
  const entries = [];
  const unquote = (v) => v.trim().replace(/^(['"])(.*)\1$/, "$2");
  for (const line of lines) {
    const start = /^\s*-\s*url:\s*(.+)$/.exec(line);
    if (start) {
      entries.push({ url: unquote(start[1]) });
      continue;
    }
    const field = /^\s{2,}(sha512|size):\s*(.+)$/.exec(line);
    const last = entries[entries.length - 1];
    if (field && last) {
      if (field[1] === "sha512") last.sha512 = unquote(field[2]);
      else last.size = Number(unquote(field[2]));
    }
  }
  if (!entries.length) throw new Error(`collectFeed: ${channel}.yml lists no files`);
  import_node_fs3.default.mkdirSync(outDir, { recursive: true });
  const renamed = /* @__PURE__ */ new Map();
  const files = [];
  for (const e of entries) {
    const src = import_node_path3.default.join(buildDir, e.url);
    if (import_node_path3.default.dirname(src) !== buildDir || !import_node_fs3.default.existsSync(src)) throw new Error(`collectFeed: ${e.url}, named in ${channel}.yml, is not in ${buildDir}`);
    const size = import_node_fs3.default.statSync(src).size;
    const sha512 = sha512Of(src);
    if (e.sha512 !== sha512 || e.size !== void 0 && e.size !== size) throw new Error(`collectFeed: ${e.url} does not match ${channel}.yml (sha512 or size): rebuild`);
    const name = versionedName(e.url, version);
    renamed.set(e.url, name);
    import_node_fs3.default.copyFileSync(src, import_node_path3.default.join(outDir, name));
    files.push({ name, size, sha512 });
    if (import_node_fs3.default.existsSync(`${src}.blockmap`)) {
      import_node_fs3.default.copyFileSync(`${src}.blockmap`, import_node_path3.default.join(outDir, `${name}.blockmap`));
      const b = import_node_path3.default.join(outDir, `${name}.blockmap`);
      files.push({ name: `${name}.blockmap`, size: import_node_fs3.default.statSync(b).size, sha512: sha512Of(b) });
    }
  }
  const yml = lines.map((line) => {
    const m = /^(\s*-?\s*(?:url|path):\s*)(.+)$/.exec(line);
    const to = m ? renamed.get(unquote(m[2])) : void 0;
    return m && to ? `${m[1]}${to}` : line;
  }).join("\n");
  import_node_fs3.default.writeFileSync(import_node_path3.default.join(outDir, `${channel}.yml`), yml);
  files.unshift({ name: `${channel}.yml`, size: Buffer.byteLength(yml), sha512: import_node_crypto.default.createHash("sha512").update(yml).digest("base64") });
  return { version, yml, files };
}

// src/packaging/installer.ts
var DEFAULT_SECRET_NAMES = [".env", "oauth-client.json", "app-config.json", "google-session.bin"];
var TOOLSETS = { nsis: "1.2.1", winCodeSign: "1.1.0" };
function kitFolder(name) {
  const here = import_node_path4.default.dirname((0, import_node_url.fileURLToPath)(importMetaUrl));
  return import_node_path4.default.resolve(here, "..", "..", name);
}
function installerConfig(o, ctx) {
  if (o.startWithWindows && o.nsisInclude) throw new Error("Give either startWithWindows or nsisInclude: an app's own include can !include desktop-kit's start-with-windows.nsh");
  const kind = o.installer ?? "oneClick";
  if (kind !== "oneClick" && kind !== "assisted") throw new Error(`installer is 'oneClick' or 'assisted', not '${String(kind)}'`);
  const assisted = kind === "assisted";
  const kitInclude = assisted ? o.startWithWindows ? "assisted-start-with-windows.nsh" : "assisted.nsh" : o.startWithWindows ? "start-with-windows.nsh" : void 0;
  const include = o.nsisInclude ?? (kitInclude ? import_node_path4.default.join(kitFolder("installer"), kitInclude) : void 0);
  const names = [.../* @__PURE__ */ new Set([...DEFAULT_SECRET_NAMES, ...o.secretNames])];
  return {
    appId: o.appId,
    productName: o.productName,
    executableName: o.productName,
    copyright: `Copyright (c) ${(/* @__PURE__ */ new Date()).getFullYear()} ${ctx.author}`,
    directories: { output: ctx.buildDir },
    // the Electron installed for development, not a download
    electronDist: ctx.electronDist,
    // an allow-list: secrets and the dev setup are outside it, and named out besides
    files: [...o.files ?? ["dist/**/*", "package.json"], "!**/*.map", ...names.map((n) => `!**/${n}`)],
    // native modules ship as prebuilt N-API binaries: nothing to compile
    npmRebuild: false,
    asar: true,
    asarUnpack: o.asarUnpack ?? ["**/*.node"],
    extraResources: o.extraResources ?? [],
    toolsets: TOOLSETS,
    // never code-signed (the user's decision): no CSC_LINK, so electron-builder signs nothing
    win: { icon: o.icon, signtoolOptions: { signingHashAlgorithms: ["sha256"] } },
    nsis: {
      oneClick: !assisted,
      perMachine: false,
      // assisted: the current user's install unless an administrator runs it (no elevation asked), the folder chosen
      ...assisted ? { allowElevation: false, allowToChangeInstallationDirectory: true } : {},
      createDesktopShortcut: false,
      createStartMenuShortcut: true,
      shortcutName: o.productName,
      // one click: the app starts when setup ends; assisted: the finish page's "Run <app>" box (unticked, assisted.nsh)
      runAfterFinish: true,
      // the data folder (settings, sign-in) survives an uninstall, so a reinstall needs no new setup
      deleteAppDataOnUninstall: false,
      // a blockmap for differential updates only when the app updates itself (electron-builder's default, true)
      ...o.update ? {} : { differentialPackage: false },
      artifactName: o.setupName,
      uninstallDisplayName: o.productName,
      ...include ? { include } : {}
    },
    ...o.update ? { publish: feedPublishConfig(o.update) } : {},
    ...ctx.afterPack ? { afterPack: ctx.afterPack } : {}
  };
}
var SIGNING_ENV = ["CSC_LINK", "CSC_KEY_PASSWORD", "WIN_CSC_LINK", "WIN_CSC_KEY_PASSWORD"];
async function buildInstaller(o) {
  const log = o.log ?? ((l) => console.log(l));
  const projectDir = import_node_path4.default.resolve(o.projectDir);
  const appRequire = (0, import_node_module.createRequire)(import_node_path4.default.join(projectDir, "package.json"));
  const pkg = JSON.parse((0, import_node_fs4.readFileSync)(import_node_path4.default.join(projectDir, "package.json"), "utf8"));
  assertSquirrelStubbed(projectDir);
  if (o.web) assertCleanWebBuild(o.web.dir, o.web.forbidden, o.web.hint);
  const sevenZip = locate7zip();
  log(`Using 7-Zip ${sevenZip.version} at ${sevenZip.exe}`);
  assertElectronBuilder26(appRequire("electron-builder/package.json").version);
  const { build } = appRequire("electron-builder");
  const { listPackage } = appRequire("@electron/asar");
  const electronDist = import_node_path4.default.join(import_node_path4.default.dirname(appRequire.resolve("electron/package.json")), "dist");
  const release = import_node_path4.default.resolve(o.releaseDir ?? import_node_path4.default.join(projectDir, "release"));
  const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  const buildDir = import_node_path4.default.join(release, `${pkg.version ?? "0.0.0"}-${stamp}`);
  const secretValues = [...secretValuesFrom(o.secretFiles ?? []), ...o.secretValues ?? []];
  const secretNames = [.../* @__PURE__ */ new Set([...DEFAULT_SECRET_NAMES, ...o.secretNames])];
  process.env.ELECTRON_BUILDER_7ZIP_PATH = sevenZip.exe;
  process.env.ELECTRON_BUILDER_COMPRESSION_LEVEL = o.compressionLevel ?? process.env.ELECTRON_BUILDER_COMPRESSION_LEVEL ?? "7";
  for (const k of SIGNING_ENV) if (process.env[k]) {
    delete process.env[k];
    log(`${k} ignored: the app is never code-signed`);
  }
  await build({
    projectDir,
    win: ["nsis:x64"],
    publish: "never",
    config: installerConfig(o, {
      buildDir,
      electronDist,
      version: pkg.version ?? "0.0.0",
      author: pkg.author ?? o.productName,
      afterPack: (context) => {
        (0, import_node_fs4.rmSync)(import_node_path4.default.join(context.appOutDir, "resources", "default_app.asar"), { force: true });
        assertNoSecrets({ appOutDir: context.appOutDir, listAsar: (p) => listPackage(p, { isPack: false }), secretNames, secretValues });
      }
    })
  });
  for (const entry of (0, import_node_fs4.readdirSync)(release)) {
    const p = import_node_path4.default.join(release, entry);
    if (p === buildDir) continue;
    try {
      (0, import_node_fs4.rmSync)(p, { recursive: true, force: true });
    } catch {
      log(`Could not remove old build ${entry} (a file is still in use); delete it later.`);
    }
  }
  const setup = import_node_path4.default.join(buildDir, o.setupName);
  log(`Setup: ${setup} (${Math.round((0, import_node_fs4.statSync)(setup).size / 1024 / 1024)} MB)`);
  return { buildDir, setup, unpacked: import_node_path4.default.join(buildDir, "win-unpacked") };
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  DEFAULT_SECRET_NAMES,
  GOOGLE_API_KEY,
  GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET,
  MIN_7ZIP,
  SQUIRREL_STUB_VERSION,
  TOOLSETS,
  assertCleanWebBuild,
  assertElectronBuilder26,
  assertNoSecrets,
  assertSquirrelStubbed,
  atLeast,
  buildInstaller,
  collectFeed,
  feedPublishConfig,
  filesUnder,
  forbiddenValuesFrom,
  installerConfig,
  kitFolder,
  locate7zip,
  packageLeaks,
  parse7zipVersion,
  secretValuesFrom,
  versionedName,
  webBuildLeaks
});
