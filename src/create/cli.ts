import { createApp, nextSteps } from './index';

// The CLI bin/desktop-kit.mjs runs: desktop-kit create <name> [folder] (README, "A new app").

export interface CreateCliOptions {
  env?: NodeJS.ProcessEnv;
  out?: (line: string) => void;
  err?: (line: string) => void;
  /** The kit's root, for the tests. */
  root?: string;
  /** Runs the kits step, for the tests. */
  runKits?: (folder: string, args: string[]) => void;
}

export const USAGE = [
  'desktop-kit create <name> [folder] [--title "<title>"] [--port <port>] [--pwa-kit <dir>] [--no-kits]',
  '  <name>       the app\'s id: lower case letters, digits and hyphens (at most 42)',
  '  [folder]     where it is made (default ./<name>); made if missing, refused unless empty',
  '  --title      the name a person sees (default from <name>: brick-tracker gives Brick Tracker)',
  '  --port       its loopback port (default the next free one in the README\'s "Ports", from 47341 in steps of 10)',
  '  --pwa-kit    pwa-kit\'s checkout for the kits step (default PWA_KIT_DIR, else pwa-kit beside desktop-kit)',
  '  --no-kits    skips the kits step (desktop-kit and pwa-kit packed into vendor/); run npm run kits:refresh later',
];

/** Runs one command; resolves with the exit code (the work is all synchronous: the promise is for the bin's `await`). */
export function main(argv: string[], o: CreateCliOptions = {}): Promise<number> {
  return new Promise((resolve) => resolve(run(argv, o)));
}

function run(argv: string[], o: CreateCliOptions): number {
  const out = o.out ?? ((l: string) => console.log(l));
  const err = o.err ?? ((l: string) => console.error(l));
  const [cmd, ...rest] = argv;
  if (cmd === undefined || cmd === 'help' || cmd === '--help' || cmd === '-h') {
    USAGE.forEach((l) => out(l));
    return cmd === undefined ? 1 : 0;
  }
  if (cmd !== 'create') {
    err(`desktop-kit: unknown command ${JSON.stringify(cmd)}`);
    USAGE.forEach((l) => err(l));
    return 1;
  }

  const positional: string[] = [];
  let title: string | undefined;
  let port: number | undefined;
  let pwaKit: string | undefined;
  let kits = true;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    const value = (): string => {
      const v = rest[++i];
      if (v === undefined || v.startsWith('--')) throw new Error(`desktop-kit create: ${a} needs a value`);
      return v;
    };
    try {
      if (a === '--title') title = value();
      else if (a === '--port') port = Number(value());
      else if (a === '--pwa-kit') pwaKit = value();
      else if (a === '--no-kits') kits = false;
      else if (a.startsWith('--')) throw new Error(`desktop-kit create: unknown option ${a}`);
      else positional.push(a);
    } catch (e) {
      err(e instanceof Error ? e.message : String(e));
      return 1;
    }
  }
  const [name, folder, extra] = positional;
  if (name === undefined || extra !== undefined) {
    err(name === undefined ? 'desktop-kit create: the app\'s name is missing' : `desktop-kit create: one folder only (${extra} is one too many)`);
    USAGE.forEach((l) => err(l));
    return 1;
  }

  try {
    const r = createApp({
      name, folder: folder ?? name, title, port, kits, pwaKit,
      ...(o.root ? { root: o.root } : {}), ...(o.env ? { env: o.env } : {}), ...(o.runKits ? { runKits: o.runKits } : {}), out,
    });
    out(`${r.files.length} files written`);
    if (kits && !r.kits) err(`the kits step failed: ${r.kitsProblem ?? 'no reason given'}`);
    out('next:');
    nextSteps(r).forEach((l) => out(`  ${l}`));
    return 0;
  } catch (e) {
    err(e instanceof Error ? e.message : String(e));
    return 1;
  }
}
