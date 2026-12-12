// desktop-kit-setup.exe (design C): the bootstrapper built into one unsigned exe with Node's single executable
// applications (npm run build:setup-exe). It brings Git and Node.js LTS with winget when they are missing, downloads
// the newest desktop-kit tag's source over HTTPS, unpacks it with Node's own zlib and the small tar reader below (no
// shell, no 7-Zip, no temp folder), makes the folder a clone, installs and builds it, copies itself into it and hands
// over to the setup program. Self-contained on purpose: a single executable can import Node's built-ins only.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

export const KIT_REPO = 'https://github.com/zgyorkei/desktop-kit.git';
export const ARCHIVE = (tag) => `https://github.com/zgyorkei/desktop-kit/archive/refs/tags/${encodeURIComponent(tag)}.tar.gz`;
export const DEFAULT_FOLDER = 'C:\\desktop-kit';
const ALLOWED_HOSTS = new Set(['github.com', 'codeload.github.com']);
const MAX_ARCHIVE = 200 * 1024 * 1024;
const SETUP = 'bin/desktop-kit-setup.mjs';
const GIT_EXE = 'C:\\Program Files\\Git\\cmd\\git.exe';
const NODE_EXE = 'C:\\Program Files\\nodejs\\node.exe';

// ---- the tar reader (ustar, pax and GNU long names; enough for a GitHub source archive) ----

const BLOCK = 512;
const text = (buf, start, len) => {
  const s = buf.subarray(start, start + len);
  const end = s.indexOf(0);
  return s.subarray(0, end === -1 ? s.length : end).toString('utf8');
};

function octal(buf, start, len) {
  const field = buf.subarray(start, start + len);
  if (field[0] & 0x80) {
    // base-256 (GNU, for sizes past 8 GB): never in a source archive, read anyway
    let n = 0;
    for (let i = 1; i < field.length; i++) n = n * 256 + field[i];
    return n;
  }
  const s = text(buf, start, len).trim();
  if (s === '') return 0;
  if (!/^[0-7]+$/.test(s)) throw new Error(`a tar header has a bad number (${JSON.stringify(s)})`);
  return parseInt(s, 8);
}

function checksumOk(header) {
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : header[i];
  return sum === octal(header, 148, 8);
}

// pax record lengths count bytes, so the records are cut from the buffer (a non-ASCII path stays whole)
function paxRecords(data) {
  const out = {};
  let i = 0;
  while (i < data.length) {
    const sp = data.indexOf(0x20, i);
    if (sp === -1) break;
    const len = Number(data.subarray(i, sp).toString('latin1'));
    if (!Number.isInteger(len) || len <= sp - i || i + len > data.length) throw new Error('a tar pax header is broken');
    const record = data.subarray(sp + 1, i + len - 1).toString('utf8');
    const eq = record.indexOf('=');
    if (eq > 0) out[record.slice(0, eq)] = record.slice(eq + 1);
    i += len;
  }
  return out;
}

/**
 * The entries of an (unzipped) tar archive: [{ name, type: 'file' | 'dir' | 'symlink' | 'link' | 'other', mode, data }].
 * Global pax headers (GitHub puts the commit there) are skipped; a header with a bad checksum stops it.
 */
export function readTar(buffer) {
  const entries = [];
  let offset = 0;
  let pax = {};
  let longName;
  while (offset + BLOCK <= buffer.length) {
    const header = buffer.subarray(offset, offset + BLOCK);
    if (header.every((b) => b === 0)) break;
    if (!checksumOk(header)) throw new Error(`the archive is damaged (a bad header at byte ${offset})`);
    const flag = String.fromCharCode(header[156] || 48);
    const size = pax.size !== undefined ? Number(pax.size) : octal(header, 124, 12);
    const start = offset + BLOCK;
    if (start + size > buffer.length) throw new Error('the archive is cut short');
    const data = buffer.subarray(start, start + size);
    offset = start + Math.ceil(size / BLOCK) * BLOCK;
    if (flag === 'g') continue;
    if (flag === 'x') { pax = paxRecords(data); continue; }
    if (flag === 'L') { longName = text(data, 0, data.length); continue; }
    const prefix = text(header, 257, 6).startsWith('ustar') ? text(header, 345, 155) : '';
    const plain = text(header, 0, 100);
    const name = pax.path ?? longName ?? (prefix ? `${prefix}/${plain}` : plain);
    const type = flag === '0' || flag === '7' ? 'file' : flag === '5' ? 'dir' : flag === '2' ? 'symlink' : flag === '1' ? 'link' : 'other';
    entries.push({ name, type, mode: octal(header, 100, 8), data: type === 'file' ? data : Buffer.alloc(0) });
    pax = {};
    longName = undefined;
  }
  return entries;
}

/** An entry's name as a safe relative path ("a/b"), or null when it is absolute, climbs out or names a stream. */
export function safeRelative(name) {
  const n = String(name).replace(/\\/g, '/');
  if (n === '' || n.startsWith('/') || /^[A-Za-z]:/.test(n) || n.includes(':') || n.includes('\0')) return null;
  const parts = n.split('/').filter((p) => p !== '' && p !== '.');
  if (!parts.length || parts.some((p) => p === '..')) return null;
  return parts.join('/');
}

/** The entries without the archive's top folder (desktop-kit-0.3.0/...); refused when they do not share one. */
export function stripTop(entries) {
  const out = [];
  let top;
  for (const e of entries) {
    const rel = safeRelative(e.name);
    if (!rel) throw new Error(`the archive holds an unsafe path: ${JSON.stringify(e.name)}`);
    const [first, ...rest] = rel.split('/');
    top ??= first;
    if (first !== top) throw new Error('the archive has no single top folder');
    if (rest.length) out.push({ ...e, name: rest.join('/') });
  }
  return out;
}

/** Writes the entries into folder (files and folders only; links are skipped and counted). */
export function extractTo(entries, folder, { fsx = fs } = {}) {
  const root = path.resolve(folder);
  let files = 0;
  let skipped = 0;
  for (const e of entries) {
    const rel = safeRelative(e.name);
    if (!rel) throw new Error(`unsafe path: ${JSON.stringify(e.name)}`);
    const target = path.resolve(root, ...rel.split('/'));
    if (target !== root && !target.startsWith(root + path.sep)) throw new Error(`unsafe path: ${JSON.stringify(e.name)}`);
    if (e.type === 'dir') { fsx.mkdirSync(target, { recursive: true }); continue; }
    if (e.type !== 'file') { skipped++; continue; }
    fsx.mkdirSync(path.dirname(target), { recursive: true });
    fsx.writeFileSync(target, e.data);
    files++;
  }
  return { files, skipped };
}

// ---- tags and the download ----

const versionOf = (tag) => (/^v(\d+)\.(\d+)\.(\d+)$/.exec(tag) ?? []).slice(1).map(Number);

/** The v* tags in `git ls-remote --tags --refs` output, newest first. */
export function tagsFromLsRemote(output) {
  const tags = String(output).split(/\r?\n/).map((l) => /\trefs\/tags\/(v\d+\.\d+\.\d+)$/.exec(l.trim())?.[1]).filter(Boolean);
  return tags.sort((a, b) => {
    const [x, y] = [versionOf(a), versionOf(b)];
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] - x[i];
    return 0;
  });
}

/** GET over HTTPS into memory, following redirects to github.com and codeload.github.com only. */
export function download(url, { get = https.get, maxBytes = MAX_ARCHIVE, redirects = 5 } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch { reject(new Error(`not an address: ${url}`)); return; }
    if (u.protocol !== 'https:' || !ALLOWED_HOSTS.has(u.hostname)) { reject(new Error(`refused: ${u.protocol}//${u.hostname} (only https from github.com)`)); return; }
    const req = get(u, { headers: { 'user-agent': 'desktop-kit-setup' } }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        if (redirects <= 0) { reject(new Error('too many redirects')); return; }
        download(new URL(res.headers.location, u).href, { get, maxBytes, redirects: redirects - 1 }).then(resolve, reject);
        return;
      }
      if (status !== 200) { res.resume(); reject(new Error(`${u.href} answered ${status}`)); return; }
      const chunks = [];
      let total = 0;
      res.on('data', (c) => {
        total += c.length;
        if (total > maxBytes) { req.destroy(); reject(new Error('the download is too large')); return; }
        chunks.push(c);
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('error', reject);
  });
}

// ---- running programs (program + argv, never a shell) ----

function makeRunner() {
  return (program, args, options = {}) => new Promise((resolve) => {
    let child;
    try {
      child = spawn(program, args, { cwd: options.cwd, shell: false, windowsHide: true, stdio: ['ignore', options.inherit ? 'inherit' : 'pipe', options.inherit ? 'inherit' : 'pipe'] });
    } catch (e) { resolve({ code: -1, stdout: '', stderr: e instanceof Error ? e.message : String(e) }); return; }
    let stdout = '';
    let stderr = '';
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (c) => { stdout += c; });
    child.stderr?.on('data', (c) => { stderr += c; });
    child.on('error', (e) => resolve({ code: -1, stdout, stderr: stderr + e.message }));
    child.on('close', (code) => resolve({ code: code ?? -1, stdout, stderr }));
  });
}

/** The hand-over: the setup program in this console (its questions need the keyboard), with env when given. */
function handOver(program, args, cwd, env) {
  return new Promise((resolve) => {
    const child = spawn(program, args, { cwd, env, shell: false, stdio: 'inherit' });
    child.on('error', () => resolve(1));
    child.on('close', (code) => resolve(code ?? 1));
  });
}

/**
 * The environment for the setup program: a copy of env whose PATH starts with the folder of git when git is a full
 * path (the Git winget just installed, or one found at its winget place but not on the PATH). This process read its
 * PATH before winget changed the machine's, so without it the setup program's bare `git` is not found and it stops
 * with "Git is missing". The PATH key keeps its own spelling (Path on Windows); a folder already on it is not added
 * again. Windows paths and ";" on purpose: the exe and winget are Windows only.
 */
export function handOverEnv(env, git) {
  const copy = { ...env };
  if (!git || !path.win32.isAbsolute(git)) return copy;
  const key = Object.keys(copy).find((k) => k.toUpperCase() === 'PATH') ?? 'Path';
  const folder = path.win32.dirname(git);
  const parts = String(copy[key] ?? '').split(';').filter((p) => p.trim() !== '');
  const same = (p) => p.replace(/^"|"$/g, '').replace(/[\\/]+$/, '').toLowerCase() === folder.toLowerCase();
  if (!parts.some(same)) copy[key] = [folder, ...parts].join(';');
  return copy;
}

/** The exe's own version: the package.json built into it (or beside the source when run by node). */
export async function ownVersion() {
  try {
    const sea = await import('node:sea');
    if (sea.isSea()) return JSON.parse(String(sea.getAsset('package.json', 'utf8'))).version;
  } catch { /* not a single executable */ }
  try { return JSON.parse(fs.readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8')).version; } catch { return undefined; }
}

async function isSingleExecutable() {
  try { return (await import('node:sea')).isSea(); } catch { return false; }
}

export const USAGE = `desktop-kit-setup.exe: installs desktop-kit and hands over to its setup program

  desktop-kit-setup.exe [--folder <path>] [setup options]   install into C:\\desktop-kit (or the folder), then the setup
  desktop-kit-setup.exe update [--check | --auto | --to <tag>]   the kit's own update

Unsigned, by the decision of 2026-10-22: check its SHA-256 against SHA256SUMS before running it.`;

const newer = (a, b) => {
  const [x, y] = [versionOf(`v${a}`), versionOf(`v${b}`)];
  if (x.length !== 3 || y.length !== 3) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
};

/**
 * main(argv, io?): io may give { out, err, run, handOver, download, exists, execPath, isSea, env } (the tests do).
 * Resolves the exit code.
 */
export async function main(argv, io = {}) {
  const out = io.out ?? ((l) => process.stdout.write(`${l}\n`));
  const err = io.err ?? ((l) => process.stderr.write(`${l}\n`));
  const run = io.run ?? makeRunner();
  const exists = io.exists ?? fs.existsSync;
  const give = io.handOver ?? handOver;
  const execPath = io.execPath ?? process.execPath;
  const sea = io.isSea ?? await isSingleExecutable();
  const args = [...argv];
  if (args.includes('--help') || args.includes('-h')) { out(USAGE); return 0; }
  let folder = DEFAULT_FOLDER;
  const fi = args.indexOf('--folder');
  if (fi !== -1) {
    if (!args[fi + 1]) { err('--folder needs a path'); return 2; }
    folder = path.resolve(args[fi + 1].replace(/^"|"$/g, ''));
    args.splice(fi, 2);
  }
  const word = args[0] === 'update' ? 'update' : 'setup';
  out(`desktop-kit-setup.exe ${(await ownVersion()) ?? ''} (unsigned, by the decision of 2026-10-22)`.replace('  ', ' '));

  // the update: the kit beside this exe (or the folder) runs its own update
  if (word === 'update') {
    const kit = exists(path.join(path.dirname(execPath), ...SETUP.split('/'))) ? path.dirname(execPath) : folder;
    if (!exists(path.join(kit, ...SETUP.split('/')))) { err(`no desktop-kit with the setup program in ${kit}: run the exe without "update" first`); return 2; }
    const node = await findNode(run, exists);
    if (!node) { err('Node.js 22 or newer is missing: run the exe without "update", or winget install --id OpenJS.NodeJS.LTS -e'); return 1; }
    const mine = await ownVersion();
    try {
      const theirs = JSON.parse(fs.readFileSync(path.join(kit, 'package.json'), 'utf8')).version;
      if (mine && theirs && newer(theirs, mine)) out(`this exe (${mine}) is older than the kit (${theirs}): the update runs the kit's own setup program, so that is fine`);
    } catch { /* the setup program reports a broken kit */ }
    return give(node, [path.join(kit, ...SETUP.split('/')), ...args], kit);
  }

  // 1. Git and Node.js, with winget when they are missing
  const winget = (await run('winget', ['--version'], {})).code === 0;
  let git = (await run('git', ['--version'], {})).code === 0 ? 'git' : exists(GIT_EXE) ? GIT_EXE : undefined;
  let node = await findNode(run, exists);
  if ((!git || !node) && !winget) {
    err('winget is missing (it comes with "App Installer" from the Microsoft Store): install it, or install Git and Node.js LTS yourself, then run this again');
    return 1;
  }
  if (!git) {
    out('installing Git with winget (Git.Git)');
    const r = await run('winget', ['install', '--id', 'Git.Git', '-e', '--silent', '--accept-package-agreements', '--accept-source-agreements'], { inherit: true });
    if (r.code !== 0 || !exists(GIT_EXE)) { err('Git could not be installed: winget install --id Git.Git -e, then run this again'); return 1; }
    git = GIT_EXE;
  }
  if (!node) {
    out('installing Node.js LTS with winget (OpenJS.NodeJS.LTS)');
    const r = await run('winget', ['install', '--id', 'OpenJS.NodeJS.LTS', '-e', '--silent', '--accept-package-agreements', '--accept-source-agreements'], { inherit: true });
    if (r.code !== 0 || !exists(NODE_EXE)) { err('Node.js could not be installed: winget install --id OpenJS.NodeJS.LTS -e, then run this again'); return 1; }
    node = NODE_EXE;
  }
  out(`Git: ${git}, Node.js: ${node}`);

  // 2. The kit: a clone already there is handed over as it is; otherwise the newest tag's source
  const setup = path.join(folder, ...SETUP.split('/'));
  if (exists(path.join(folder, '.git')) && exists(setup)) {
    out(`${folder} is already a desktop-kit clone: its setup program takes it from here`);
  } else {
    if (exists(folder) && fs.readdirSync(folder).length) { err(`${folder} is there and is not empty: give another folder with --folder`); return 1; }
    const lr = await run(git, ['ls-remote', '--tags', '--refs', KIT_REPO], {});
    const tags = lr.code === 0 ? tagsFromLsRemote(lr.stdout) : [];
    if (!tags.length) { err(`no desktop-kit tag could be read from ${KIT_REPO}`); return 1; }
    let tag;
    let entries;
    for (const t of tags.slice(0, 5)) {
      out(`downloading desktop-kit ${t}`);
      let gz;
      try { gz = await (io.download ?? download)(ARCHIVE(t)); } catch (e) { err(e instanceof Error ? e.message : String(e)); return 1; }
      try { entries = stripTop(readTar(zlib.gunzipSync(gz))); } catch (e) { err(`the archive of ${t} could not be read: ${e instanceof Error ? e.message : String(e)}`); return 1; }
      if (entries.some((e) => e.name === SETUP && e.type === 'file')) { tag = t; break; }
      out(`${t} has no setup program yet, so an older tag is tried`);
    }
    if (!tag) { err('no recent desktop-kit tag has the setup program'); return 1; }
    fs.mkdirSync(folder, { recursive: true });
    const x = extractTo(entries, folder);
    out(`unpacked ${x.files} files into ${folder}${x.skipped ? ` (${x.skipped} links skipped)` : ''}`);
    for (const a of [['init', '--quiet'], ['remote', 'add', 'origin', KIT_REPO], ['fetch', '--tags', '--quiet', 'origin'], ['checkout', '--quiet', '--force', '--detach', tag]]) {
      const r = await run(git, ['-C', folder, ...a], {});
      if (r.code !== 0) { err(`git ${a[0]} failed in ${folder}: ${(r.stderr || r.stdout).trim().split(/\r?\n/).slice(-3).join(' / ')}`); return 1; }
    }
    out(`${folder} is a clone at ${tag}`);
    const npm = path.join(path.dirname(node), 'node_modules', 'npm', 'bin', 'npm-cli.js');
    if (!exists(npm)) { err(`npm was not found beside ${node}: reinstall Node.js LTS`); return 1; }
    for (const a of [['ci'], ['run', 'build']]) {
      out(`npm ${a.join(' ')} (this can take a few minutes)`);
      const r = await run(node, [npm, ...a], { cwd: folder, inherit: true });
      if (r.code !== 0) { err(`npm ${a.join(' ')} failed in ${folder}`); return 1; }
    }
  }

  // 3. A copy of this exe in the kit (for "update" later), then the setup program
  if (sea) {
    const copy = path.join(folder, 'desktop-kit-setup.exe');
    if (path.resolve(copy).toLowerCase() !== path.resolve(execPath).toLowerCase()) {
      try { fs.copyFileSync(execPath, copy); out(`copied this exe to ${copy}`); } catch (e) { err(`could not copy this exe into ${folder} (${e instanceof Error ? e.message : String(e)})`); }
    }
  }
  out('handing over to the setup program');
  return give(node, [setup, '--from-exe', ...args], folder, handOverEnv(io.env ?? process.env, git));
}

/** Node.js 22 or newer: on the PATH, else where winget puts it. Its full path, or undefined. */
async function findNode(run, exists) {
  for (const program of ['node', ...(exists(NODE_EXE) ? [NODE_EXE] : [])]) {
    const r = await run(program, ['-p', 'process.versions.node + " " + process.execPath'], {});
    if (r.code !== 0) continue;
    const [version, ...p] = r.stdout.trim().split(' ');
    if (Number(version.split('.')[0]) >= 22) return p.join(' ') || program;
  }
  return undefined;
}

const direct = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (direct || await isSingleExecutable()) {
  // in a single executable too, the arguments start at argv[2] (Node puts the exe's path at argv[1])
  process.exitCode = await main(process.argv.slice(2));
}
