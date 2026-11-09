import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

// electron-builder compresses the installer's payload with 7-Zip and would otherwise use or download its own old
// copy. Only the installed 7-Zip 26.03 or newer passes the build machine's security check, so it is found here,
// version-checked, and handed over as ELECTRON_BUILDER_7ZIP_PATH: never the 7zip-bin package's 7za.exe, never a copy
// inside node_modules.

export const MIN_7ZIP: readonly [number, number] = [26, 3];

/** The version 7z.exe prints ("7-Zip 26.03 (x64) : ...", "7-Zip [64] 16.04 : ..."), or null. */
export function parse7zipVersion(output: string): [number, number] | null {
  // the first number.number after "7-Zip" on its line: "[64]" and "(a)" come before it in some builds
  const m = /7-Zip\b[^\n]*?\b(\d+)\.(\d+)\b/.exec(output);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

export const atLeast = (v: readonly [number, number], min: readonly [number, number] = MIN_7ZIP): boolean => v[0] > min[0] || (v[0] === min[0] && v[1] >= min[1]);

export interface Locate7zipOptions {
  env?: NodeJS.ProcessEnv;
  /** Test only. */
  exists?: (file: string) => boolean;
  /** Test only: runs `7z.exe i` and returns its output. */
  run?: (exe: string, args: string[]) => string;
}

/** The installed 7-Zip: SEVENZIP_PATH, else C:\Program Files\7-Zip\7z.exe; refused below 26.03 or when bundled. */
export function locate7zip(o: Locate7zipOptions = {}): { exe: string; version: string } {
  const env = o.env ?? process.env;
  const exists = o.exists ?? existsSync;
  const run = o.run ?? ((exe, args) => execFileSync(exe, args, { encoding: 'utf8', timeout: 15_000, windowsHide: true }));
  const candidates = [env.SEVENZIP_PATH, path.join(env.ProgramFiles || 'C:\\Program Files', '7-Zip', '7z.exe')].filter((p): p is string => !!p);
  const exe = candidates.find((p) => exists(p));
  if (!exe) {
    throw new Error('No installed 7-Zip found. electron-builder needs 7-Zip 26.03 or newer to compress the installer: '
      + 'install it to C:\\Program Files\\7-Zip (winget install 7zip.7zip) or point SEVENZIP_PATH at its 7z.exe.');
  }
  if (/[\\/]node_modules[\\/]/i.test(exe) || /^7za(\.exe)?$/i.test(path.basename(exe))) {
    throw new Error(`${exe} is a bundled 7-Zip; only the installed 7-Zip 26.03 or newer is used`);
  }
  const version = parse7zipVersion(run(exe, ['i']));
  if (!version || !atLeast(version)) {
    throw new Error(`${exe} is 7-Zip ${version ? `${version[0]}.${String(version[1]).padStart(2, '0')}` : '(unknown version)'}; 26.03 or newer is required.`);
  }
  return { exe, version: `${version[0]}.${String(version[1]).padStart(2, '0')}` };
}
