import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { inElectron } from '../src/index.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// The package as an app gets it: by its name, through the export map, from the
// built files (npm test builds first). A plain Node child, so its versions hold
// no electron.
const node = (args: string[]): string => execFileSync(process.execPath, args, { cwd: root, encoding: 'utf8' }).trim();

describe('inElectron', () => {
  it('is false in plain Node and true when the versions name Electron', () => {
    expect(inElectron()).toBe(false);
    expect(inElectron({ node: '22.0.0' })).toBe(false);
    expect(inElectron({ node: '22.0.0', electron: '' })).toBe(false);
    expect(inElectron({ node: '22.0.0', electron: '45.0.0' })).toBe(true);
    expect(inElectron(undefined)).toBe(false);
  });
});

describe('the built package', () => {
  it('ships ESM and CommonJS builds with their types, for each part', () => {
    for (const part of ['', 'google-signin/', 'shell/']) {
      for (const f of ['index.js', 'index.cjs', 'index.d.ts', 'index.d.cts']) expect(existsSync(path.join(root, 'dist', `${part}${f}`)), `${part}${f}`).toBe(true);
    }
  });

  it('resolves desktop-kit/shell by its name from CommonJS and ESM, in plain Node (no Electron)', () => {
    expect(node(['-e', "const s = require('desktop-kit/shell'); console.log(typeof s.startLocalServer, typeof s.createMainWindow)"])).toBe('function function');
    expect(node(['--input-type=module', '-e', "const s = await import('desktop-kit/shell'); console.log(typeof s.startLocalServer, typeof s.createMainWindow)"])).toBe('function function');
  });

  it('resolves desktop-kit/google-signin by its name from CommonJS and ESM', () => {
    expect(node(['-e', "const g = require('desktop-kit/google-signin'); console.log(typeof g.googleSignIn, typeof g.GoogleSession)"])).toBe('function function');
    expect(node(['--input-type=module', '-e', "const g = await import('desktop-kit/google-signin'); console.log(typeof g.googleSignIn, typeof g.GoogleSession)"])).toBe('function function');
  });

  it('resolves by its name from CommonJS', () => {
    expect(node(['-e', "const k = require('desktop-kit'); console.log(typeof k.inElectron, k.inElectron())"])).toBe('function false');
  });

  it('resolves by its name from ESM', () => {
    expect(node(['--input-type=module', '-e', "const k = await import('desktop-kit'); console.log(typeof k.inElectron, k.inElectron())"])).toBe('function false');
  });
});
