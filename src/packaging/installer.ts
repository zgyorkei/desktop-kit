import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertElectronBuilder26, feedPublishConfig, type UpdateFeedOptions } from './feed';
import { assertCleanWebBuild, assertNoSecrets, assertSquirrelStubbed, secretValuesFrom } from './guards';
import { locate7zip } from './sevenZip';

// The Windows installer (electron-builder NSIS): one click or assisted (InstallerOptions.installer), for the current
// user, no admin rights, never code-signed (the user's decision). electron-builder and @electron/asar are the app's
// own dev dependencies, loaded from its folder, so the kit carries neither. Each build gets its own folder; old ones are removed best-effort afterwards.

export interface InstallerOptions {
  /** The app's desktop package (its package.json gives the version and author, its node_modules electron-builder). */
  projectDir: string;
  productName: string;
  appId: string;
  /** The installer's fixed file name (a download link points at it), e.g. "SmakMal-Setup.exe". */
  setupName: string;
  /** The .ico for the app and the installer. */
  icon: string;
  /** The allow-list of the app's files; the secret names are always excluded too. */
  files?: string[];
  /** Kept outside app.asar: native modules, a library that reads its own files from disk. */
  asarUnpack?: string[];
  /** Copied beside app.asar (resources/<to>): the web build, a browser. */
  extraResources?: { from: string; to: string }[];
  /** File names that are never packaged. */
  secretNames: string[];
  /** The app's secret files (.env, oauth-client.json): their keys and client secrets are looked for in the package. */
  secretFiles?: string[];
  /** More values the package must not hold. */
  secretValues?: string[];
  /** The web build, checked before anything is built: it must not hold these values, any Google API key or client id. */
  web?: { dir: string; forbidden: string[]; hint?: string };
  /**
   * The installer's kind. 'oneClick' (the default): it installs without a page and starts the app. 'assisted': a
   * welcome page, the install mode (only for the current user unless run as an administrator), the install folder,
   * the progress and a finish page whose "Run <app>" box starts unticked: the app starts only if the user ticks it.
   */
  installer?: InstallerKind;
  /** Start with Windows (hidden) on a fresh install: desktop-kit's NSIS include. Off by default. */
  startWithWindows?: boolean;
  /** The app's own NSIS include, instead (it may !include desktop-kit's start-with-windows.nsh). */
  nsisInclude?: string;
  /**
   * The app updates itself from this feed (desktop-kit/update): the build writes <channel>.yml, the installer's
   * blockmap (differential downloads) and the app's app-update.yml; collectFeed gathers them for the upload.
   */
  update?: UpdateFeedOptions;
  /** Where the builds go; <projectDir>/release by default. */
  releaseDir?: string;
  /** 7-Zip's compression level, 7 by default (9 needs more memory than a busy machine has). */
  compressionLevel?: string;
  log?: (line: string) => void;
}

export type InstallerKind = 'oneClick' | 'assisted';
export const DEFAULT_SECRET_NAMES = ['.env', 'oauth-client.json', 'app-config.json', 'google-session.bin'];
export const TOOLSETS = { nsis: '1.2.1', winCodeSign: '1.1.0' } as const;

/** desktop-kit's own folders shipped in the package (the stub, the NSIS include). */
export function kitFolder(name: 'stubs' | 'installer'): string {
  // import.meta.url in the CommonJS build too (tsup's shims)
  const here = path.dirname(fileURLToPath(import.meta.url));
  // dist/packaging/ in the package; src/packaging/ in this repository's tests
  return path.resolve(here, '..', '..', name);
}

/** The electron-builder configuration. Pure: the build folder and the Electron dist folder are given. */
export function installerConfig(o: InstallerOptions, ctx: { buildDir: string; electronDist: string; version: string; author: string; afterPack?: (c: { appOutDir: string }) => Promise<void> | void }) {
  if (o.startWithWindows && o.nsisInclude) throw new Error('Give either startWithWindows or nsisInclude: an app\'s own include can !include desktop-kit\'s start-with-windows.nsh');
  const kind = o.installer ?? 'oneClick';
  if (kind !== 'oneClick' && kind !== 'assisted') throw new Error(`installer is 'oneClick' or 'assisted', not '${String(kind)}'`);
  const assisted = kind === 'assisted';
  // the assisted installer's welcome page and unticked "Run" box come from desktop-kit's include; an app's own include
  // can !include assisted.nsh for them
  const kitInclude = assisted ? (o.startWithWindows ? 'assisted-start-with-windows.nsh' : 'assisted.nsh') : o.startWithWindows ? 'start-with-windows.nsh' : undefined;
  const include = o.nsisInclude ?? (kitInclude ? path.join(kitFolder('installer'), kitInclude) : undefined);
  const names = [...new Set([...DEFAULT_SECRET_NAMES, ...o.secretNames])];
  return {
    appId: o.appId,
    productName: o.productName,
    executableName: o.productName,
    copyright: `Copyright (c) ${new Date().getFullYear()} ${ctx.author}`,
    directories: { output: ctx.buildDir },
    // the Electron installed for development, not a download
    electronDist: ctx.electronDist,
    // an allow-list: secrets and the dev setup are outside it, and named out besides
    files: [...(o.files ?? ['dist/**/*', 'package.json']), '!**/*.map', ...names.map((n) => `!**/${n}`)],
    // native modules ship as prebuilt N-API binaries: nothing to compile
    npmRebuild: false,
    asar: true,
    asarUnpack: o.asarUnpack ?? ['**/*.node'],
    extraResources: o.extraResources ?? [],
    toolsets: TOOLSETS,
    // never code-signed (the user's decision): no CSC_LINK, so electron-builder signs nothing
    win: { icon: o.icon, signtoolOptions: { signingHashAlgorithms: ['sha256'] } },
    nsis: {
      oneClick: !assisted,
      perMachine: false,
      // assisted: the current user's install unless an administrator runs it (no elevation asked), the folder chosen
      ...(assisted ? { allowElevation: false, allowToChangeInstallationDirectory: true } : {}),
      createDesktopShortcut: false,
      createStartMenuShortcut: true,
      shortcutName: o.productName,
      // one click: the app starts when setup ends; assisted: the finish page's "Run <app>" box (unticked, assisted.nsh)
      runAfterFinish: true,
      // the data folder (settings, sign-in) survives an uninstall, so a reinstall needs no new setup
      deleteAppDataOnUninstall: false,
      // a blockmap for differential updates only when the app updates itself (electron-builder's default, true)
      ...(o.update ? {} : { differentialPackage: false }),
      artifactName: o.setupName,
      uninstallDisplayName: o.productName,
      ...(include ? { include } : {}),
    },
    ...(o.update ? { publish: feedPublishConfig(o.update) } : {}),
    ...(ctx.afterPack ? { afterPack: ctx.afterPack } : {}),
  };
}

const SIGNING_ENV = ['CSC_LINK', 'CSC_KEY_PASSWORD', 'WIN_CSC_LINK', 'WIN_CSC_KEY_PASSWORD'];

/** Builds the installer: the guards, the installed 7-Zip, electron-builder, the secret check before the installer. */
export async function buildInstaller(o: InstallerOptions): Promise<{ buildDir: string; setup: string; unpacked: string }> {
  const log = o.log ?? ((l: string) => console.log(l));
  const projectDir = path.resolve(o.projectDir);
  const appRequire = createRequire(path.join(projectDir, 'package.json'));
  const pkg = JSON.parse(readFileSync(path.join(projectDir, 'package.json'), 'utf8')) as { version?: string; author?: string };

  assertSquirrelStubbed(projectDir);
  if (o.web) assertCleanWebBuild(o.web.dir, o.web.forbidden, o.web.hint);
  const sevenZip = locate7zip();
  log(`Using 7-Zip ${sevenZip.version} at ${sevenZip.exe}`);

  assertElectronBuilder26((appRequire('electron-builder/package.json') as { version: string }).version);
  const { build } = appRequire('electron-builder') as { build: (opts: Record<string, unknown>) => Promise<string[]> };
  const { listPackage } = appRequire('@electron/asar') as { listPackage: (p: string, o: { isPack: boolean }) => string[] };
  const electronDist = path.join(path.dirname(appRequire.resolve('electron/package.json')), 'dist');

  const release = path.resolve(o.releaseDir ?? path.join(projectDir, 'release'));
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const buildDir = path.join(release, `${pkg.version ?? '0.0.0'}-${stamp}`);
  const secretValues = [...secretValuesFrom(o.secretFiles ?? []), ...(o.secretValues ?? [])];
  const secretNames = [...new Set([...DEFAULT_SECRET_NAMES, ...o.secretNames])];

  process.env.ELECTRON_BUILDER_7ZIP_PATH = sevenZip.exe;
  process.env.ELECTRON_BUILDER_COMPRESSION_LEVEL = o.compressionLevel ?? process.env.ELECTRON_BUILDER_COMPRESSION_LEVEL ?? '7';
  for (const k of SIGNING_ENV) if (process.env[k]) { delete process.env[k]; log(`${k} ignored: the app is never code-signed`); }

  await build({
    projectDir,
    win: ['nsis:x64'],
    publish: 'never',
    config: installerConfig(o, {
      buildDir, electronDist, version: pkg.version ?? '0.0.0', author: pkg.author ?? o.productName,
      afterPack: (context) => {
        // Electron's placeholder app, copied in with electronDist; app.asar replaces it
        rmSync(path.join(context.appOutDir, 'resources', 'default_app.asar'), { force: true });
        assertNoSecrets({ appOutDir: context.appOutDir, listAsar: (p) => listPackage(p, { isPack: false }), secretNames, secretValues });
      },
    }),
  });

  // old builds, best-effort: a locked one is left for later
  for (const entry of readdirSync(release)) {
    const p = path.join(release, entry);
    if (p === buildDir) continue;
    try { rmSync(p, { recursive: true, force: true }); } catch { log(`Could not remove old build ${entry} (a file is still in use); delete it later.`); }
  }
  const setup = path.join(buildDir, o.setupName);
  log(`Setup: ${setup} (${Math.round(statSync(setup).size / 1024 / 1024)} MB)`);
  return { buildDir, setup, unpacked: path.join(buildDir, 'win-unpacked') };
}
