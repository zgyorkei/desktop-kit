import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

/** The Chromium build the installed playwright-core expects, from its browsers.json. */
export function chromiumBuild(from: string = process.cwd()): { revision: string; dirName: string } {
  const req = createRequire(path.join(path.resolve(from), 'package.json'));
  const browsersJson = path.join(path.dirname(req.resolve('playwright-core/package.json')), 'browsers.json');
  const list = (JSON.parse(fs.readFileSync(browsersJson, 'utf8')) as { browsers?: { name: string; revision?: string }[] }).browsers ?? [];
  const revision = list.find((b) => b.name === 'chromium')?.revision;
  if (!revision) throw new Error(`desktop-kit/scraper: no chromium revision in ${browsersJson}`);
  return { revision: String(revision), dirName: `chromium-${revision}` };
}

/** Playwright's per-user browser cache on this platform. */
export function playwrightCache(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, home = os.homedir()): string {
  if (platform === 'win32' && env.LOCALAPPDATA) return path.join(env.LOCALAPPDATA, 'ms-playwright');
  if (platform === 'darwin') return path.join(home, 'Library', 'Caches', 'ms-playwright');
  return path.join(env.XDG_CACHE_HOME || path.join(home, '.cache'), 'ms-playwright');
}

export interface StageChromiumOptions {
  /** The folder the installer carries as resources/ms-playwright (Brick Tracker: build-resources/ms-playwright). */
  target: string;
  /** Where playwright-core is resolved from (default: the current folder, the app's desktop package). */
  from?: string;
  /** Playwright's cache to copy from (default: playwrightCache()). */
  cache?: string;
  /** The app's own download, run only when neither the target nor the cache holds the build. */
  download?: (target: string, dirName: string) => void;
}

export interface StagedChromium {
  dir: string;
  revision: string;
  how: 'already-staged' | 'copied' | 'downloaded';
}

const complete = (dir: string): boolean => fs.existsSync(path.join(dir, 'INSTALLATION_COMPLETE'));

/**
 * Build time: stages the Chromium the pinned playwright-core expects into `target`, from where the installer build
 * copies it (lego-tracker's scripts/prepare-chromium.mjs). Copies from Playwright's cache; downloads nothing itself.
 * The bundled build is headed only (headless needs Playwright's separate headless shell, not staged).
 */
export function stageBundledChromium(o: StageChromiumOptions): StagedChromium {
  const { revision, dirName } = chromiumBuild(o.from);
  const dir = path.join(o.target, dirName);
  if (complete(dir)) return { dir, revision, how: 'already-staged' };
  fs.mkdirSync(o.target, { recursive: true });
  const cache = o.cache ?? playwrightCache();
  if (complete(path.join(cache, dirName))) {
    fs.cpSync(path.join(cache, dirName), dir, { recursive: true });
    return { dir, revision, how: 'copied' };
  }
  if (!o.download) {
    throw new Error(
      `desktop-kit/scraper: ${dirName} (the Chromium playwright-core expects) is neither in ${o.target} nor in Playwright's cache ${cache}; install it once with Playwright's own command, or pass download`
    );
  }
  o.download(o.target, dirName);
  if (!complete(dir)) throw new Error(`desktop-kit/scraper: the download did not leave a complete ${dirName} in ${o.target}`);
  return { dir, revision, how: 'downloaded' };
}
