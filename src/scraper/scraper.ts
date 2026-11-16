import path from 'node:path';
import type { BrowserContext, Page } from 'playwright-core';
import { browsersFor, DEFAULT_PLAN, launchArgs, playwrightLaunch, type BrowserChoice, type BrowserPlan, type Launch } from './browsers';
import { httpUrl, isScraperError, ScraperError, shopOf } from './errors';
import { openPage, type OpenOptions, type OpenOutcome, type OpenSettings } from './open';
import { toResult, type ScrapeReading, type ScrapeResult } from './result';

export interface ScraperTimeouts {
  /** A browser's start (a persistent profile starts in seconds even on a busy machine). */
  launchMs: number;
  navMs: number;
  /** How long a Cloudflare challenge or a self-reloading bot check may take to turn into the page. */
  challengeMs: number;
  /** One job, start to finish, from when its turn comes; past it the job is given up and the browsers closed. */
  jobMs: number;
  /** A browser that never finishes closing is left to itself after this long. */
  closeMs: number;
}

export const DEFAULT_TIMEOUTS: ScraperTimeouts = { launchMs: 60_000, navMs: 30_000, challengeMs: 40_000, jobMs: 4 * 60_000, closeMs: 15_000 };

export interface ScraperOptions {
  /** Each browser's persistent profile goes in `<profileRoot>/<choice>`, so consent and clearance cookies survive. */
  profileRoot: string;
  /** Another folder per browser (BrickBudget keeps `product-lookup-<channel>` in its userData). */
  profileDir?: (choice: BrowserChoice) => string;
  /** Which browsers read which shop (default: the installed Chrome, then Edge, then a bundled Chromium). */
  browsers?: BrowserPlan;
  /** Default false: a real window parked off-screen (Cloudflare never cleared in headless mode). */
  headless?: boolean;
  /** The browser's language (Brick Tracker: 'en-US'; otherwise the system's). */
  locale?: string;
  /** More launch arguments; a debugging port or an inspector flag is refused. */
  args?: string[];
  windowSize?: { width: number; height: number };
  timeouts?: Partial<ScraperTimeouts>;
  /** Close the browsers after this long without a job (default 2 min); 0 closes them after every job. */
  idleCloseMs?: number;
  /** A browser that failed to start is not tried again for this long (default 1 min); jobs fail at once instead. */
  launchRetryMs?: number;
  /** The person-paced gap before each page load (default 1.5 to 3.5 s). */
  pace?: { minMs: number; maxMs: number };
  /** See OpenSettings.realPageMinChars (default 0, off; BrickBudget: 200). */
  realPageMinChars?: number;
  /** See OpenSettings.httpErrorBlocks (default true). */
  httpErrorBlocks?: boolean;
  /** Tests: the browser start, the clock, the randomness and the waits. */
  launch?: Launch;
  now?: () => number;
  random?: () => number;
  sleep?: (ms: number) => Promise<void>;
  warn?: (line: string) => void;
}

/** What a job gets: one page in the shop's browser, opened by the kit's rules. */
export interface PageSession {
  readonly page: Page;
  readonly shop: string;
  readonly browser: BrowserChoice;
  open(url: string, options?: OpenOptions): Promise<OpenOutcome>;
  report(line: string): void;
}

export interface JobOptions {
  /** This job's limit, instead of timeouts.jobMs (longer for a job that reads many pages). */
  limitMs?: number;
  report?: (line: string) => void;
}

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const firstLine = (e: unknown): string => String((e as Error)?.message ?? e).split('\n')[0];

function withTimeout<T>(p: Promise<T>, ms: number, error: () => Error): Promise<T> {
  if (!(ms > 0) || !Number.isFinite(ms)) return p;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(error()), ms);
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

/**
 * The shared scraper: one job at a time across every browser (a profile can be open only once, and one page at a
 * time is the polite pace), each shop in the browser its rule names, the browsers kept open between jobs and closed
 * when idle. Brick Tracker's PlaywrightScraper and BrickBudget's product lookup, made one.
 */
export class Scraper {
  private readonly contexts = new Map<BrowserChoice, Promise<BrowserContext>>();
  private readonly failed = new Map<BrowserChoice, { at: number; why: string }>();
  private readonly t: ScraperTimeouts;
  private readonly args: string[];
  private readonly launch: Launch;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly settings: OpenSettings;
  private queue: Promise<unknown> = Promise.resolve();
  private pending = 0;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly o: ScraperOptions) {
    this.t = { ...DEFAULT_TIMEOUTS, ...o.timeouts };
    this.args = launchArgs(o.windowSize ?? { width: 1280, height: 900 }, o.args);
    this.launch = o.launch ?? playwrightLaunch;
    this.now = o.now ?? Date.now;
    this.sleep = o.sleep ?? realSleep;
    const pace = o.pace ?? { minMs: 1500, maxMs: 3500 };
    const random = o.random ?? Math.random;
    this.settings = {
      navMs: this.t.navMs,
      challengeMs: this.t.challengeMs,
      realPageMinChars: o.realPageMinChars ?? 0,
      httpErrorBlocks: o.httpErrorBlocks ?? true,
      pace: () => this.sleep(pace.minMs + random() * Math.max(0, pace.maxMs - pace.minMs)),
      sleep: this.sleep,
    };
  }

  /** Jobs queued or running, so a newcomer can say it waits its turn. */
  get waiting(): number {
    return this.pending;
  }

  /** The browser for a link's shop, by the plan, and the shop's name in messages. */
  shopFor(url: string): { shop: string; use: BrowserChoice[] } {
    const target = httpUrl(url);
    if (!target) throw new ScraperError(shopOf(url), 'invalid-url');
    const { use, name } = browsersFor(this.o.browsers ?? DEFAULT_PLAN, target.hostname);
    return { shop: name ?? shopOf(url), use };
  }

  /**
   * Runs `work` with a page in the browser for `url`'s shop, after the jobs before it. The page is not opened: the
   * job opens what it needs (a search, then a product page) with `session.open`. Rejects with a ScraperError for an
   * invalid link, a browser that did not start, or a job past its limit.
   */
  withPage<T>(url: string, work: (session: PageSession) => Promise<T>, options: JobOptions = {}): Promise<T> {
    let target: { shop: string; use: BrowserChoice[] };
    try {
      target = this.shopFor(url);
    } catch (e) {
      return Promise.reject(e);
    }
    const { shop, use } = target;
    const report = options.report ?? (() => {});
    if (this.pending > 0) report('Waiting for a page that is already being read to finish...');
    return this.enqueue(shop, options.limitMs ?? this.t.jobMs, async () => {
      this.clearIdle();
      const { context, choice } = await this.contextFor(use, shop, report);
      try {
        const page = context.pages()[0] ?? (await context.newPage());
        return await work({
          page,
          shop,
          browser: choice,
          open: (u, oo) => openPage(page, u, this.settings, { report, ...oo }),
          report,
        });
      } finally {
        await this.afterJob();
      }
    });
  }

  /** Opens `url` and reads it with `read`: the result in the one shape, or a ScraperError naming the shop and why. */
  scrape(url: string, read: (session: PageSession) => Promise<ScrapeReading | null>, options: OpenOptions & JobOptions = {}): Promise<ScrapeResult> {
    return this.withPage(
      url,
      async (s) => {
        const outcome = await s.open(url, options);
        if (!outcome.ok) throw new ScraperError(s.shop, outcome.reason, { status: outcome.status });
        const reading = await read(s);
        let at = url;
        try {
          at = s.page.url() || url;
        } catch {
          // a page closed by the user keeps the link asked for
        }
        return toResult(s.shop, at, reading);
      },
      options
    );
  }

  /** Closes every browser (as the app quits, and when idle). */
  async close(): Promise<void> {
    this.clearIdle();
    const all = [...this.contexts.values()];
    this.contexts.clear();
    await Promise.all(all.map((p) => p.then((c) => this.closeContext(c), () => {})));
  }

  private enqueue<T>(shop: string, limitMs: number, job: () => Promise<T>): Promise<T> {
    this.pending++;
    const run = this.queue
      .then(() =>
        withTimeout(job(), limitMs, () => new ScraperError(shop, 'timed-out')).catch(async (e) => {
          // a browser that stopped answering cannot hold up the jobs after it
          if (isScraperError(e, 'timed-out')) await this.close();
          throw e;
        })
      )
      .finally(() => {
        this.pending--;
      });
    this.queue = run.catch(() => {});
    return run;
  }

  private async contextFor(use: BrowserChoice[], shop: string, report: (line: string) => void): Promise<{ context: BrowserContext; choice: BrowserChoice }> {
    for (const choice of use) {
      const open = this.contexts.get(choice);
      if (open) return { context: await open, choice };
    }
    const failures: string[] = [];
    for (const choice of use) {
      const last = this.failed.get(choice);
      if (last && this.now() - last.at < (this.o.launchRetryMs ?? 60_000)) {
        failures.push(`${choice}: ${last.why}`);
        continue;
      }
      report('Starting the browser...');
      try {
        return { context: await this.launchOne(choice), choice };
      } catch (e) {
        failures.push(`${choice}: ${firstLine(e)}`);
      }
    }
    throw new ScraperError(shop, 'browser-did-not-start', { detail: failures.join(' | ') });
  }

  private launchOne(choice: BrowserChoice): Promise<BrowserContext> {
    const profileDir = this.o.profileDir?.(choice) ?? path.join(this.o.profileRoot, choice);
    const p: Promise<BrowserContext> = this.launch({
      choice,
      profileDir,
      timeoutMs: this.t.launchMs,
      headless: this.o.headless ?? false,
      locale: this.o.locale,
      args: this.args,
    }).then(
      (context) => {
        this.failed.delete(choice);
        // closed by the user (an on-screen window) or by the browser itself: the next job starts a new one
        context.on('close', () => {
          if (this.contexts.get(choice) === p) this.contexts.delete(choice);
        });
        return context;
      },
      (e) => {
        this.contexts.delete(choice);
        this.failed.set(choice, { at: this.now(), why: firstLine(e) });
        throw e;
      }
    );
    this.contexts.set(choice, p);
    return p;
  }

  private async afterJob(): Promise<void> {
    const idle = this.o.idleCloseMs ?? 2 * 60_000;
    if (idle <= 0) return this.close();
    this.clearIdle();
    this.idleTimer = setTimeout(() => void this.close(), idle);
    this.idleTimer.unref?.();
  }

  private clearIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  private closeContext(c: BrowserContext): Promise<void> {
    return withTimeout(c.close(), this.t.closeMs, () => new Error('A scraper browser did not finish closing; left to itself')).catch((e) =>
      (this.o.warn ?? console.warn)(firstLine(e))
    );
  }
}
