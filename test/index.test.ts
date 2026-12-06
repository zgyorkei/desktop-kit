import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// The package as an app gets it: by its name, through the export map, from the
// built files (npm test builds first), each in a plain Node child.
const node = (args: string[]): string => execFileSync(process.execPath, args, { cwd: root, encoding: 'utf8' }).trim();

// each test starts plain Node children; on a busy machine that takes longer than vitest's 5 s default
describe('the built package', { timeout: 60_000 }, () => {
  it('ships ESM and CommonJS builds with their types, for each part', () => {
    for (const part of ['store/', 'drive/', 'drive/desktop/', 'sync/', 'sync/jobs/', 'sync/migrate/', 'sync/desktop/', 'scraper/', 'service/']) {
      for (const f of ['index.js', 'index.cjs', 'index.d.ts', 'index.d.cts']) expect(existsSync(path.join(root, 'dist', `${part}${f}`)), `${part}${f}`).toBe(true);
    }
  });

  it('resolves desktop-kit/store, desktop-kit/drive and desktop-kit/drive/desktop by their names from CommonJS and ESM', () => {
    const cjs = "const s = require('desktop-kit/store'); const d = require('desktop-kit/drive'); const w = require('desktop-kit/drive/desktop');";
    const esm = "const s = await import('desktop-kit/store'); const d = await import('desktop-kit/drive'); const w = await import('desktop-kit/drive/desktop');";
    const probe = 'console.log(typeof s.AccountStore, typeof s.writeFileAtomic, typeof d.createDriveClient, d.SNAPSHOT_FILE, typeof w.DriveWorker, typeof w.Inbox)';
    const want = 'function function function snapshot.json.gz function function';
    expect(node(['-e', `${cjs} ${probe}`])).toBe(want);
    expect(node(['--input-type=module', '-e', `${esm} ${probe}`])).toBe(want);
  });

  it('resolves the sync parts by their names from CommonJS and ESM, and their built files never load Firebase', () => {
    const cjs = "const s = require('desktop-kit/sync'); const j = require('desktop-kit/sync/jobs'); const m = require('desktop-kit/sync/migrate'); const d = require('desktop-kit/sync/desktop');";
    const esm = "const s = await import('desktop-kit/sync'); const j = await import('desktop-kit/sync/jobs'); const m = await import('desktop-kit/sync/migrate'); const d = await import('desktop-kit/sync/desktop');";
    const probe = 'console.log(typeof s.openFirestore, typeof s.BackupFeed, typeof j.createJobs, typeof m.migrateOnce, typeof d.BackupWriter, typeof d.massDrop)';
    const want = 'function function function function function function';
    expect(node(['-e', `${cjs} ${probe}`])).toBe(want);
    expect(node(['--input-type=module', '-e', `${esm} ${probe}`])).toBe(want);
    // The app passes its own firebase/firestore: the built sync parts never load one.
    for (const part of ['sync/', 'sync/jobs/', 'sync/migrate/', 'sync/desktop/']) {
      for (const f of ['index.js', 'index.cjs']) expect(readFileSync(path.join(root, 'dist', `${part}${f}`), 'utf8'), `${part}${f}`).not.toMatch(/(from|require\()\s*['"]firebase/);
    }
  });

  it('resolves desktop-kit/scraper by its name from CommonJS and ESM, and loads playwright-core only on a launch', () => {
    const probe = 'console.log(typeof s.Scraper, typeof s.stageBundledChromium, s.DEFAULT_PLAN.default.join(","))';
    const want = 'function function chrome,msedge,bundled';
    expect(node(['-e', `const s = require('desktop-kit/scraper'); ${probe}; console.log(Object.keys(require.cache).some((k) => k.includes('playwright-core')))`])).toBe(`${want}\nfalse`);
    expect(node(['--input-type=module', '-e', `const s = await import('desktop-kit/scraper'); ${probe}`])).toBe(want);
    for (const f of ['index.js', 'index.cjs']) expect(readFileSync(path.join(root, 'dist', 'scraper', f), 'utf8'), f).not.toMatch(/^(import .* from|.*= require\()\s*['"]playwright-core/m);
  });

  it('resolves desktop-kit/service by its name from CommonJS and ESM, and its CLI runs from the bin script with plain node', () => {
    const probe = 'console.log(typeof s.startServiceHost, typeof s.defineService, s.LOOPBACK, s.DEFAULT_PORT, typeof s.startServiceBackup, typeof s.readCopyRest)';
    const want = 'function function 127.0.0.1 47380 function function';
    expect(node(['-e', `const s = require('desktop-kit/service'); ${probe}`])).toBe(want);
    expect(node(['--input-type=module', '-e', `const s = await import('desktop-kit/service'); ${probe}`])).toBe(want);
    const home = mkdtempSync(path.join(os.tmpdir(), 'dk-service-bin-'));
    try {
      const where = execFileSync(process.execPath, [path.join(root, 'bin', 'desktop-kit-service.mjs'), 'where'], {
        cwd: root, encoding: 'utf8', env: { ...process.env, DESKTOP_KIT_SERVICE_HOME: home },
      }).trim();
      expect(where).toBe(home);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
    // the service's scrapers go through desktop-kit/scraper: its built files load no Playwright and attach to no browser
    for (const f of ['index.js', 'index.cjs', 'cli.js', 'cli.cjs']) {
      const text = readFileSync(path.join(root, 'dist', 'service', f), 'utf8');
      expect(text, f).not.toMatch(/(from\s*|require\(\s*|import\(\s*)['"]playwright(-core)?['"]/);
      expect(text, f).not.toMatch(/connectOverCDP|remote-debugging|_electron/);
      // the backup reads Firestore over REST with plain node: no SDK, no Electron
      expect(text, f).not.toMatch(/(from\s*|require\(\s*|import\(\s*)['"](firebase|electron)/);
    }
  });
});
