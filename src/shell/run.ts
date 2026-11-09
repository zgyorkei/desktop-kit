import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

// The dev start (an app's run.mjs: `runElectron({ appDir })`). Terminals inside VS Code and other Electron-based
// editors export ELECTRON_RUN_AS_NODE=1, which makes the Electron binary run as plain Node: no window, a silent exit.
// It is removed, set or empty, since present-but-empty still counts. Electron starts with the app's arguments only:
// never a remote debugging port or an inspector.

/** The environment for Electron: the caller's, without ELECTRON_RUN_AS_NODE. A copy; the input is unchanged. */
export function electronEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out = { ...env };
  delete out.ELECTRON_RUN_AS_NODE;
  return out;
}

/** Arguments that would open a debugging port or an inspector: refused. */
const DEBUG_ARG = /^--(?:remote-debugging-port|inspect(?:-brk)?|inspect-port)(?:=|$)/;

export interface RunOptions {
  /** The app's folder: its package.json names the main script, and its node_modules holds Electron. */
  appDir: string;
  /** Extra arguments for the app (process.argv.slice(2) from run.mjs). */
  args?: string[];
  env?: NodeJS.ProcessEnv;
  /** Test only. */
  spawn?: (command: string, args: string[], options: SpawnOptions) => ChildProcess;
  /** The Electron binary; by default the one the app's own electron package names. */
  electron?: string;
}

/** Starts Electron on the app, its output inherited; resolves with its exit code. */
export function runElectron(o: RunOptions): Promise<number> {
  const args = o.args ?? [];
  const bad = args.find((a) => DEBUG_ARG.test(a));
  if (bad) return Promise.reject(new Error(`${bad.split('=')[0]} is never passed to Electron`));
  const electron = o.electron ?? (createRequire(path.join(path.resolve(o.appDir), 'package.json'))('electron') as string);
  const child = (o.spawn ?? nodeSpawn)(electron, [path.resolve(o.appDir), ...args], { stdio: 'inherit', env: electronEnv(o.env) });
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => resolve(code ?? 0));
  });
}
