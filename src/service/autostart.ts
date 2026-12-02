import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AutostartControl } from './define';

// Started at sign-in the way Skuggbyran's broker is: a shortcut in the user's Startup folder to node.exe (the signed
// one already installed) running the CLI's `start` from the repository, minimised. No installer, no exe of its own,
// no script file: Windows' own WScript.Shell COM object writes the shortcut from a PowerShell command line.

export const SHORTCUT_FILE = 'desktop-kit service.lnk';

/** The CLI's bin script, bin/desktop-kit-service.mjs in the kit (the built dist/service/*.js are two folders down). */
export const serviceBin = (): string =>
  path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), 'bin', 'desktop-kit-service.mjs');

export interface Shortcut { file: string; target: string; args: string; dir: string; windowStyle: number; description: string }

/** The Startup folder under %APPDATA%. */
export const startupFolder = (appData: string): string =>
  path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');

/** The shortcut: node.exe, the CLI and `start`, minimised (window style 7), working in the repository. */
export function autostartShortcut(node: string, bin: string, appData: string): Shortcut {
  return {
    file: path.join(startupFolder(appData), SHORTCUT_FILE),
    target: node,
    args: `"${bin}" start`,
    dir: path.dirname(path.dirname(bin)),
    windowStyle: 7,
    description: 'desktop-kit local service (desktop-kit-service start)',
  };
}

/** The PowerShell command line that writes the shortcut; its values come in through the environment, never quoted in. */
export const SHORTCUT_PS = [
  '$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:DKS_LINK)',
  '$s.TargetPath = $env:DKS_NODE', '$s.Arguments = $env:DKS_ARGS', '$s.WorkingDirectory = $env:DKS_DIR',
  '$s.WindowStyle = [int]$env:DKS_STYLE', '$s.Description = $env:DKS_DESC', '$s.Save()',
].join('; ');

const appDataOf = (env: NodeJS.ProcessEnv): string => env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');

/** Writes the Startup shortcut (Windows only). */
export function autostartOn(bin: string, env: NodeJS.ProcessEnv = process.env, node = process.execPath): Shortcut {
  if (process.platform !== 'win32') throw new Error('autostart is for Windows; elsewhere use the system\'s own (a systemd user unit or a login item)');
  const s = autostartShortcut(node, bin, appDataOf(env));
  fs.mkdirSync(path.dirname(s.file), { recursive: true });
  execFileSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', SHORTCUT_PS], {
    env: { ...env, DKS_LINK: s.file, DKS_NODE: s.target, DKS_ARGS: s.args, DKS_DIR: s.dir, DKS_STYLE: String(s.windowStyle), DKS_DESC: s.description },
    stdio: 'pipe',
    windowsHide: true,
  });
  return s;
}

/** Removes the Startup shortcut; false when there was none. */
export function autostartOff(env: NodeJS.ProcessEnv = process.env): boolean {
  const file = path.join(startupFolder(appDataOf(env)), SHORTCUT_FILE);
  if (!fs.existsSync(file)) return false;
  fs.rmSync(file, { force: true });
  return true;
}

/** The Startup shortcut's path when it is there. */
export function autostartFile(env: NodeJS.ProcessEnv = process.env): string | null {
  const file = path.join(startupFolder(appDataOf(env)), SHORTCUT_FILE);
  return fs.existsSync(file) ? file : null;
}

/** What the host's `autostart` option is for a running service: the Startup shortcut, written and removed as `autostart on` and `off` do. */
export function hostAutostart(bin: string, env: NodeJS.ProcessEnv = process.env): AutostartControl {
  return {
    get: () => autostartFile(env) !== null,
    set: (on) => { if (on) autostartOn(bin, env); else autostartOff(env); },
  };
}
