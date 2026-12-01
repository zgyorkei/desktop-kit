import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_PORT } from '../service/profile';

// desktop-kit create: a new app from template/ (README, "A new app"). The template is the layout every one of the
// user's own apps has: the web app (Vite, React) on Vercel with its api/, the PWA from pwa-kit, Firestore from
// desktop-kit/sync, the local service's modules in service/, and a fixed loopback port of its own from the registry
// in the README ("Ports").

/**
 * An app's name: lower case letters, digits and hyphens, at most 42 characters, so its services' names
 * (<name>-daily, <name>-local) stay within the service's own rule of 48.
 */
export const APP_NAME = /^[a-z0-9][a-z0-9-]{0,41}$/;
/** The first port a new app is given, and the step between two apps' ports. */
export const FIRST_APP_PORT = 47341;
export const APP_PORT_STEP = 10;

/** The tokens in template/'s contents and file names. */
export const TOKENS = ['__APP_NAME__', '__APP_TITLE__', '__APP_PORT__', '__APP_ENV__'] as const;
export type Token = (typeof TOKENS)[number];

/** Files of template/ written under another name: npm pack drops a .gitignore, and the kit's own .gitignore keeps out .env*. */
const RENAMED: Record<string, string> = { gitignore: '.gitignore', 'env.example': '.env.example' };
const SKIPPED = new Set(['node_modules', 'dist', 'vendor', '.vercel']);

/** The kit's root folder (the package's own, beside dist/ and template/). */
export function kitRoot(): string {
  // src/create/index.ts and dist/create/cli.js are both two folders down
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
}

export function assertAppName(name: unknown): asserts name is string {
  if (typeof name !== 'string' || !APP_NAME.test(name)) {
    throw new Error(`desktop-kit create: the app name ${JSON.stringify(name)} is not lower case letters, digits and hyphens (at most 42, a letter or digit first)`);
  }
}

/** The title a person sees, from the name: "brick-tracker" gives "Brick Tracker". */
export const titleOf = (name: string): string =>
  name.split('-').filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join(' ');

/** The name as an environment variable's prefix: "brick-tracker" gives "BRICK_TRACKER". */
export const envNameOf = (name: string): string => name.toUpperCase().replace(/-/g, '_');

/** A Markdown table row's cells, trimmed: a | after a backslash (\|, as escapeTitle writes it) belongs to the cell. */
function tableCells(line: string): string[] {
  const cells: string[] = [];
  let cell = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (c === '\\' && i + 1 < line.length) cell += c + line[++i]!;
    else if (c === '|') { cells.push(cell.trim()); cell = ''; } else cell += c;
  }
  cells.push(cell.trim());
  return cells;
}

export interface PortRow {
  app: string;
  port: number;
}

/**
 * The ports in use, from the README's "Ports" section: each table row whose second cell is a port. A row may name the
 * port with backticks (`47321`).
 */
export function portsInUse(readme: string): PortRow[] {
  const lines = readme.split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+Ports\b/.test(l));
  if (start < 0) return [];
  const rows: PortRow[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,2}\s/.test(line)) break;
    const cells = tableCells(line);
    if (cells.length < 4 || cells[0] !== '') continue;
    const port = Number(cells[2]!.replace(/`/g, ''));
    if (Number.isInteger(port) && port > 0) rows.push({ app: cells[1]!.replace(/\\([\\|])/g, '$1'), port });
  }
  return rows;
}

/** The next free port: from 47341 in steps of 10, past every port in use and the local service's. */
export function nextFreePort(used: readonly number[]): number {
  const taken = new Set([...used, DEFAULT_PORT]);
  for (let port = FIRST_APP_PORT; port < 49152; port += APP_PORT_STEP) if (!taken.has(port)) return port;
  throw new Error('desktop-kit create: no free port left below 49152');
}

export function assertPort(port: number, used: readonly PortRow[]): void {
  if (!Number.isInteger(port) || port < 1025 || port > 65535) throw new Error(`desktop-kit create: the port ${port} is not a whole number from 1025 to 65535`);
  if (port === DEFAULT_PORT) throw new Error(`desktop-kit create: ${port} is the local service's port`);
  const row = used.find((r) => r.port === port);
  if (row) throw new Error(`desktop-kit create: the port ${port} is ${row.app}'s (desktop-kit's README, "Ports")`);
}

/** What a file's text is, for the escaping of the title token: the title is typed by a person and must stay one value there. */
export type TitleTarget = 'js' | 'html' | 'json' | 'markdown' | 'plain';

/** By the file's extension. In the template the title sits in a single-quoted string of a .ts, .tsx or .mjs file. */
export function titleTargetOf(rel: string): TitleTarget {
  switch (path.posix.extname(rel).toLowerCase()) {
    case '.ts': case '.tsx': case '.js': case '.jsx': case '.mjs': case '.cjs': return 'js';
    case '.html': case '.htm': case '.svg': case '.xml': return 'html';
    case '.json': return 'json';
    case '.md': return 'markdown';
    default: return 'plain';
  }
}

/**
 * A title in the form its file takes it: a single-quoted JS string escapes \ and ' (a line break, < > and a backtick are
 * refused by createApp before), HTML and SVG text escape & < > ", a JSON string is JSON's own, and Markdown escapes |
 * (a table cell) and \ (CommonMark's escape character), so the title reads as written in each.
 */
export function escapeTitle(title: string, target: TitleTarget): string {
  switch (target) {
    case 'js': return title.replace(/[\\']/g, '\\$&');
    case 'html': return title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    case 'json': return JSON.stringify(title).slice(1, -1);
    case 'markdown': return title.replace(/[\\|]/g, '\\$&');
    default: return title;
  }
}

/** The text with every token replaced. */
export function fillTokens(text: string, values: Record<Token, string>): string {
  return text.replace(/__APP_(NAME|TITLE|PORT|ENV)__/g, (t) => values[t as Token]);
}

export interface CreateOptions {
  name: string;
  /** The new app's folder: made if missing, refused unless empty. */
  folder: string;
  title?: string;
  /** A port of its own; by default the next free one in the registry. */
  port?: number;
  /** The kits step (default true): desktop-kit and pwa-kit packed into vendor/ by the app's scripts/kits-refresh.mjs. */
  kits?: boolean;
  /** pwa-kit's checkout for the kits step (default PWA_KIT_DIR, else pwa-kit beside the kit). */
  pwaKit?: string;
  /** The kit's root (its template/ and README.md); by default the running kit's. */
  root?: string;
  env?: NodeJS.ProcessEnv;
  /** Runs the kits step; by default node with the app's scripts/kits-refresh.mjs. */
  runKits?: (folder: string, args: string[]) => void;
  out?: (line: string) => void;
}

export interface CreateResult {
  folder: string;
  name: string;
  title: string;
  port: number;
  files: string[];
  /** Whether the kits step ran and packed both kits; false when it was skipped or failed. */
  kits: boolean;
  /** Why the kits step failed, when it did. */
  kitsProblem?: string;
}

const isEmptyOrMissing = (dir: string): boolean => !fs.existsSync(dir) || (fs.statSync(dir).isDirectory() && fs.readdirSync(dir).length === 0);

/** The template's files, relative, with / between folders. */
export function templateFiles(dir: string, rel = ''): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    if (SKIPPED.has(e.name)) continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...templateFiles(dir, r));
    else if (e.isFile()) out.push(r);
  }
  return out.sort();
}

/** Where a template file goes in the app: tokens filled in its path, and gitignore and env.example renamed at the root. */
export function targetPath(rel: string, values: Record<Token, string>): string {
  const filled = fillTokens(rel, values);
  return RENAMED[filled] ?? filled;
}

/** Makes the app. Throws before writing anything when the name, the port or the folder is refused. */
export function createApp(o: CreateOptions): CreateResult {
  const out = o.out ?? (() => {});
  const env = o.env ?? process.env;
  assertAppName(o.name);
  const title = (o.title ?? titleOf(o.name)).trim();
  if (!title || /[\r\n<>`]/.test(title)) throw new Error('desktop-kit create: the title is empty or holds a line break, < > or a backtick');
  const root = o.root ?? kitRoot();
  const template = path.join(root, 'template');
  if (!fs.existsSync(path.join(template, 'package.json'))) throw new Error(`desktop-kit create: no template at ${template}`);
  const used = portsInUse(fs.readFileSync(path.join(root, 'README.md'), 'utf8'));
  const port = o.port ?? nextFreePort(used.map((r) => r.port));
  assertPort(port, used);
  const folder = path.resolve(o.folder);
  if (!isEmptyOrMissing(folder)) throw new Error(`desktop-kit create: ${folder} is not empty`);

  const values: Record<Token, string> = { __APP_NAME__: o.name, __APP_TITLE__: title, __APP_PORT__: String(port), __APP_ENV__: envNameOf(o.name) };
  const files: string[] = [];
  for (const rel of templateFiles(template)) {
    const to = targetPath(rel, values);
    const bytes = fs.readFileSync(path.join(template, rel));
    const target = path.join(folder, ...to.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    // a file with a NUL byte is copied as it is; text gets its tokens filled, the title escaped for the kind of file
    const forFile = { ...values, __APP_TITLE__: escapeTitle(title, titleTargetOf(rel)) };
    fs.writeFileSync(target, bytes.includes(0) ? bytes : fillTokens(bytes.toString('utf8'), forFile));
    files.push(to);
  }
  out(`${title} (${o.name}) made in ${folder}, on http://127.0.0.1:${port}/`);

  const result: CreateResult = { folder, name: o.name, title, port, files, kits: false };
  if (o.kits === false) return result;
  const pwaKit = path.resolve(o.pwaKit ?? env.PWA_KIT_DIR ?? path.join(root, '..', 'pwa-kit'));
  // the running kit is built (its dist/ runs this), so it is packed as it is; pwa-kit is built first
  const args = ['--desktop-kit', root, '--pwa-kit', pwaKit, '--no-build=desktop-kit'];
  const runKits = o.runKits ?? ((cwd: string, a: string[]) => {
    execFileSync(process.execPath, [path.join(cwd, 'scripts', 'kits-refresh.mjs'), ...a], { cwd, stdio: 'inherit', env });
  });
  try {
    runKits(folder, args);
    result.kits = true;
  } catch (err) {
    result.kitsProblem = err instanceof Error ? err.message.split('\n')[0] : String(err);
  }
  return result;
}

/** What the person does next, as lines. */
export function nextSteps(r: CreateResult): string[] {
  const lines = [`cd ${r.folder}`];
  if (!r.kits) lines.push('npm run kits:refresh   (the kits into vendor/; --pwa-kit <dir> when pwa-kit is not beside desktop-kit)');
  lines.push(
    'npm install',
    'copy .env.example .env   (then the Firebase web config, README "The Firebase project")',
    'npm run check',
    'npm run dev',
    'git init',
  );
  lines.push(`and add a row to desktop-kit's README, "Ports": | ${escapeTitle(r.title, 'markdown')} | ${r.port} |`);
  return lines;
}
