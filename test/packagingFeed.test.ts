import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assertElectronBuilder26, collectFeed, feedPublishConfig, installerConfig, versionedName } from '../src/packaging/index.ts';

// APPS.UPDATE: the build's side of the update feed. No installer is built here: a build folder is laid out as
// electron-builder 26 leaves it (latest.yml, the installer, its blockmap).
const base = { projectDir: 'C:/apps/demo/desktop', productName: 'Demo', appId: 'com.example.demo', setupName: 'Demo-Setup.exe', icon: 'C:/apps/demo/desktop/dist/icon.ico', secretNames: [] };
const ctx = { buildDir: 'C:/apps/demo/desktop/release/1.0.0-x', electronDist: 'C:/apps/demo/desktop/node_modules/electron/dist', version: '1.0.0', author: 'someone' };

describe('the installer with an update feed', () => {
  it('writes the feed into the build (publish, never uploaded) and keeps the blockmap; without one, nothing changes', () => {
    const withFeed = installerConfig({ ...base, update: { url: 'https://demo.example/api/updates/', channel: 'beta' } }, ctx);
    expect(withFeed.publish).toEqual([{ provider: 'generic', url: 'https://demo.example/api/updates', channel: 'beta', useMultipleRangeRequest: false }]);
    expect(withFeed.nsis).not.toHaveProperty('differentialPackage');
    const plain = installerConfig(base, ctx);
    expect(plain).not.toHaveProperty('publish');
    expect(plain.nsis.differentialPackage).toBe(false);
    expect(feedPublishConfig({ url: 'https://demo.example/api/updates' })).toEqual([{ provider: 'generic', url: 'https://demo.example/api/updates', useMultipleRangeRequest: false }]);
  });

  it('builds with electron-builder 26 only (27 drops the installed 7-Zip)', () => {
    expect(() => assertElectronBuilder26('26.18.0')).not.toThrow();
    for (const v of ['27.0.0-alpha.14', '27.1.0', '25.1.8', 'next']) expect(() => assertElectronBuilder26(v), v).toThrow(/electron-builder 26 only.*ELECTRON_BUILDER_7ZIP_PATH/);
  });

  it('names a feed file with its version, so the updater finds the previous version beside it', () => {
    expect(versionedName('SmakMal-Setup.exe', '0.2.0')).toBe('SmakMal-Setup-0.2.0.exe');
    expect(versionedName('Brick Tracker Setup.exe', '0.3.0-beta.1')).toBe('Brick-Tracker-Setup-0.3.0-beta.1.exe');
    expect(versionedName('Demo-Setup-1.4.0.exe', '1.4.0')).toBe('Demo-Setup-1.4.0.exe');
    expect(versionedName('Demo.dmg', '2.0.0')).toBe('Demo-2.0.0.dmg');
    expect(() => versionedName('a/b.exe', '1.0.0')).toThrow(/cannot be a feed file name/);
  });
});

describe('collectFeed', () => {
  let dir: string;
  let build: string;
  let out: string;
  const installer = crypto.randomBytes(4096);
  const sha = (b: Buffer | string) => crypto.createHash('sha512').update(b).digest('base64');
  const yml = (s = sha(installer), size = installer.length) =>
    `version: 0.2.0\r\nfiles:\r\n  - url: SmakMal-Setup.exe\r\n    sha512: ${s}\r\n    size: ${size}\r\n    blockMapSize: 512\r\npath: SmakMal-Setup.exe\r\nsha512: ${s}\r\nreleaseDate: '2026-11-16T12:00:00.000Z'\r\n`;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dk-feed-'));
    build = path.join(dir, 'release', '0.2.0-20261116-120000');
    out = path.join(dir, 'feed');
    fs.mkdirSync(build, { recursive: true });
    fs.writeFileSync(path.join(build, 'SmakMal-Setup.exe'), installer);
    fs.writeFileSync(path.join(build, 'SmakMal-Setup.exe.blockmap'), 'blockmap');
    fs.writeFileSync(path.join(build, 'latest.yml'), yml());
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('copies the yml, the installer and its blockmap under versioned names, the yml rewritten to match and checked', () => {
    const r = collectFeed({ buildDir: build, outDir: out });
    expect(r.version).toBe('0.2.0');
    expect(fs.readdirSync(out).sort()).toEqual(['SmakMal-Setup-0.2.0.exe', 'SmakMal-Setup-0.2.0.exe.blockmap', 'latest.yml']);
    expect(fs.readFileSync(path.join(out, 'SmakMal-Setup-0.2.0.exe')).equals(installer)).toBe(true);
    const written = fs.readFileSync(path.join(out, 'latest.yml'), 'utf8');
    expect(written).toBe(r.yml);
    expect(written).toContain('  - url: SmakMal-Setup-0.2.0.exe\n');
    expect(written).toContain('\npath: SmakMal-Setup-0.2.0.exe\n');
    expect(written).not.toMatch(/SmakMal-Setup\.exe/);
    expect(written).toContain(`sha512: ${sha(installer)}`);
    expect(r.files.map((f) => f.name)).toEqual(['latest.yml', 'SmakMal-Setup-0.2.0.exe', 'SmakMal-Setup-0.2.0.exe.blockmap']);
    expect(r.files[1]).toEqual({ name: 'SmakMal-Setup-0.2.0.exe', size: installer.length, sha512: sha(installer) });
  });

  it('refuses an installer that does not match its yml, a missing one, a build without a feed, and the build folder as the output', () => {
    fs.writeFileSync(path.join(build, 'latest.yml'), yml(sha('other')));
    expect(() => collectFeed({ buildDir: build, outDir: out })).toThrow(/does not match latest\.yml .*rebuild/);
    fs.writeFileSync(path.join(build, 'latest.yml'), yml(sha(installer), 1));
    expect(() => collectFeed({ buildDir: build, outDir: out })).toThrow(/does not match/);
    fs.writeFileSync(path.join(build, 'latest.yml'), yml().replace(/SmakMal-Setup\.exe/g, 'Gone.exe'));
    expect(() => collectFeed({ buildDir: build, outDir: out })).toThrow(/Gone\.exe, named in latest\.yml, is not in/);
    fs.rmSync(path.join(build, 'latest.yml'));
    expect(() => collectFeed({ buildDir: build, outDir: out })).toThrow(/no latest\.yml .*InstallerOptions\.update/);
    expect(() => collectFeed({ buildDir: build, outDir: build })).toThrow(/must not be the build folder/);
  });
});
