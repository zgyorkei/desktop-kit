// src/packaging/sevenZip.ts
import { execFileSync } from "child_process";
import { existsSync } from "fs";
import path from "path";
var MIN_7ZIP = [26, 3];
function parse7zipVersion(output) {
  const m = /7-Zip\b[^\n]*?\b(\d+)\.(\d+)\b/.exec(output);
  return m ? [Number(m[1]), Number(m[2])] : null;
}
var atLeast = (v, min = MIN_7ZIP) => v[0] > min[0] || v[0] === min[0] && v[1] >= min[1];
function locate7zip(o = {}) {
  const env = o.env ?? process.env;
  const exists = o.exists ?? existsSync;
  const run = o.run ?? ((exe2, args) => execFileSync(exe2, args, { encoding: "utf8", timeout: 15e3, windowsHide: true }));
  const candidates = [env.SEVENZIP_PATH, path.join(env.ProgramFiles || "C:\\Program Files", "7-Zip", "7z.exe")].filter((p) => !!p);
  const exe = candidates.find((p) => exists(p));
  if (!exe) {
    throw new Error("No installed 7-Zip found. electron-builder needs 7-Zip 26.03 or newer to compress the installer: install it to C:\\Program Files\\7-Zip (winget install 7zip.7zip) or point SEVENZIP_PATH at its 7z.exe.");
  }
  if (/[\\/]node_modules[\\/]/i.test(exe) || /^7za(\.exe)?$/i.test(path.basename(exe))) {
    throw new Error(`${exe} is a bundled 7-Zip; only the installed 7-Zip 26.03 or newer is used`);
  }
  const version = parse7zipVersion(run(exe, ["i"]));
  if (!version || !atLeast(version)) {
    throw new Error(`${exe} is 7-Zip ${version ? `${version[0]}.${String(version[1]).padStart(2, "0")}` : "(unknown version)"}; 26.03 or newer is required.`);
  }
  return { exe, version: `${version[0]}.${String(version[1]).padStart(2, "0")}` };
}

// src/packaging/guards.ts
import { existsSync as existsSync2, readdirSync, readFileSync, rmSync, statSync } from "fs";
import path2 from "path";
var GOOGLE_API_KEY = /AIza[0-9A-Za-z_-]{35}/;
var GOOGLE_CLIENT_ID = /[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com/;
var GOOGLE_CLIENT_SECRET = /GOCSPX-[0-9A-Za-z_-]+/;
function filesUnder(dir) {
  if (!existsSync2(dir)) return [];
  if (statSync(dir).isFile()) return [dir];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? filesUnder(path2.join(dir, e.name)) : [path2.join(dir, e.name)]);
}
function forbiddenValuesFrom(o) {
  const keys = o.keys ?? ["apiKey", "projectId", "appId"];
  const out = /* @__PURE__ */ new Set();
  for (const f of o.configFiles ?? []) {
    if (!existsSync2(f)) continue;
    let cfg;
    try {
      cfg = JSON.parse(readFileSync(f, "utf8"));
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
    const text = readFileSync(f).toString("latin1");
    return GOOGLE_API_KEY.test(text) || GOOGLE_CLIENT_ID.test(text) || values.some((v) => text.includes(v));
  });
}
function assertCleanWebBuild(dir, forbidden = [], hint = "Build it without the project built in.") {
  if (!existsSync2(path2.join(dir, "index.html"))) throw new Error(`${dir} holds no web build (no index.html).`);
  const baked = webBuildLeaks(dir, forbidden);
  if (baked.length) {
    throw new Error(`The web build contains a key, a Google client id or a project it must not carry (${baked.map((f) => path2.relative(dir, f)).join(", ")}). ${hint}`);
  }
}
function secretValuesFrom(files) {
  const out = /* @__PURE__ */ new Set();
  for (const f of files) {
    if (!existsSync2(f)) continue;
    const text = readFileSync(f, "utf8");
    for (const re of [GOOGLE_API_KEY, GOOGLE_CLIENT_SECRET]) for (const m of text.matchAll(new RegExp(re.source, "g"))) out.add(m[0]);
  }
  return [...out];
}
function packageLeaks(c) {
  const resources = path2.join(c.appOutDir, "resources");
  const asar = path2.join(resources, "app.asar");
  const named = (f) => c.secretNames.includes(path2.basename(f.replace(/\\/g, "/")));
  const inAsar = existsSync2(asar) ? c.listAsar(asar).filter(named).map((f) => `app.asar${f.startsWith("/") || f.startsWith("\\") ? "" : "/"}${f.replace(/\\/g, "/")}`) : [];
  const loose = filesUnder(resources).filter((f) => f !== asar && named(f)).map((f) => path2.relative(c.appOutDir, f).replace(/\\/g, "/"));
  const values = c.secretValues.filter((v) => v.length >= 8);
  const scanned = [asar, ...filesUnder(path2.join(resources, "app.asar.unpacked"))].filter((f) => existsSync2(f));
  const withValue = values.length ? scanned.filter((f) => {
    const t = readFileSync(f).toString("latin1");
    return values.some((v) => t.includes(v));
  }).map((f) => `${path2.relative(c.appOutDir, f).replace(/\\/g, "/")} (a secret value)`) : [];
  return [...inAsar, ...loose, ...withValue];
}
function assertNoSecrets(c) {
  const leaked = packageLeaks(c);
  if (!leaked.length) return;
  rmSync(c.appOutDir, { recursive: true, force: true });
  throw new Error(`Secrets found in the package (${leaked.join(", ")}); build discarded.`);
}
var SQUIRREL_STUB_VERSION = "0.0.0-stub";
function assertSquirrelStubbed(projectDir) {
  const p = path2.join(projectDir, "node_modules", "electron-winstaller", "package.json");
  if (!existsSync2(p)) return;
  const version = JSON.parse(readFileSync(p, "utf8")).version;
  if (version !== SQUIRREL_STUB_VERSION) {
    throw new Error(`electron-winstaller ${version ?? "(unknown)"} is installed: it vendors 7-Zip 16.04. Point the app's overrides at desktop-kit's stub (see desktop-kit's README, Packaging) and reinstall.`);
  }
}

// src/packaging/installer.ts
import { readdirSync as readdirSync2, readFileSync as readFileSync2, rmSync as rmSync2, statSync as statSync2 } from "fs";
import { createRequire } from "module";
import path4 from "path";
import { fileURLToPath } from "url";

// src/packaging/feed.ts
import crypto from "crypto";
import fs from "fs";
import path3 from "path";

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
var sha512Of = (file) => crypto.createHash("sha512").update(fs.readFileSync(file)).digest("base64");
function collectFeed(o) {
  const channel = o.channel ?? "latest";
  const buildDir = path3.resolve(o.buildDir);
  const outDir = path3.resolve(o.outDir);
  if (outDir.toLowerCase() === buildDir.toLowerCase()) throw new Error("collectFeed: outDir must not be the build folder");
  const ymlPath = path3.join(buildDir, `${channel}.yml`);
  if (!fs.existsSync(ymlPath)) throw new Error(`collectFeed: no ${channel}.yml in ${buildDir}; was the installer built with InstallerOptions.update?`);
  const lines = fs.readFileSync(ymlPath, "utf8").replace(/\r\n/g, "\n").split("\n");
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
  fs.mkdirSync(outDir, { recursive: true });
  const renamed = /* @__PURE__ */ new Map();
  const files = [];
  for (const e of entries) {
    const src = path3.join(buildDir, e.url);
    if (path3.dirname(src) !== buildDir || !fs.existsSync(src)) throw new Error(`collectFeed: ${e.url}, named in ${channel}.yml, is not in ${buildDir}`);
    const size = fs.statSync(src).size;
    const sha512 = sha512Of(src);
    if (e.sha512 !== sha512 || e.size !== void 0 && e.size !== size) throw new Error(`collectFeed: ${e.url} does not match ${channel}.yml (sha512 or size): rebuild`);
    const name = versionedName(e.url, version);
    renamed.set(e.url, name);
    fs.copyFileSync(src, path3.join(outDir, name));
    files.push({ name, size, sha512 });
    if (fs.existsSync(`${src}.blockmap`)) {
      fs.copyFileSync(`${src}.blockmap`, path3.join(outDir, `${name}.blockmap`));
      const b = path3.join(outDir, `${name}.blockmap`);
      files.push({ name: `${name}.blockmap`, size: fs.statSync(b).size, sha512: sha512Of(b) });
    }
  }
  const yml = lines.map((line) => {
    const m = /^(\s*-?\s*(?:url|path):\s*)(.+)$/.exec(line);
    const to = m ? renamed.get(unquote(m[2])) : void 0;
    return m && to ? `${m[1]}${to}` : line;
  }).join("\n");
  fs.writeFileSync(path3.join(outDir, `${channel}.yml`), yml);
  files.unshift({ name: `${channel}.yml`, size: Buffer.byteLength(yml), sha512: crypto.createHash("sha512").update(yml).digest("base64") });
  return { version, yml, files };
}

// src/packaging/installer.ts
var DEFAULT_SECRET_NAMES = [".env", "oauth-client.json", "app-config.json", "google-session.bin"];
var TOOLSETS = { nsis: "1.2.1", winCodeSign: "1.1.0" };
function kitFolder(name) {
  const here = path4.dirname(fileURLToPath(import.meta.url));
  return path4.resolve(here, "..", "..", name);
}
function installerConfig(o, ctx) {
  if (o.startWithWindows && o.nsisInclude) throw new Error("Give either startWithWindows or nsisInclude: an app's own include can !include desktop-kit's start-with-windows.nsh");
  const kind = o.installer ?? "oneClick";
  if (kind !== "oneClick" && kind !== "assisted") throw new Error(`installer is 'oneClick' or 'assisted', not '${String(kind)}'`);
  const assisted = kind === "assisted";
  const kitInclude = assisted ? o.startWithWindows ? "assisted-start-with-windows.nsh" : "assisted.nsh" : o.startWithWindows ? "start-with-windows.nsh" : void 0;
  const include = o.nsisInclude ?? (kitInclude ? path4.join(kitFolder("installer"), kitInclude) : void 0);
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
  const projectDir = path4.resolve(o.projectDir);
  const appRequire = createRequire(path4.join(projectDir, "package.json"));
  const pkg = JSON.parse(readFileSync2(path4.join(projectDir, "package.json"), "utf8"));
  assertSquirrelStubbed(projectDir);
  if (o.web) assertCleanWebBuild(o.web.dir, o.web.forbidden, o.web.hint);
  const sevenZip = locate7zip();
  log(`Using 7-Zip ${sevenZip.version} at ${sevenZip.exe}`);
  assertElectronBuilder26(appRequire("electron-builder/package.json").version);
  const { build } = appRequire("electron-builder");
  const { listPackage } = appRequire("@electron/asar");
  const electronDist = path4.join(path4.dirname(appRequire.resolve("electron/package.json")), "dist");
  const release = path4.resolve(o.releaseDir ?? path4.join(projectDir, "release"));
  const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  const buildDir = path4.join(release, `${pkg.version ?? "0.0.0"}-${stamp}`);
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
        rmSync2(path4.join(context.appOutDir, "resources", "default_app.asar"), { force: true });
        assertNoSecrets({ appOutDir: context.appOutDir, listAsar: (p) => listPackage(p, { isPack: false }), secretNames, secretValues });
      }
    })
  });
  for (const entry of readdirSync2(release)) {
    const p = path4.join(release, entry);
    if (p === buildDir) continue;
    try {
      rmSync2(p, { recursive: true, force: true });
    } catch {
      log(`Could not remove old build ${entry} (a file is still in use); delete it later.`);
    }
  }
  const setup = path4.join(buildDir, o.setupName);
  log(`Setup: ${setup} (${Math.round(statSync2(setup).size / 1024 / 1024)} MB)`);
  return { buildDir, setup, unpacked: path4.join(buildDir, "win-unpacked") };
}
export {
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
};
