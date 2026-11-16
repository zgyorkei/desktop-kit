import type { Page } from 'playwright-core';

/** What opening a page came to. A failure's reason is a ScrapeFailure. */
export type OpenOutcome =
  | { ok: true; status: number | null }
  | { ok: false; reason: 'load-failed' | 'bot-check' | 'blocked' | 'http-error'; status: number | null };

/** Per page: how to get past the shop's own walls. */
export interface OpenOptions {
  /** A cookie banner's accept button (clicked when visible), or the app's own consent step (shop-teacher's acceptConsent). */
  consent?: string | ((page: Page) => Promise<void>);
  /** The app's own blocked-page check on top of the kit's (shop-teacher's isBlockedPage). */
  blocked?: (page: Page) => Promise<boolean>;
  /** Hears what is happening, in words, for the user to follow along. */
  report?: (line: string) => void;
}

export interface OpenSettings {
  navMs: number;
  challengeMs: number;
  /** >0: a page with less visible text is a bot check still reloading itself (idealo.de's Akamai); wait for more. */
  realPageMinChars: number;
  /** A 5xx or 403 answer that no challenge explains counts as blocked (Amazon's 503 apology page). */
  httpErrorBlocks: boolean;
  /** The person-paced gap before each page load. */
  pace: () => Promise<void>;
  sleep: (ms: number) => Promise<void>;
}

// Cloudflare's interstitial; served as a 403 that stays the response status after it clears
const CHALLENGE_TITLE = /just a moment|attention required/i;
const CAPTCHA_FORM = 'form[action*="validateCaptcha"], #challenge-form';
/** Akamai's block page: "Sorry! Something has gone wrong ... reference ID 0.46042e1f...". */
const isAkamaiBlock = (text: string): boolean => /something has gone wrong/i.test(text) && /reference (id|#)/i.test(text);

const titleOf = (page: Page): Promise<string> => page.title().catch(() => '');

/** The page's visible text; '' while it navigates. Each read is bounded, so one made mid-navigation cannot use up a wait. */
function textOf(page: Page, ms = 3000): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<string>((resolve) => {
    timer = setTimeout(() => resolve(''), ms);
  });
  const read = page.evaluate(() => (document.body ? document.body.innerText : '')).catch(() => '');
  return Promise.race([read, late]).finally(() => clearTimeout(timer));
}

/**
 * Loads `url` in `page` and waits out what stands between the browser and the page: a Cloudflare challenge, a bot
 * check that reloads itself, a cookie banner. From Brick Tracker's and BrickBudget's scrapers, which each found these
 * in live trials.
 */
export async function openPage(page: Page, url: string, s: OpenSettings, o: OpenOptions = {}): Promise<OpenOutcome> {
  const report = o.report ?? (() => {});
  await s.pace();
  report(`Loading ${hostOf(url)}...`);
  const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: s.navMs }).catch(() => null);
  if (!resp) {
    report('The page did not load in time');
    return { ok: false, reason: 'load-failed', status: null };
  }
  const status = resp.status();

  let waited = false;
  if (CHALLENGE_TITLE.test(await titleOf(page))) {
    waited = true;
    report('The shop is checking the browser first (bot protection); waiting for the real page...');
    await page
      .waitForFunction(() => !/just a moment|attention required/i.test(document.title), null, { timeout: s.challengeMs })
      .catch(() => {});
    await page.waitForLoadState('domcontentloaded').catch(() => {});
  }

  if (s.realPageMinChars > 0 && (await textOf(page)).trim().length <= s.realPageMinChars) {
    waited = true;
    report('The shop is checking the browser first (bot protection); waiting for the real page...');
    const deadline = Date.now() + s.challengeMs;
    let real = false;
    while (!real && Date.now() < deadline) {
      await s.sleep(1000);
      real = (await textOf(page)).trim().length > s.realPageMinChars;
    }
    if (!real) {
      report(`The shop's bot check never let the browser through (HTTP ${status})`);
      return { ok: false, reason: 'bot-check', status };
    }
    await page.waitForLoadState('domcontentloaded').catch(() => {});
  }

  if (typeof o.consent === 'string') {
    const button = page.locator(o.consent).first();
    if (await button.isVisible().catch(() => false)) await button.click().catch(() => {});
  } else if (o.consent) {
    await o.consent(page).catch(() => {});
  }

  if (CHALLENGE_TITLE.test(await titleOf(page))) {
    report("The shop's bot check never let the browser through");
    return { ok: false, reason: 'bot-check', status };
  }
  const captcha = await page.locator(CAPTCHA_FORM).count().catch(() => 0);
  if (captcha > 0 || isAkamaiBlock(await textOf(page)) || (o.blocked && (await o.blocked(page).catch(() => false)))) {
    report('The shop blocked the browser (a bot check or an error page instead of the page)');
    return { ok: false, reason: 'blocked', status };
  }
  if (s.httpErrorBlocks && !waited && (status >= 500 || status === 403)) {
    report(`The shop answered HTTP ${status}`);
    return { ok: false, reason: 'http-error', status };
  }
  return { ok: true, status };
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};
