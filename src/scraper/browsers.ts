import fs from 'node:fs';
import type { BrowserContext, Page } from 'playwright-core';

/**
 * Which browser reads a shop: an installed one (Chrome or Edge, by Playwright's channel) or the Chromium the app
 * ships in its installer ('bundled', Playwright's own build: Brick Tracker's, kept because Amazon served its 503 page
 * to the installed Chrome).
 */
export type BrowserChoice = 'chrome' | 'msedge' | 'bundled';

/** A shop's own browsers, tried in order. `match`: a RegExp on the host, or a domain (itself and its subdomains). */
export interface ShopRule {
  match: string | RegExp;
  use: BrowserChoice[];
  /** The shop's name in messages (default: the host without "www."). */
  name?: string;
}

export interface BrowserPlan {
  /** Tried in order for every shop no rule names. */
  default: BrowserChoice[];
  shops?: ShopRule[];
}

/** BrickBudget's order: the installed Chrome, the installed Edge, then a bundled Chromium if there is one. */
export const DEFAULT_PLAN: BrowserPlan = { default: ['chrome', 'msedge', 'bundled'] };

const matches = (rule: ShopRule, host: string): boolean =>
  typeof rule.match === 'string'
    ? host === rule.match.toLowerCase() || host.endsWith(`.${rule.match.toLowerCase()}`)
    : rule.match.test(host);

/** The browsers for a host, in order, and the rule's name for the shop if it gives one. */
export function browsersFor(plan: BrowserPlan, host: string): { use: BrowserChoice[]; name: string | null } {
  const h = host.toLowerCase();
  const rule = plan.shops?.find((r) => matches(r, h));
  const use = rule?.use.length ? rule.use : plan.default;
  if (!use.length) throw new Error('desktop-kit/scraper: the browser plan names no browser');
  return { use, name: rule?.name ?? null };
}

export interface LaunchRequest {
  choice: BrowserChoice;
  profileDir: string;
  timeoutMs: number;
  headless: boolean;
  locale?: string;
  args: string[];
}

/** Starts one browser with its persistent profile. Tests pass their own. */
export type Launch = (request: LaunchRequest) => Promise<BrowserContext>;

// Never through a debugging port or an inspector: Playwright talks to the browser over its pipe.
const FORBIDDEN_ARG = /^--(remote-debugging-port|remote-debugging-address|inspect|inspect-brk|inspect-port)(=|$)/i;

/**
 * The launch arguments both apps settled on in live trials: a real window parked off-screen (Cloudflare never cleared
 * in headless mode), no automation tells, no first-run pages. Throws on a debugging port or an inspector flag.
 */
export function launchArgs(windowSize: { width: number; height: number }, extra: string[] = []): string[] {
  const bad = extra.find((a) => FORBIDDEN_ARG.test(a.trim()));
  if (bad) throw new Error(`desktop-kit/scraper: refused launch argument ${bad.split('=')[0]}: browsers are driven over Playwright's pipe only`);
  return [
    '--window-position=-32000,-32000',
    `--window-size=${windowSize.width},${windowSize.height}`,
    '--disable-blink-features=AutomationControlled',
    '--no-first-run',
    '--no-default-browser-check',
    '--mute-audio',
    ...extra,
  ];
}

/**
 * Playwright's launch, loaded on first use, not when the kit is imported: Playwright reads where the bundled Chromium
 * lives (PLAYWRIGHT_BROWSERS_PATH) when its module loads, and the packaged app sets it at start (useBundledChromium).
 */
export const playwrightLaunch: Launch = async (r) => {
  const { chromium } = await import('playwright-core');
  return chromium.launchPersistentContext(r.profileDir, {
    channel: r.choice === 'bundled' ? undefined : r.choice,
    headless: r.headless,
    timeout: r.timeoutMs,
    // Sets Accept-Language and navigator.languages together (Amazon.de serves en-US normally, not hu or de).
    locale: r.locale,
    // The real window size, not an emulated viewport (an automation tell in a headed browser).
    viewport: null,
    args: r.args,
    // Without this the browser sets navigator.webdriver and shows "controlled by automated software".
    ignoreDefaultArgs: ['--enable-automation'],
  });
};

/**
 * Points Playwright at the Chromium staged into the installer (stageBundledChromium), e.g.
 * `path.join(process.resourcesPath, 'ms-playwright')`. Call it at start, before the first scrape; false (and nothing
 * set) when the folder is not there, as in development, where Playwright's own cache is used.
 */
export function useBundledChromium(folder: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!fs.existsSync(folder)) return false;
  env.PLAYWRIGHT_BROWSERS_PATH = folder;
  return true;
}

/**
 * Brings the off-screen window into view, so the user can get past a consent wall or an "are you human" check
 * (BrickBudget's interactive lookups). Through Playwright's own session with the browser, over its pipe.
 */
export async function revealWindow(page: Page, bounds = { left: 120, top: 80, width: 1200, height: 860 }): Promise<void> {
  try {
    const cdp = await page.context().newCDPSession(page);
    const { windowId } = (await cdp.send('Browser.getWindowForTarget')) as { windowId: number };
    await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
    await cdp.send('Browser.setWindowBounds', { windowId, bounds });
  } catch {
    // a headless browser or a closed page has no window to move
  }
  await page.bringToFront().catch(() => {});
}
