import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// DK.SERVICE.RELOAD-ON-UPDATE: what code the service has loaded, and whether the disk holds newer. The host reads a
// stamp of its own code (the kit's built dist, its version and its commit) and of each registered app module when it
// loads it; a later stamp with another key means the code on disk changed. The stamps read file times and sizes, a
// version and a git commit, never file contents, so a check every minute costs a few dozen stats.

/** What the host knows of a body of code: the key tells whether it changed, the rest is shown to the user. */
export interface CodeStamp {
  /** Changes when a watched file's size or time, the version or the commit changes. */
  key: string;
  version?: string;
  /** The checked-out commit (40 hex digits) of the repository the code is in. */
  commit?: string;
  /** The newest modified time of a watched file, ISO. */
  fileTime: string;
}

/** The part of a stamp the health route and the log show. */
export interface CodeInfo { version?: string; commit?: string; fileTime?: string }

/** The service's own code: built files. */
const BUILT = /\.(?:[cm]?js)$/;
/** An app's service folder: its modules and the TypeScript they load, but neither tests nor type files. */
const APP_CODE = /\.(?:[cm]?[jt]s)$/;
const NOT_CODE = /(?:\.test\.|\.spec\.|\.d\.[cm]?ts$)/;
const SKIP_FOLDERS = new Set(['node_modules', '.git', 'coverage']);
const MAX_FILES = 600;
const MAX_UP = 12;

interface Seen { rel: string; size: number; mtimeMs: number }

/** The code files under `dir` (depth levels down), in a fixed order; a missing folder holds none. */
function walk(root: string, dir: string, depth: number, accept: RegExp, out: Seen[]): void {
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const e of entries) {
    if (out.length >= MAX_FILES) return;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (depth > 0 && !SKIP_FOLDERS.has(e.name)) walk(root, full, depth - 1, accept, out);
    } else if (e.isFile() && accept.test(e.name) && !NOT_CODE.test(e.name)) {
      try {
        const st = fs.statSync(full);
        out.push({ rel: path.relative(root, full).replace(/\\/g, '/'), size: st.size, mtimeMs: st.mtimeMs });
      } catch { /* gone while it was read */ }
    }
  }
}

/** The nearest folder up from `from` that holds a `.git` (a folder, or a file in a worktree), or undefined. */
export function gitRootOf(from: string): string | undefined {
  let dir = path.resolve(from);
  for (let i = 0; i < MAX_UP; i++) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return undefined;
    dir = up;
  }
  return undefined;
}

const SHA = /^[0-9a-f]{40}$/;

const readText = (file: string): string | undefined => { try { return fs.readFileSync(file, 'utf8'); } catch { return undefined; } };

/**
 * The commit a repository has checked out: HEAD read from the files, no git program. A branch's ref may be a file or
 * a line of packed-refs; a worktree's `.git` file points at its own folder, whose `commondir` holds the shared refs.
 */
export function commitOf(from: string): string | undefined {
  const root = gitRootOf(from);
  if (!root) return undefined;
  let gitDir = path.join(root, '.git');
  try {
    if (fs.statSync(gitDir).isFile()) {
      const m = /^gitdir:\s*(.+?)\s*$/m.exec(readText(gitDir) ?? '');
      if (!m) return undefined;
      gitDir = path.resolve(root, m[1]);
    }
  } catch { return undefined; }
  const head = (readText(path.join(gitDir, 'HEAD')) ?? '').trim();
  if (SHA.test(head)) return head;
  const ref = /^ref:\s*(\S+)$/.exec(head)?.[1];
  if (!ref) return undefined;
  const common = (readText(path.join(gitDir, 'commondir')) ?? '').trim();
  const dirs = [gitDir, ...(common ? [path.resolve(gitDir, common)] : [])];
  for (const d of dirs) {
    const v = (readText(path.join(d, ref)) ?? '').trim();
    if (SHA.test(v)) return v;
  }
  for (const d of dirs) {
    for (const line of (readText(path.join(d, 'packed-refs')) ?? '').split(/\r?\n/)) {
      const m = /^([0-9a-f]{40}) (\S+)$/.exec(line);
      if (m && m[2] === ref) return m[1];
    }
  }
  return undefined;
}

/** The nearest package.json's version, looking up from `from` as far as the repository's root (or a few folders). */
function versionOf(from: string): string | undefined {
  const stop = gitRootOf(from);
  let dir = path.resolve(from);
  for (let i = 0; i < MAX_UP; i++) {
    const text = readText(path.join(dir, 'package.json'));
    if (text !== undefined) {
      try {
        const v = (JSON.parse(text) as { version?: unknown }).version;
        if (typeof v === 'string' && v) return v;
      } catch { /* not JSON: look further up */ }
    }
    const up = path.dirname(dir);
    if (up === dir || dir === stop) return undefined;
    dir = up;
  }
  return undefined;
}

function stampOf(files: Seen[], version: string | undefined, commit: string | undefined): CodeStamp {
  const h = createHash('sha1');
  for (const f of files) h.update(`${f.rel}\0${f.size}\0${Math.round(f.mtimeMs)}\n`);
  h.update(`v=${version ?? ''}\nc=${commit ?? ''}`);
  const newest = files.reduce((n, f) => Math.max(n, f.mtimeMs), 0);
  return { key: h.digest('hex'), ...(version ? { version } : {}), ...(commit ? { commit } : {}), fileTime: new Date(newest).toISOString() };
}

/**
 * The kit's code as it is on disk: the built files under dist (the host is dist/service/cli.js, an app's `desktop-kit`
 * imports the rest), the CLI bin, the version in package.json and the checked-out commit. Throws when the built CLI is
 * missing (a build is writing dist just now): the caller takes that as no answer yet.
 */
export function stampKit(root: string): CodeStamp {
  if (!fs.existsSync(path.join(root, 'dist', 'service', 'cli.js'))) throw new Error('the kit is not built');
  const files: Seen[] = [];
  walk(root, path.join(root, 'dist'), 4, BUILT, files);
  walk(root, path.join(root, 'bin'), 0, /^desktop-kit-service\.mjs$/, files);
  let version: string | undefined;
  try { version = (JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { version?: string }).version; } catch { /* none */ }
  return stampOf(files, version, commitOf(root));
}

/**
 * An app's service module as it is on disk: the module file and the code files in its folder (the TypeScript a thin
 * `.mjs` loads lives beside it), without tests, type files and node_modules; the version of the package it is in and the
 * checked-out commit of its repository, which also tells of a change in a folder next to the module's. Throws when
 * the module file is not there.
 */
export function stampModule(file: string): CodeStamp {
  const abs = path.resolve(file);
  fs.statSync(abs);
  const dir = path.dirname(abs);
  const files: Seen[] = [];
  walk(dir, dir, 3, APP_CODE, files);
  if (!files.some((f) => f.rel === path.basename(abs))) {
    const st = fs.statSync(abs);
    files.push({ rel: path.basename(abs), size: st.size, mtimeMs: st.mtimeMs });
  }
  return stampOf(files, versionOf(dir), commitOf(dir));
}

export const codeInfo = (s: CodeStamp): CodeInfo => ({
  ...(s.version ? { version: s.version } : {}), ...(s.commit ? { commit: s.commit.slice(0, 7) } : {}), fileTime: s.fileTime,
});

/** "0.2.1 (ebc957e), files of 2026-12-23T11:42:00Z": the one line the log and `status` show for a body of code. */
export function describeCode(c: CodeInfo): string {
  const parts: string[] = [];
  if (c.version) parts.push(c.version);
  if (c.commit) parts.push(`(${c.commit.slice(0, 7)})`);
  const head = parts.join(' ');
  const time = c.fileTime ? `files of ${c.fileTime.replace(/\.\d+Z$/, 'Z')}` : '';
  return [head, time].filter(Boolean).join(', ') || 'unknown';
}
