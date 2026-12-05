import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isScraperError, Scraper, type PageSession } from '../../src/scraper/index.ts';

// npm run test:browser: the scraper in the installed Edge (Playwright's channel 'msedge', headless, started by
// Playwright over its pipe), against shop pages served here on 127.0.0.1. Nothing leaves the machine.
const filler = '<p>' + 'A brick set with many pieces, shown here so the page reads as a real product page. '.repeat(6) + '</p>';
const PAGES: Record<string, { status: number; html: string }> = {
  '/product': {
    status: 200,
    html: `<title>Castle 10305</title><script type="application/ld+json">{"@type":"Product","name":"Lion Knights' Castle","offers":{"price":"399.99","priceCurrency":"EUR"}}</script><h1>Lion Knights' Castle</h1>${filler}`,
  },
  '/search': {
    status: 200,
    html: `<title>Search</title><a class="card" href="/product">Lion Knights' Castle</a>${filler}`,
  },
  '/challenge': {
    status: 403,
    html: `<title>Just a moment...</title><p>Checking your browser.</p><script>setTimeout(() => { document.title = 'Results'; document.body.insertAdjacentHTML('beforeend', ${JSON.stringify(filler)}); }, 800)</script>`,
  },
  '/stuck': { status: 403, html: '<title>Just a moment...</title><p>Checking your browser.</p>' },
  '/captcha': { status: 200, html: `<title>Shop</title><form action="/errors/validateCaptcha"><input name="c"></form>${filler}` },
  '/down': { status: 503, html: `<title>Sorry</title><p>Service unavailable.</p>${filler}` },
  '/consent': {
    status: 200,
    html: `<title>Shop</title><div id="banner"><button id="accept" onclick="window.__accepted = true; document.getElementById('banner').remove()">Accept all</button></div>${filler}`,
  },
  '/reload': { status: 503, html: `<title></title><script>setTimeout(() => location.replace('/product'), 800)</script>` },
};

let server: http.Server;
let base: string;
let root: string;
let scraper: Scraper;

// A browser closing on a loaded machine can take longer than the kit's 15 s before it is left to itself: the tests wait.
const CLOSE_MS = 60_000;
const TEMP_PREFIX = 'dk-scraper-browser-';

/**
 * Removes this run's temporary profiles, retried while Windows still holds a file the closing Edge had open (EPERM,
 * EBUSY), and best effort: a folder left behind is reported, never a failure. Only a folder of this run's own, inside
 * the temp folder (containment by path, not by string prefix).
 */
function removeTemp(dir: string): void {
  const tmp = path.resolve(os.tmpdir());
  const target = path.resolve(dir);
  // path.relative is case-blind on Windows; a direct child of the temp folder is one plain segment, no '..', no drive
  const rel = path.relative(tmp, target);
  const directChild = rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel) && !rel.includes(path.sep);
  if (!directChild || !rel.startsWith(TEMP_PREFIX)) {
    console.warn(`not removed (not this run's temp folder): ${target}`);
    return;
  }
  try {
    fs.rmSync(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  } catch (e) {
    console.warn(`temp profile left behind, remove it later: ${target} (${(e as NodeJS.ErrnoException).code ?? (e as Error).message})`);
  }
}

const readProduct = ({ page }: PageSession) =>
  page.evaluate(() => {
    const ld = JSON.parse(document.querySelector('script[type="application/ld+json"]')?.textContent ?? '{}');
    return { title: ld.name ?? null, price: ld.offers?.price ?? null, currency: ld.offers?.priceCurrency ?? null, source: 'json-ld' };
  });

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const page = PAGES[new URL(req.url ?? '/', 'http://x').pathname];
    res.writeHead(page?.status ?? 404, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><body>${page?.html ?? 'not found'}</body></html>`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  root = fs.mkdtempSync(path.join(os.tmpdir(), TEMP_PREFIX));
  scraper = new Scraper({
    profileRoot: root,
    browsers: { default: ['msedge'] },
    headless: true,
    locale: 'en-US',
    pace: { minMs: 0, maxMs: 0 },
    timeouts: { navMs: 15_000, challengeMs: 8_000, closeMs: CLOSE_MS },
    idleCloseMs: 60_000,
  });
});

afterAll(async () => {
  await scraper?.close();
  await new Promise((resolve) => server?.close(resolve));
  if (root) removeTemp(root);
});

describe('the scraper in the installed Edge', () => {
  it('reads a product page into the one result shape, in an en-US browser', async () => {
    const r = await scraper.scrape(`${base}/product`, readProduct);
    expect(r).toEqual({ shop: '127.0.0.1', url: `${base}/product`, title: "Lion Knights' Castle", price: 399.99, currency: 'EUR', image: null, source: 'json-ld' });
    const language = await scraper.withPage(`${base}/product`, ({ page }) => page.evaluate(() => navigator.language));
    expect(language).toBe('en-US');
  });

  it('opens a search page, then the product page it links to, in one job', async () => {
    const found = await scraper.withPage(`${base}/search`, async (s) => {
      expect(await s.open(`${base}/search`)).toEqual({ ok: true, status: 200 });
      const href = await s.page.locator('a.card').first().getAttribute('href');
      expect(await s.open(new URL(href ?? '', base).toString())).toEqual({ ok: true, status: 200 });
      return readProduct(s);
    });
    expect(found.price).toBe('399.99');
  });

  it('waits out a challenge that clears, and calls one that never clears a bot check', async () => {
    await expect(scraper.withPage(`${base}/challenge`, (s) => s.open(`${base}/challenge`))).resolves.toEqual({ ok: true, status: 403 });
    const e = await scraper.scrape(`${base}/stuck`, readProduct).catch((x) => x);
    expect(isScraperError(e, 'bot-check')).toBe(true);
  });

  it('calls a captcha blocked and an unexplained 503 an HTTP error', async () => {
    expect(isScraperError(await scraper.scrape(`${base}/captcha`, readProduct).catch((x) => x), 'blocked')).toBe(true);
    const down = await scraper.scrape(`${base}/down`, readProduct).catch((x) => x);
    expect(isScraperError(down, 'http-error')).toBe(true);
    expect(down.status).toBe(503);
  });

  it('clicks the consent button when it shows', async () => {
    const accepted = await scraper.withPage(`${base}/consent`, async (s) => {
      await s.open(`${base}/consent`, { consent: '#accept' });
      return s.page.evaluate(() => (window as unknown as { __accepted?: boolean }).__accepted === true);
    });
    expect(accepted).toBe(true);
  });

  it('with realPageMinChars, waits for a near-empty bot check page to reload itself into the product', async () => {
    const waiting = new Scraper({
      profileRoot: path.join(root, 'second'),
      browsers: { default: ['msedge'] },
      headless: true,
      pace: { minMs: 0, maxMs: 0 },
      // BrickBudget's own window (BOT_CHECK_TIMEOUT_MS): on a loaded machine the page's 800 ms reload fired 4.4 s late
      timeouts: { challengeMs: 30_000, closeMs: CLOSE_MS },
      realPageMinChars: 200,
      idleCloseMs: 0,
    });
    // what happened, with timings, for the assertion's message
    const t0 = Date.now();
    const heard: string[] = [];
    const note = (line: string) => heard.push(`${Date.now() - t0} ms: ${line}`);
    try {
      const r = await waiting.withPage(`${base}/reload`, async (s) => {
        note('browser up');
        s.page.on('framenavigated', (f) => {
          if (f === s.page.mainFrame()) note(`navigated to ${f.url()}`);
        });
        const outcome = await s.open(`${base}/reload`, { report: note });
        note(`open: ${JSON.stringify(outcome)}`);
        return { outcome, url: s.page.url(), product: await readProduct(s) };
      });
      expect(r, heard.join('\n')).toMatchObject({ outcome: { ok: true, status: 503 }, url: `${base}/product`, product: { price: '399.99' } });
    } finally {
      await waiting.close();
    }
  });
});
