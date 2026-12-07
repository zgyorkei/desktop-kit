// The 7-Zip guard for packing the setup exe's release: only the installed C:\Program Files\7-Zip\7z.exe, version 26.03
// or newer, passes the build machine's security check. Never 7za, never a copy inside node_modules.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const SEVEN_ZIP = 'C:\\Program Files\\7-Zip\\7z.exe';
export const MIN_7ZIP = [26, 3];

/** The version 7z.exe prints ("7-Zip 26.03 (x64) : ...", "7-Zip [64] 16.04 : ..."), or null. */
export function parse7zipVersion(output) {
  const m = /7-Zip\b[^\n]*?\b(\d+)\.(\d+)\b/.exec(String(output));
  return m ? [Number(m[1]), Number(m[2])] : null;
}

export const atLeast = (v, min = MIN_7ZIP) => v[0] > min[0] || (v[0] === min[0] && v[1] >= min[1]);

const shown = (v) => `${v[0]}.${String(v[1]).padStart(2, '0')}`;

/**
 * The installed 7-Zip, checked: { ok: true, exe, version } or { ok: false, problem }.
 * o: { candidate? (tests), exists?, run? (runs `7z.exe i`, returns its output) }.
 */
export function locate7zip(o = {}) {
  const exe = o.candidate ?? SEVEN_ZIP;
  const exists = o.exists ?? fs.existsSync;
  const run = o.run ?? ((file, args) => execFileSync(file, args, { encoding: 'utf8', timeout: 15_000, windowsHide: true }));
  if (/[\\/]node_modules[\\/]/i.test(exe) || /^7za(\.exe)?$/i.test(path.win32.basename(exe))) return { ok: false, problem: `${exe} is a bundled 7-Zip; only ${SEVEN_ZIP} is used` };
  if (path.win32.normalize(exe).toLowerCase() !== SEVEN_ZIP.toLowerCase()) return { ok: false, problem: `${exe} is not ${SEVEN_ZIP}; only the installed 7-Zip is used` };
  if (!exists(exe)) return { ok: false, problem: `7-Zip is not installed at ${SEVEN_ZIP} (winget install 7zip.7zip)` };
  let output;
  try { output = run(exe, ['i']); } catch (e) { return { ok: false, problem: `${exe} did not run (${e instanceof Error ? e.message.split('\n')[0] : String(e)})` }; }
  const version = parse7zipVersion(output);
  if (!version) return { ok: false, problem: `${exe} did not tell its version` };
  if (!atLeast(version)) return { ok: false, problem: `${exe} is 7-Zip ${shown(version)}; ${shown(MIN_7ZIP)} or newer is required` };
  return { ok: true, exe, version: shown(version) };
}
