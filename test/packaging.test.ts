import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SQUIRREL_STUB_VERSION,
  TOOLSETS,
  assertCleanWebBuild,
  assertNoSecrets,
  assertSquirrelStubbed,
  forbiddenValuesFrom,
  installerConfig,
  kitFolder,
  locate7zip,
  parse7zipVersion,
  secretValuesFrom,
} from '../src/packaging/index.ts';

// DK.PACKAGING: no real installer is built here (the apps do, in their items). The 7-Zip check runs on a fake
// `7z i`; both guards run on fixture folders.
let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dk-pack-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });
const write = (rel: string, text: string) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };

const KEY = `AIza${'A'.repeat(35)}`;
const CLIENT_SECRET = 'GOCSPX-abcdefghijklmnopqrstuv';
const v7z = (v: string) => `\r\n7-Zip ${v} (x64) : Copyright (c) 1999-2026 Igor Pavlov : 2026-03-01\r\n\r\nLibs:\r\n`;

describe('the installed 7-Zip', () => {
  it('reads the version 7z.exe prints', () => {
    expect(parse7zipVersion(v7z('26.03'))).toEqual([26, 3]);
    expect(parse7zipVersion('7-Zip (a) 24.09 (x64) : Copyright')).toEqual([24, 9]);
    expect(parse7zipVersion('7-Zip [64] 16.04 : Copyright (c) 1999-2016')).toEqual([16, 4]);
    expect(parse7zipVersion('nothing useful')).toBeNull();
  });

  it('takes SEVENZIP_PATH, else C:\\Program Files\\7-Zip\\7z.exe, and hands its version back', () => {
    const run = vi.fn(() => v7z('26.03'));
    expect(locate7zip({ env: { SEVENZIP_PATH: 'D:\\tools\\7z.exe', ProgramFiles: 'C:\\Program Files' }, exists: () => true, run })).toEqual({ exe: 'D:\\tools\\7z.exe', version: '26.03' });
    expect(run).toHaveBeenCalledWith('D:\\tools\\7z.exe', ['i']);
    const pf = path.join('C:\\Program Files', '7-Zip', '7z.exe');
    expect(locate7zip({ env: { ProgramFiles: 'C:\\Program Files' }, exists: (p) => p === pf, run: () => v7z('27.00') })).toEqual({ exe: pf, version: '27.00' });
  });

  it('refuses one below 26.03, one it cannot read, a bundled 7za.exe, and none at all', () => {
    const env = { ProgramFiles: 'C:\\Program Files' };
    expect(() => locate7zip({ env, exists: () => true, run: () => v7z('24.09') })).toThrow(/is 7-Zip 24\.09; 26\.03 or newer is required/);
    expect(() => locate7zip({ env, exists: () => true, run: () => v7z('26.02') })).toThrow(/26\.02; 26\.03 or newer/);
    expect(() => locate7zip({ env, exists: () => true, run: () => 'garbage' })).toThrow(/\(unknown version\)/);
    const never = vi.fn(() => v7z('26.03'));
    expect(() => locate7zip({ env: { SEVENZIP_PATH: 'C:\\app\\node_modules\\7zip-bin\\win\\x64\\7za.exe' }, exists: () => true, run: never })).toThrow(/is a bundled 7-Zip/);
    expect(() => locate7zip({ env: { SEVENZIP_PATH: 'D:\\x\\7za.exe' }, exists: () => true, run: never })).toThrow(/is a bundled 7-Zip/);
    expect(never).not.toHaveBeenCalled();
    expect(() => locate7zip({ env, exists: () => false, run: never })).toThrow(/No installed 7-Zip found/);
  });
});

describe('the web build guard', () => {
  const web = () => path.join(dir, 'web');

  it('passes a clean build', () => {
    write('web/index.html', '<!doctype html>');
    write('web/assets/app.js', 'const x = 1;');
    expect(() => assertCleanWebBuild(web(), ['my-project-123'])).not.toThrow();
  });

  it('finds a Google API key, a Google client id and a project it must not carry, in any file', () => {
    write('web/index.html', '<!doctype html>');
    write('web/assets/a.js', `firebase({apiKey:"${KEY}"})`);
    write('web/assets/deep/b.js', 'clientId:"1234567-abc123def.apps.googleusercontent.com"');
    write('web/assets/c.js', 'projectId:"my-project-123"');
    write('web/assets/clean.js', 'ok');
    let msg = '';
    try { assertCleanWebBuild(web(), ['my-project-123'], 'Use npm run build:desktop.'); } catch (e) { msg = (e as Error).message; }
    expect(msg).toContain(path.join('assets', 'a.js'));
    expect(msg).toContain(path.join('assets', 'deep', 'b.js'));
    expect(msg).toContain(path.join('assets', 'c.js'));
    expect(msg).not.toContain('clean.js');
    expect(msg).toMatch(/Use npm run build:desktop\.$/);
    expect(() => assertCleanWebBuild(path.join(dir, 'nothing'))).toThrow(/holds no web build/);
  });

  it('reads the forbidden values from the builder\'s config files and environment', () => {
    const a = write('firebase-applet-config.json', JSON.stringify({ apiKey: KEY, projectId: 'proj-a', appId: '1:2:web:3', other: 'x' }));
    const b = write('app-config.json', JSON.stringify({ firebase: { projectId: 'proj-b' } }));
    const broken = write('broken.json', '{not json');
    expect(forbiddenValuesFrom({ configFiles: [a, b, broken, path.join(dir, 'missing.json')], envNames: ['VITE_FIREBASE_PROJECT_ID', 'UNSET'], env: { VITE_FIREBASE_PROJECT_ID: 'proj-env' } }).sort())
      .toEqual([KEY, '1:2:web:3', 'proj-a', 'proj-b', 'proj-env'].sort());
  });
});

describe('the package guard', () => {
  const app = () => path.join(dir, 'release', 'win-unpacked');
  const asar = (text: string) => write('release/win-unpacked/resources/app.asar', text);
  const check = (listing: string[], values: string[] = []) => () => assertNoSecrets({ appOutDir: app(), listAsar: () => listing, secretNames: ['.env', 'oauth-client.json', 'app-config.json', 'google-session.bin'], secretValues: values });

  it('passes a clean package', () => {
    asar('main code');
    write('release/win-unpacked/resources/web/index.html', 'page');
    expect(check(['/dist/main.cjs', '/package.json'], [CLIENT_SECRET])).not.toThrow();
    expect(fs.existsSync(app())).toBe(true);
  });

  it('a secret file inside app.asar or beside it fails the build and discards it', () => {
    asar('main code');
    expect(check(['/dist/main.cjs', '/dist/oauth-client.json'])).toThrow(/Secrets found in the package \(app\.asar\/dist\/oauth-client\.json\); build discarded\./);
    expect(fs.existsSync(app())).toBe(false);

    asar('main code');
    write('release/win-unpacked/resources/web/.env', 'KEY=1');
    expect(check(['/dist/main.cjs'])).toThrow(/resources\/web\/\.env/);
    expect(fs.existsSync(app())).toBe(false);
  });

  it('a secret value from the app\'s secret files, in app.asar or an unpacked file, fails the build and discards it', () => {
    const env = write('desktop/.env', `GEMINI_API_KEY=${KEY}\nOTHER=1\n`);
    const client = write('desktop/oauth-client.json', JSON.stringify({ installed: { client_id: '1-x.apps.googleusercontent.com', client_secret: CLIENT_SECRET } }));
    const values = secretValuesFrom([env, client, path.join(dir, 'desktop', 'missing')]);
    expect(values.sort()).toEqual([KEY, CLIENT_SECRET].sort());

    asar(`bundle ... ${CLIENT_SECRET} ...`);
    expect(check(['/dist/main.cjs'], values)).toThrow(/resources\/app\.asar \(a secret value\)/);
    expect(fs.existsSync(app())).toBe(false);

    asar('clean');
    write('release/win-unpacked/resources/app.asar.unpacked/native/addon.node', `\0\0${KEY}\0`);
    expect(check(['/dist/main.cjs'], values)).toThrow(/app\.asar\.unpacked\/native\/addon\.node \(a secret value\)/);
  });
});

describe('the Squirrel stub', () => {
  it('ships as a folder an app\'s overrides point at; it throws if anything loads it', () => {
    const stub = path.join(kitFolder('stubs'), 'electron-winstaller');
    expect(JSON.parse(fs.readFileSync(path.join(stub, 'package.json'), 'utf8'))).toMatchObject({ name: 'electron-winstaller', version: SQUIRREL_STUB_VERSION, main: 'index.js' });
    expect(() => createRequire(path.join(stub, 'package.json'))('./index.js')).toThrow(/electron-winstaller is stubbed out/);
  });

  it('the build refuses an app whose node_modules hold the real electron-winstaller', () => {
    const proj = path.join(dir, 'app');
    fs.mkdirSync(proj);
    expect(() => assertSquirrelStubbed(proj)).not.toThrow();
    write('app/node_modules/electron-winstaller/package.json', JSON.stringify({ name: 'electron-winstaller', version: SQUIRREL_STUB_VERSION }));
    expect(() => assertSquirrelStubbed(proj)).not.toThrow();
    write('app/node_modules/electron-winstaller/package.json', JSON.stringify({ name: 'electron-winstaller', version: '5.4.0' }));
    expect(() => assertSquirrelStubbed(proj)).toThrow(/electron-winstaller 5\.4\.0 is installed: it vendors 7-Zip 16\.04/);
  });
});

describe('the electron-builder configuration', () => {
  const base = { projectDir: 'C:/apps/demo/desktop', productName: 'Demo', appId: 'com.example.demo', setupName: 'Demo-Setup.exe', icon: 'C:/apps/demo/desktop/dist/icon.ico', secretNames: ['token.json'] };
  const ctx = { buildDir: 'C:/apps/demo/desktop/release/1.0.0-x', electronDist: 'C:/apps/demo/desktop/node_modules/electron/dist', version: '1.0.0', author: 'someone' };

  it('is one click, per user, no admin, never signed, its files an allow-list with every secret named out', () => {
    const c = installerConfig({ ...base, extraResources: [{ from: 'C:/web', to: 'web' }], asarUnpack: ['**/*.node', 'node_modules/playwright-core/**/*'] }, ctx);
    expect(c.files).toEqual(['dist/**/*', 'package.json', '!**/*.map', '!**/.env', '!**/oauth-client.json', '!**/app-config.json', '!**/google-session.bin', '!**/token.json']);
    expect(c.nsis).toMatchObject({ oneClick: true, perMachine: false, artifactName: 'Demo-Setup.exe', deleteAppDataOnUninstall: false, differentialPackage: false, shortcutName: 'Demo' });
    expect(c.nsis).not.toHaveProperty('include');
    expect(c).toMatchObject({ appId: 'com.example.demo', productName: 'Demo', executableName: 'Demo', electronDist: ctx.electronDist, npmRebuild: false, asar: true, toolsets: TOOLSETS, directories: { output: ctx.buildDir } });
    expect(TOOLSETS).toEqual({ nsis: '1.2.1', winCodeSign: '1.1.0' });
    expect(c.extraResources).toEqual([{ from: 'C:/web', to: 'web' }]);
    expect(c.win).toEqual({ icon: base.icon, signtoolOptions: { signingHashAlgorithms: ['sha256'] } });
    expect(JSON.stringify(c)).not.toMatch(/certificate|cscLink/i);
  });

  it('starts with Windows only when asked, through desktop-kit\'s NSIS include, or the app\'s own', () => {
    const include = installerConfig({ ...base, startWithWindows: true }, ctx).nsis.include!;
    expect(include).toBe(path.join(kitFolder('installer'), 'start-with-windows.nsh'));
    expect(fs.readFileSync(include, 'utf8')).toContain('"electron.app.${PRODUCT_NAME}"');
    expect(installerConfig({ ...base, nsisInclude: 'C:/apps/demo/installer.nsh' }, ctx).nsis.include).toBe('C:/apps/demo/installer.nsh');
    expect(() => installerConfig({ ...base, startWithWindows: true, nsisInclude: 'x.nsh' }, ctx)).toThrow(/either startWithWindows or nsisInclude/);
  });

  // DK.INSTALLER-ASSIST (the user, 2026-11-10, of SmakMal's installer: 'it just completes without any notice then auto
  // launches'): an assisted installer as an option; one click stays the default, so the apps built on it do not change.
  it('stays one click by default, and with installer: oneClick', () => {
    for (const c of [installerConfig(base, ctx), installerConfig({ ...base, installer: 'oneClick' }, ctx)]) {
      expect(c.nsis).toMatchObject({ oneClick: true, perMachine: false, runAfterFinish: true, createDesktopShortcut: false, createStartMenuShortcut: true });
      expect(c.nsis).not.toHaveProperty('allowToChangeInstallationDirectory');
      expect(c.nsis).not.toHaveProperty('allowElevation');
      expect(c.nsis).not.toHaveProperty('include');
    }
  });

  it('is assisted when asked: the pages, the current user\'s install, a finish page whose Run box starts unticked', () => {
    const c = installerConfig({ ...base, installer: 'assisted' }, ctx);
    expect(c.nsis).toMatchObject({
      oneClick: false, perMachine: false, allowElevation: false, allowToChangeInstallationDirectory: true, runAfterFinish: true,
      createDesktopShortcut: false, createStartMenuShortcut: true, shortcutName: 'Demo', deleteAppDataOnUninstall: false, artifactName: 'Demo-Setup.exe',
    });
    expect(c.nsis.include).toBe(path.join(kitFolder('installer'), 'assisted.nsh'));
    const nsh = fs.readFileSync(c.nsis.include!, 'utf8');
    expect(nsh).toMatch(/!macro customWelcomePage\s+!insertmacro MUI_PAGE_WELCOME\s+!macroend/);
    expect(nsh).toMatch(/!ifndef BUILD_UNINSTALLER\s+;[^\n]*\n\s+!define MUI_FINISHPAGE_RUN_NOTCHECKED\s+!endif/);
    expect(nsh).not.toMatch(/[\u2013\u2014]/);
  });

  it('takes both of the kit\'s includes for an assisted installer that starts with Windows, and an app\'s own as given', () => {
    const include = installerConfig({ ...base, installer: 'assisted', startWithWindows: true }, ctx).nsis.include!;
    expect(include).toBe(path.join(kitFolder('installer'), 'assisted-start-with-windows.nsh'));
    const nsh = fs.readFileSync(include, 'utf8');
    expect(nsh).toContain('!include "${__FILEDIR__}\\assisted.nsh"');
    expect(nsh).toContain('!include "${__FILEDIR__}\\start-with-windows.nsh"');
    for (const f of ['assisted.nsh', 'start-with-windows.nsh']) expect(fs.existsSync(path.join(kitFolder('installer'), f))).toBe(true);
    expect(installerConfig({ ...base, installer: 'assisted', nsisInclude: 'C:/apps/demo/installer.nsh' }, ctx).nsis.include).toBe('C:/apps/demo/installer.nsh');
    expect(() => installerConfig({ ...base, installer: 'silent' as never }, ctx)).toThrow(/installer is 'oneClick' or 'assisted'/);
  });
});
