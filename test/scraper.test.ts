import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BrowserContext, Page } from 'playwright-core';
import {
  browsersFor,
  isScraperError,
  launchArgs,
  openPage,
  parsePrice,
  playwrightCache,
  Scraper,
  ScraperError,
  shopOf,
  stageBundledChromium,
  toResult,
  useBundledChromium,
  type BrowserChoice,
  type LaunchRequest,
  type OpenSettings,
} from '../src/scraper/index.ts';

// No real browser here (test/browser/ drives the installed Edge): a fake page plays a shop by its link.
interface Site {
  status?: number;
  title?: string;
  text?: string;
  /** The title the page turns to when a challenge clears (waitForFunction). */
  clearsTo?: string;
  /** After this many reads, the text becomes `later` (a bot check reloading itself into the page). */
  laterAfter?: number;
  later?: string;
  captcha?: boolean;
  consent?: boolean;
}

class FakePage {
  current: Site = {};
  at = 'about:blank';
  reads = 0;
  consentClicked = 0;
  constructor(private readonly sites: Record<string, Site | null>) {}
  goto(url: string) {
    const site = this.sites[url];
    if (site === undefined || site === null) return Promise.resolve(null);
    this.current = { ...site };
    this.at = url;
    this.reads = 0;
    return Promise.resolve({ status: () => site.status ?? 200 });
  }
  title() {
    return Promise.resolve(this.current.title ?? 'Shop');
  }
  waitForFunction() {
    if (this.current.clearsTo) this.current.title = this.current.clearsTo;
    return Promise.resolve();
  }
  async waitForLoadState() {}
  evaluate() {
    this.reads++;
    if (this.current.laterAfter !== undefined && this.reads > this.current.laterAfter) return Promise.resolve(this.current.later ?? '');
    return Promise.resolve(this.current.text ?? 'x'.repeat(500));
  }
  locator(sel: string) {
    return {
      first: () => ({
        isVisible: () => Promise.resolve(sel === '#accept' && !!this.current.consent),
        click: () => {
          this.consentClicked++;
          return Promise.resolve();
        },
      }),
      count: () => Promise.resolve(sel.includes('validateCaptcha') && this.current.captcha ? 1 : 0),
    };
  }
  url() {
    return this.at;
  }
}

class FakeContext {
  closed = 0;
  private onClose: (() => void)[] = [];
  constructor(readonly page: FakePage) {}
  on(event: string, fn: () => void) {
    if (event === 'close') this.onClose.push(fn);
  }
  pages() {
    return [this.page];
  }
  newPage() {
    return Promise.resolve(this.page);
  }
  close() {
    this.closed++;
    return Promise.resolve();
  }
  closedByUser() {
    this.onClose.forEach((f) => f());
  }
}

const asPage = (p: FakePage) => p as unknown as Page;
const settings = (over: Partial<OpenSettings> = {}): OpenSettings => ({
  navMs: 1000,
  challengeMs: 40,
  realPageMinChars: 0,
  httpErrorBlocks: true,
  pace: async () => {},
  sleep: async () => {},
  ...over,
});

describe('the browser plan', () => {
  const plan = { default: ['chrome', 'msedge'] as BrowserChoice[], shops: [{ match: /(^|\.)amazon\.[a-z.]+$/, use: ['bundled'] as BrowserChoice[], name: 'Amazon' }, { match: 'idealo.de', use: ['msedge'] as BrowserChoice[] }] };

  it('gives a shop its rule, by a RegExp on the host or by a domain and its subdomains, else the default', () => {
    expect(browsersFor(plan, 'www.amazon.de')).toEqual({ use: ['bundled'], name: 'Amazon' });
    expect(browsersFor(plan, 'idealo.de')).toEqual({ use: ['msedge'], name: null });
    expect(browsersFor(plan, 'www.IDEALO.de')).toEqual({ use: ['msedge'], name: null });
    expect(browsersFor(plan, 'notidealo.de')).toEqual({ use: ['chrome', 'msedge'], name: null });
    expect(browsersFor(plan, 'www.lego.com')).toEqual({ use: ['chrome', 'msedge'], name: null });
  });

  it('refuses a debugging port or an inspector among the launch arguments, and keeps the window off-screen', () => {
    const args = launchArgs({ width: 1200, height: 860 }, ['--lang=en-US']);
    expect(args).toContain('--window-position=-32000,-32000');
    expect(args).toContain('--window-size=1200,860');
    expect(args).toContain('--disable-blink-features=AutomationControlled');
    expect(args.at(-1)).toBe('--lang=en-US');
    for (const bad of ['--remote-debugging-port=9222', '--remote-debugging-port', '--inspect=0', ' --inspect-brk', '--REMOTE-DEBUGGING-ADDRESS=0.0.0.0']) {
      expect(() => launchArgs({ width: 1, height: 1 }, [bad]), bad).toThrow(/refused launch argument/);
    }
  });
});

describe('errors and results', () => {
  it('names the shop and the reason, in words and as a code, across builds by its brand', () => {
    const e = new ScraperError('amazon.de', 'http-error', { status: 503 });
    expect(e.message).toBe('amazon.de: the shop answered with an HTTP error (HTTP 503)');
    expect(isScraperError(e)).toBe(true);
    expect(isScraperError(e, 'http-error')).toBe(true);
    expect(isScraperError(e, 'blocked')).toBe(false);
    expect(isScraperError(new Error('x'))).toBe(false);
    expect(new ScraperError('lego.com', 'browser-did-not-start', { detail: 'chrome: not found' }).message).toBe('lego.com: the browser did not start: chrome: not found');
    expect(shopOf('https://www.lego.com/hu-hu/product/1')).toBe('lego.com');
    expect(shopOf('not a link')).toBe('not a link');
  });

  it('reads prices as BrickBudget does: the last of two separators is the decimal, three digits after one are thousands', () => {
    const cases: [unknown, number | null][] = [
      ['38.990 Ft', 38990],
      ['1,299', 1299],
      ['35,5', 35.5],
      ['35.00', 35],
      ['1.234,56 €', 1234.56],
      ['1,234.56', 1234.56],
      ['1.234.567', 1234567],
      [12.5, 12.5],
      [0, null],
      ['free', null],
      [null, null],
    ];
    for (const [raw, want] of cases) expect(parsePrice(raw), String(raw)).toBe(want);
  });

  it('puts a reading into the one result shape', () => {
    expect(toResult('lego.com', 'https://lego.com/p', { title: '  Castle \n 10305 ', price: '399,99', currency: 'eur', image: '', source: 'json-ld' })).toEqual({
      shop: 'lego.com',
      url: 'https://lego.com/p',
      title: 'Castle 10305',
      price: 399.99,
      currency: 'EUR',
      image: null,
      source: 'json-ld',
    });
    expect(toResult('x', 'https://x/a', { url: 'https://x/b', currency: 'Ft' })).toMatchObject({ url: 'https://x/b', currency: null, price: null });
    expect(toResult('x', 'https://x/a', null)).toMatchObject({ shop: 'x', url: 'https://x/a', title: null });
  });
});

describe('opening a page', () => {
  it('fails as load-failed when nothing loads, and clicks a visible consent button on the way in', async () => {
    const page = new FakePage({ 'https://a.test/ok': { consent: true } });
    expect(await openPage(asPage(page), 'https://a.test/none', settings())).toEqual({ ok: false, reason: 'load-failed', status: null });
    expect(await openPage(asPage(page), 'https://a.test/ok', settings(), { consent: '#accept' })).toEqual({ ok: true, status: 200 });
    expect(page.consentClicked).toBe(1);
  });

  it('waits out a Cloudflare challenge served as a 403, and calls it a bot check when it never clears', async () => {
    const page = new FakePage({
      'https://c.test/clears': { status: 403, title: 'Just a moment...', clearsTo: 'Results' },
      'https://c.test/stays': { status: 403, title: 'Just a moment...' },
    });
    expect(await openPage(asPage(page), 'https://c.test/clears', settings())).toEqual({ ok: true, status: 403 });
    expect(await openPage(asPage(page), 'https://c.test/stays', settings())).toEqual({ ok: false, reason: 'bot-check', status: 403 });
  });

  it('calls a captcha, an Akamai block page or the app own check blocked', async () => {
    const page = new FakePage({
      'https://b.test/captcha': { captcha: true },
      'https://b.test/akamai': { text: 'Sorry! Something has gone wrong. Reference ID 0.46042e1f' },
      'https://b.test/app': {},
    });
    expect(await openPage(asPage(page), 'https://b.test/captcha', settings())).toMatchObject({ ok: false, reason: 'blocked' });
    expect(await openPage(asPage(page), 'https://b.test/akamai', settings())).toMatchObject({ ok: false, reason: 'blocked' });
    expect(await openPage(asPage(page), 'https://b.test/app', settings(), { blocked: () => Promise.resolve(true) })).toMatchObject({ ok: false, reason: 'blocked' });
  });

  it('calls an unexplained 5xx or 403 an HTTP error, unless the app reads such pages', async () => {
    const page = new FakePage({ 'https://h.test/down': { status: 503 }, 'https://h.test/gone': { status: 404 } });
    expect(await openPage(asPage(page), 'https://h.test/down', settings())).toEqual({ ok: false, reason: 'http-error', status: 503 });
    expect(await openPage(asPage(page), 'https://h.test/down', settings({ httpErrorBlocks: false }))).toEqual({ ok: true, status: 503 });
    expect(await openPage(asPage(page), 'https://h.test/gone', settings())).toEqual({ ok: true, status: 404 });
  });

  it('with realPageMinChars, waits for a near-empty bot check page to reload into the page, else calls it a bot check', async () => {
    const page = new FakePage({
      'https://r.test/reloads': { status: 503, text: '', laterAfter: 3, later: 'y'.repeat(300) },
      'https://r.test/never': { text: 'checking your browser' },
    });
    const s = settings({ realPageMinChars: 200 });
    // the 503 was the check, not the page: it does not count as an HTTP error once the page shows
    expect(await openPage(asPage(page), 'https://r.test/reloads', s)).toEqual({ ok: true, status: 503 });
    expect(await openPage(asPage(page), 'https://r.test/never', s)).toEqual({ ok: false, reason: 'bot-check', status: 200 });
  });
});

describe('the scraper', () => {
  let root: string;
  let launches: LaunchRequest[];
  let contexts: FakeContext[];
  let failing: Set<BrowserChoice>;
  let scraper: Scraper | null;
  const sites: Record<string, Site> = {
    'https://www.lego.com/p/1': { text: 'x'.repeat(300) },
    'https://www.amazon.de/dp/1': {},
    'https://www.lego.com/blocked': { captcha: true },
  };
  const launch = (r: LaunchRequest) => {
    launches.push(r);
    if (failing.has(r.choice)) return Promise.reject(new Error(`browserType.launchPersistentContext: ${r.choice} is not installed\nCall log: ...`));
    const c = new FakeContext(new FakePage(sites));
    contexts.push(c);
    return Promise.resolve(c as unknown as BrowserContext);
  };
  const make = (over: Partial<ConstructorParameters<typeof Scraper>[0]> = {}) =>
    (scraper = new Scraper({
      profileRoot: root,
      browsers: { default: ['chrome', 'msedge'], shops: [{ match: /(^|\.)amazon\.[a-z.]+$/, use: ['bundled'], name: 'Amazon' }] },
      pace: { minMs: 0, maxMs: 0 },
      launch,
      warn: () => {},
      ...over,
    }));
  const readTitle = () => Promise.resolve({ title: 'A set', price: '19,99', currency: 'EUR' });

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'dk-scraper-'));
    launches = [];
    contexts = [];
    failing = new Set();
    scraper = null;
  });
  afterEach(async () => {
    await scraper?.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('reads each shop in its own browser: the installed ones in order, Amazon in the bundled one, each with its own profile', async () => {
    failing.add('chrome');
    const s = make();
    const lego = await s.scrape('https://www.lego.com/p/1', readTitle);
    expect(lego).toEqual({ shop: 'lego.com', url: 'https://www.lego.com/p/1', title: 'A set', price: 19.99, currency: 'EUR', image: null, source: null });
    const amazon = await s.withPage('https://www.amazon.de/dp/1', (p) => Promise.resolve([p.shop, p.browser]));
    expect(amazon).toEqual(['Amazon', 'bundled']);
    expect(launches.map((l) => [l.choice, l.profileDir])).toEqual([
      ['chrome', path.join(root, 'chrome')],
      ['msedge', path.join(root, 'msedge')],
      ['bundled', path.join(root, 'bundled')],
    ]);
    expect(launches[0]).toMatchObject({ headless: false, timeoutMs: 60_000 });
    // the open Edge serves the next lego.com job; the failed Chrome is not tried again
    await s.scrape('https://www.lego.com/p/1', readTitle);
    expect(launches).toHaveLength(3);
  });

  it('keeps an app its own profile folders', async () => {
    const s = make({ profileDir: (c) => path.join(root, `product-lookup-${c === 'bundled' ? 'chromium' : c}`) });
    await s.withPage('https://www.amazon.de/dp/1', () => Promise.resolve(null));
    expect(launches[0].profileDir).toBe(path.join(root, 'product-lookup-chromium'));
  });

  it('fails as browser-did-not-start naming the shop and each browser, fails the next job at once, and tries again after the retry window', async () => {
    failing.add('chrome').add('msedge');
    let t = 0;
    const s = make({ now: () => t, launchRetryMs: 1000 });
    const e1 = (await s.scrape('https://www.lego.com/p/1', readTitle).catch((e: unknown) => e)) as ScraperError;
    expect(isScraperError(e1, 'browser-did-not-start')).toBe(true);
    expect(e1.message).toBe(
      'lego.com: the browser did not start: chrome: browserType.launchPersistentContext: chrome is not installed | msedge: browserType.launchPersistentContext: msedge is not installed'
    );
    t = 500;
    await expect(s.scrape('https://www.lego.com/p/1', readTitle)).rejects.toThrow(/did not start/);
    expect(launches).toHaveLength(2);
    t = 2000;
    failing.clear();
    await expect(s.scrape('https://www.lego.com/p/1', readTitle)).resolves.toMatchObject({ price: 19.99 });
    expect(launches.map((l) => l.choice)).toEqual(['chrome', 'msedge', 'chrome']);
  });

  it('runs one job at a time, in order, and says when a newcomer waits', async () => {
    const s = make();
    let running = 0;
    let most = 0;
    const order: string[] = [];
    const heard: string[] = [];
    const job = (name: string) => async () => {
      running++;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 10));
      order.push(name);
      running--;
    };
    await Promise.all([
      s.withPage('https://www.lego.com/p/1', job('a')),
      s.withPage('https://www.lego.com/p/1', job('b'), { report: (l) => heard.push(l) }),
      s.withPage('https://www.amazon.de/dp/1', job('c')),
    ]);
    expect(order).toEqual(['a', 'b', 'c']);
    expect(most).toBe(1);
    expect(heard[0]).toBe('Waiting for a page that is already being read to finish...');
    expect(s.waiting).toBe(0);
  });

  it('gives up a job past its limit, closes the browsers, and runs the next job in a new one', async () => {
    const s = make();
    const e = (await s.withPage('https://www.lego.com/p/1', () => new Promise(() => {}), { limitMs: 20 }).catch((x: unknown) => x)) as ScraperError;
    expect(isScraperError(e, 'timed-out')).toBe(true);
    expect(e.message).toBe('lego.com: reading the page took too long, so it was given up');
    expect(contexts[0].closed).toBe(1);
    await expect(s.scrape('https://www.lego.com/p/1', readTitle)).resolves.toMatchObject({ shop: 'lego.com' });
    expect(launches).toHaveLength(2);
  });

  it('closes the browsers after every job with idleCloseMs 0, and after a quiet moment otherwise', async () => {
    const each = make({ idleCloseMs: 0 });
    await each.scrape('https://www.lego.com/p/1', readTitle);
    expect(contexts[0].closed).toBe(1);
    await each.scrape('https://www.lego.com/p/1', readTitle);
    expect(launches).toHaveLength(2);
    await each.close();

    const quiet = make({ idleCloseMs: 30 });
    await quiet.scrape('https://www.lego.com/p/1', readTitle);
    expect(contexts[2].closed).toBe(0);
    await new Promise((r) => setTimeout(r, 80));
    expect(contexts[2].closed).toBe(1);
  });

  it('starts a new browser when the user closed the open one', async () => {
    const s = make();
    await s.scrape('https://www.lego.com/p/1', readTitle);
    contexts[0].closedByUser();
    await s.scrape('https://www.lego.com/p/1', readTitle);
    expect(launches).toHaveLength(2);
  });

  it('refuses a link that is not http or https, and turns a blocked page into a ScraperError naming the shop', async () => {
    const s = make();
    for (const bad of ['ftp://lego.com/x', 'not a link']) {
      const e = await s.scrape(bad, readTitle).catch((x: unknown) => x);
      expect(isScraperError(e, 'invalid-url'), bad).toBe(true);
    }
    expect(launches).toHaveLength(0);
    const e = (await s.scrape('https://www.lego.com/blocked', readTitle).catch((x: unknown) => x)) as ScraperError;
    expect(isScraperError(e, 'blocked')).toBe(true);
    expect(e.shop).toBe('lego.com');
    expect(() => make({ args: ['--remote-debugging-port=0'] })).toThrow(/refused launch argument --remote-debugging-port/);
  });
});

describe('the bundled Chromium', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dk-chromium-'));
    const core = path.join(dir, 'app', 'node_modules', 'playwright-core');
    fs.mkdirSync(core, { recursive: true });
    fs.writeFileSync(path.join(dir, 'app', 'package.json'), '{"name":"app"}');
    fs.writeFileSync(path.join(core, 'package.json'), '{"name":"playwright-core","version":"1.64.1","main":"index.js"}');
    fs.writeFileSync(path.join(core, 'browsers.json'), JSON.stringify({ browsers: [{ name: 'firefox', revision: '9' }, { name: 'chromium', revision: '1234' }] }));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const cached = () => {
    const c = path.join(dir, 'cache', 'chromium-1234');
    fs.mkdirSync(path.join(c, 'chrome-win'), { recursive: true });
    fs.writeFileSync(path.join(c, 'chrome-win', 'chrome.txt'), 'stand-in');
    fs.writeFileSync(path.join(c, 'INSTALLATION_COMPLETE'), '');
  };

  it('stages the revision playwright-core expects from the cache, once, and never downloads by itself', () => {
    const target = path.join(dir, 'build-resources', 'ms-playwright');
    const from = path.join(dir, 'app');
    expect(() => stageBundledChromium({ target, from, cache: path.join(dir, 'cache') })).toThrow(/chromium-1234 .* neither in/);
    cached();
    expect(stageBundledChromium({ target, from, cache: path.join(dir, 'cache') })).toEqual({ dir: path.join(target, 'chromium-1234'), revision: '1234', how: 'copied' });
    expect(fs.readFileSync(path.join(target, 'chromium-1234', 'chrome-win', 'chrome.txt'), 'utf8')).toBe('stand-in');
    expect(stageBundledChromium({ target, from, cache: path.join(dir, 'cache') }).how).toBe('already-staged');
  });

  it("runs the app's own download only when neither the target nor the cache holds it, and checks what it left", () => {
    const target = path.join(dir, 'res');
    const from = path.join(dir, 'app');
    const calls: string[] = [];
    const download = (t: string, name: string) => {
      calls.push(name);
      fs.mkdirSync(path.join(t, name), { recursive: true });
      fs.writeFileSync(path.join(t, name, 'INSTALLATION_COMPLETE'), '');
    };
    expect(stageBundledChromium({ target, from, cache: path.join(dir, 'none'), download }).how).toBe('downloaded');
    expect(calls).toEqual(['chromium-1234']);
    expect(() => stageBundledChromium({ target: path.join(dir, 'res2'), from, cache: path.join(dir, 'none'), download: () => {} })).toThrow(/did not leave a complete/);
  });

  it('points Playwright at the staged folder only when it exists, and finds the cache per platform', () => {
    const env: NodeJS.ProcessEnv = {};
    expect(useBundledChromium(path.join(dir, 'missing'), env)).toBe(false);
    expect(env.PLAYWRIGHT_BROWSERS_PATH).toBeUndefined();
    expect(useBundledChromium(dir, env)).toBe(true);
    expect(env.PLAYWRIGHT_BROWSERS_PATH).toBe(dir);
    expect(playwrightCache({ LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' }, 'win32', 'C:\\Users\\u')).toBe(path.join('C:\\Users\\u\\AppData\\Local', 'ms-playwright'));
    expect(playwrightCache({}, 'darwin', '/Users/u')).toBe(path.join('/Users/u', 'Library', 'Caches', 'ms-playwright'));
    expect(playwrightCache({}, 'linux', '/home/u')).toBe(path.join('/home/u', '.cache', 'ms-playwright'));
  });
});
