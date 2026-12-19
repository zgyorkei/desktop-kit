// The setup program's small parts: the runner (program + argv, never a shell string), the profile folder, setup.json
// and its log, the key file checks and the user variable helpers. Node built-ins only: the setup runs right after a
// clone, before npm ci, so nothing here may need dist/ or a package.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** The file beside service.json that remembers the setup's answers (never a secret, never a key path). */
export const SETUP_FILE = 'setup.json';
/** The name of the daily task that updates the mini PC. */
export const UPDATE_TASK = 'desktop-kit update';
/** The quiet hour the mini PC updates at unless setup.json says another. */
export const DEFAULT_QUIET_HOUR = '04:00';
/** An app id, a lease app id (the service's own NAME rule). */
export const NAME = /^[a-z0-9][a-z0-9-]{0,47}$/;
/** An environment variable name. */
export const VARIABLE = /^[A-Z][A-Z0-9_]*$/;
/** Roles: the mini PC, the own PC, or the only machine. */
export const ROLES = ['mini', 'pc', 'solo'];

/**
 * Runs a program with its arguments (no shell). Resolves with the exit code and the output; never rejects.
 * options.input is written to stdin and the pipe is closed; options.onOutput gets the output as it comes.
 * options.extraEnv adds variables to the environment the program gets (this process's, or options.env): a call never has
 * to carry a whole environment (which may hold secrets) just to set a variable or two.
 */
export function makeRunner() {
  return (program, args, options = {}) => new Promise((resolve) => {
    let child;
    try {
      child = spawn(program, args, {
        cwd: options.cwd,
        env: options.extraEnv ? { ...(options.env ?? process.env), ...options.extraEnv } : options.env,
        shell: false,
        windowsHide: true,
        stdio: [options.input !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      });
    } catch (e) {
      resolve({ code: -1, stdout: '', stderr: e instanceof Error ? e.message : String(e) });
      return;
    }
    let stdout = '';
    let stderr = '';
    let timer;
    if (options.timeoutMs) timer = setTimeout(() => child.kill(), options.timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (c) => { stdout += c; options.onOutput?.(c); });
    child.stderr.on('data', (c) => { stderr += c; options.onOutput?.(c); });
    child.on('error', (e) => { if (timer) clearTimeout(timer); resolve({ code: -1, stdout, stderr: stderr + e.message }); });
    child.on('close', (code) => { if (timer) clearTimeout(timer); resolve({ code: code ?? -1, stdout, stderr }); });
    if (options.input !== undefined) {
      child.stdin.on('error', () => { /* the program did not read it all */ });
      child.stdin.end(options.input);
    }
  });
}

/** The service's profile folder (the same rule as the service: DESKTOP_KIT_SERVICE_HOME, else under LOCALAPPDATA). */
export function serviceHome(env = process.env) {
  if (env.DESKTOP_KIT_SERVICE_HOME) return path.resolve(env.DESKTOP_KIT_SERVICE_HOME);
  if (process.platform === 'win32') {
    const local = env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(local, 'desktop-kit', 'service');
  }
  return path.join(env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'), 'desktop-kit', 'service');
}

/** Where `lease app add` keeps an app's key (the service's own place for it). */
export const leaseKeyFile = (home, app) => path.join(home, 'lease', 'keys', `${app}.json`);

/** npm as a program and its first arguments: node running npm-cli.js (a .cmd cannot start without a shell). */
export function npmCommand(nodePath = process.execPath, exists = fs.existsSync) {
  const dir = path.dirname(nodePath);
  for (const cli of [
    path.join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ]) {
    if (exists(cli)) return { program: nodePath, prefix: [cli] };
  }
  return { program: process.platform === 'win32' ? '' : 'npm', prefix: [] };
}

/** The repository a folder is inside (the nearest parent with a .git), or undefined. */
export function repositoryOf(dir, exists = fs.existsSync) {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    if (exists(path.join(d, '.git'))) return d;
    if (path.dirname(d) === d) return undefined;
  }
}

/** setup.json, or null when this machine was never set up. */
export function loadState(home) {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(home, SETUP_FILE), 'utf8'));
    return s && typeof s === 'object' && s.schema === 1 ? s : null;
  } catch {
    return null;
  }
}

/** Writes setup.json after refusing anything that looks like key material in it. */
export function saveState(home, state) {
  const text = `${JSON.stringify({ ...state, schema: 1 }, null, 2)}\n`;
  if (looksLikeKeyMaterial(text)) throw new Error('setup.json would hold something that looks like a key: not written');
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, SETUP_FILE), text);
}

/** The setup's log file. */
export const setupLogFile = (home) => path.join(home, 'logs', 'setup.log');

/** Adds lines to the setup log, each with the time. */
export function appendLog(home, lines, now = () => new Date()) {
  try {
    fs.mkdirSync(path.dirname(setupLogFile(home)), { recursive: true });
    const at = now().toISOString();
    fs.appendFileSync(setupLogFile(home), lines.map((l) => `${at} ${l}\n`).join(''));
  } catch { /* the log is a help, not a must */ }
}

// The marks of key material, built from pieces so this file itself never carries one.
const KEY_MARKS = [
  new RegExp('-----BEGIN [A-Z ]*PRIV' + 'ATE KEY-----'),
  new RegExp('"priv' + 'ate_key(_id)?"\\s*:'),
  new RegExp('"type"\\s*:\\s*"service' + '_account"'),
  new RegExp('AI' + 'za[0-9A-Za-z_-]{35}'),
];

/** True when a text carries something that looks like a private key, a service account key or an API key. */
export function looksLikeKeyMaterial(text) {
  return KEY_MARKS.some((r) => r.test(text));
}

/** A path typed or pasted: spaces and the quotes of Explorer's "Copy as path" taken off. */
export function cleanPath(input) {
  let s = String(input ?? '').trim();
  if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) s = s.slice(1, -1).trim();
  return s;
}

/**
 * Checks a key file answer without opening the file: a full path, or the name of a variable that holds one; the file
 * must be there and outside every git repository. The answer is never echoed when it does not look like a path.
 * Returns { ok: true, path, via? } or { ok: false, problem }.
 */
export function checkKeyFile(input, { env = process.env, exists = fs.existsSync, isFile, repoOf } = {}) {
  const answer = cleanPath(input);
  if (!answer) return { ok: false, problem: 'no key file given' };
  if (looksLikeKeyMaterial(answer) || answer.startsWith('{')) {
    return { ok: false, problem: 'that is not a path: give the key file\'s path (or a variable holding the path), never the key itself' };
  }
  let file = answer;
  let via;
  if (VARIABLE.test(answer)) {
    const value = env[answer];
    if (value === undefined || value === '') return { ok: false, problem: `the variable ${answer} is not set` };
    const cleaned = cleanPath(value);
    if (looksLikeKeyMaterial(cleaned) || cleaned.startsWith('{') || !path.isAbsolute(cleaned)) {
      return { ok: false, problem: `the variable ${answer} must hold the key file's full path, and it holds something else` };
    }
    file = cleaned;
    via = answer;
  }
  if (!path.isAbsolute(file)) return { ok: false, problem: `${file} is not a full path (copy it with Shift+right-click, "Copy as path")` };
  const fileCheck = isFile ?? ((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } });
  if (!exists(file) || !fileCheck(file)) return { ok: false, problem: `there is no file at ${file}` };
  const repo = (repoOf ?? ((d) => repositoryOf(d, exists)))(path.dirname(file));
  if (repo) return { ok: false, problem: `${file} is inside the git repository ${repo}: move it outside every repository first` };
  return { ok: true, path: file, ...(via ? { via } : {}) };
}

/** The variable that may hold an app's key file path: DESKTOP_KIT_KEY_<APP>. */
export const keyVariableOf = (app) => `DESKTOP_KIT_KEY_${app.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;

/** setx with a plain value or a path (never a secret: setx puts its value on a command line). */
export function setxArgs(name, value) {
  if (!VARIABLE.test(name)) throw new Error(`${JSON.stringify(name)} is not a variable name`);
  return { program: 'setx', args: [name, value] };
}

/** reg.exe reading one user variable. */
export const regQueryArgs = (name) => ({ program: 'reg', args: ['query', 'HKCU\\Environment', '/v', name] });

/** The value in reg.exe's answer for a name, or undefined when it is not there. */
export function parseRegQuery(output, name) {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`^\\s*${esc}\\s+REG_(?:EXPAND_)?SZ(?:[ \\t]+(.*?))?\\s*$`, 'mi').exec(output);
  return m ? (m[1] ?? '') : undefined;
}

/**
 * A user variable's value: this process's environment first, else the user's registry (a variable set in another
 * window since this one opened). The value stays in memory; callers never print it.
 */
export async function readUserVariable(name, { env = process.env, run } = {}) {
  if (env[name] !== undefined && env[name] !== '') return env[name];
  if (!run) return undefined;
  const q = regQueryArgs(name);
  const r = await run(q.program, q.args, {});
  if (r.code !== 0) return undefined;
  const v = parseRegQuery(r.stdout, name);
  return v === '' ? undefined : v;
}

/** schtasks.exe creating the mini PC's daily update for the current user (no admin, no PowerShell). */
export function updateTaskArgs({ node, kit, time = DEFAULT_QUIET_HOUR, name = UPDATE_TASK }) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error(`${JSON.stringify(time)} is not a time like 04:00`);
  const setup = path.win32.join(kit, 'bin', 'desktop-kit-setup.mjs');
  return { program: 'schtasks.exe', args: ['/Create', '/F', '/SC', 'DAILY', '/ST', time, '/TN', name, '/TR', `"${node}" "${setup}" update --auto`] };
}

/** schtasks.exe removing the update task (an own PC never keeps one). */
export const removeUpdateTaskArgs = (name = UPDATE_TASK) => ({ program: 'schtasks.exe', args: ['/Delete', '/F', '/TN', name] });

/** A line of output, a step's last lines, without anything that looks like key material. */
export function tailLines(text, count = 15) {
  return String(text ?? '').split(/\r?\n/).filter((l) => l.trim()).slice(-count).map((l) => (looksLikeKeyMaterial(l) ? '(a line that looked like a key was left out)' : l));
}
