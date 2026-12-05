import { BrowserContext, Page } from 'playwright-core';

/**
 * Which browser reads a shop: an installed one (Chrome or Edge, by Playwright's channel) or the Chromium the app
 * ships in its installer ('bundled', Playwright's own build: Brick Tracker's, kept because Amazon served its 503 page
 * to the installed Chrome).
 */
type BrowserChoice = 'chrome' | 'msedge' | 'bundled';
/** A shop's own browsers, tried in order. `match`: a RegExp on the host, or a domain (itself and its subdomains). */
interface ShopRule {
    match: string | RegExp;
    use: BrowserChoice[];
    /** The shop's name in messages (default: the host without "www."). */
    name?: string;
}
interface BrowserPlan {
    /** Tried in order for every shop no rule names. */
    default: BrowserChoice[];
    shops?: ShopRule[];
}
/** BrickBudget's order: the installed Chrome, the installed Edge, then a bundled Chromium if there is one. */
declare const DEFAULT_PLAN: BrowserPlan;
/** The browsers for a host, in order, and the rule's name for the shop if it gives one. */
declare function browsersFor(plan: BrowserPlan, host: string): {
    use: BrowserChoice[];
    name: string | null;
};
interface LaunchRequest {
    choice: BrowserChoice;
    profileDir: string;
    timeoutMs: number;
    headless: boolean;
    locale?: string;
    args: string[];
}
/** Starts one browser with its persistent profile. Tests pass their own. */
type Launch = (request: LaunchRequest) => Promise<BrowserContext>;
/**
 * The launch arguments both apps settled on in live trials: a real window parked off-screen (Cloudflare never cleared
 * in headless mode), no automation tells, no first-run pages. Throws on a debugging port or an inspector flag.
 */
declare function launchArgs(windowSize: {
    width: number;
    height: number;
}, extra?: string[]): string[];
/**
 * Playwright's launch, loaded on first use, not when the kit is imported: Playwright reads where the bundled Chromium
 * lives (PLAYWRIGHT_BROWSERS_PATH) when its module loads, and the packaged app sets it at start (useBundledChromium).
 */
declare const playwrightLaunch: Launch;
/**
 * Points Playwright at the Chromium staged into the installer (stageBundledChromium), e.g.
 * `path.join(process.resourcesPath, 'ms-playwright')`. Call it at start, before the first scrape; false (and nothing
 * set) when the folder is not there, as in development, where Playwright's own cache is used.
 */
declare function useBundledChromium(folder: string, env?: NodeJS.ProcessEnv): boolean;
/**
 * Brings the off-screen window into view, so the user can get past a consent wall or an "are you human" check
 * (BrickBudget's interactive lookups). Through Playwright's own session with the browser, over its pipe.
 */
declare function revealWindow(page: Page, bounds?: {
    left: number;
    top: number;
    width: number;
    height: number;
}): Promise<void>;

/** What opening a page came to. A failure's reason is a ScrapeFailure. */
type OpenOutcome = {
    ok: true;
    status: number | null;
} | {
    ok: false;
    reason: 'load-failed' | 'bot-check' | 'blocked' | 'http-error';
    status: number | null;
};
/** Per page: how to get past the shop's own walls. */
interface OpenOptions {
    /** A cookie banner's accept button (clicked when visible), or the app's own consent step (shop-teacher's acceptConsent). */
    consent?: string | ((page: Page) => Promise<void>);
    /** The app's own blocked-page check on top of the kit's (shop-teacher's isBlockedPage). */
    blocked?: (page: Page) => Promise<boolean>;
    /** Hears what is happening, in words, for the user to follow along. */
    report?: (line: string) => void;
}
interface OpenSettings {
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
/**
 * Loads `url` in `page` and waits out what stands between the browser and the page: a Cloudflare challenge, a bot
 * check that reloads itself, a cookie banner. From Brick Tracker's and BrickBudget's scrapers, which each found these
 * in live trials.
 */
declare function openPage(page: Page, url: string, s: OpenSettings, o?: OpenOptions): Promise<OpenOutcome>;

/** What a scrape found, the same shape in every app. */
interface ScrapeResult {
    /** The shop's name (its host without "www.", or its rule's name). */
    shop: string;
    /** The page the result was read from, after any redirect. */
    url: string;
    title: string | null;
    price: number | null;
    /** ISO 4217 (EUR, HUF, ...), when the page says. */
    currency: string | null;
    image: string | null;
    /** Where the price came from: 'json-ld', 'meta', 'microdata', 'recipe', a shop's own name. */
    source: string | null;
}
/** What an app's reader returns: any of the fields; price may be the page's text ("38.990 Ft"). */
type ScrapeReading = Partial<Omit<ScrapeResult, 'shop' | 'url' | 'price'>> & {
    price?: number | string | null;
    url?: string | null;
};
/**
 * A price from a page's text or number; null when there is none or it is not above 0. With both separators, the last
 * one is the decimal ("1.234,56"); with one, three digits after it are thousands ("38.990", "1,299"), others decimals.
 * BrickBudget's rule, from its product lookups.
 */
declare function parsePrice(raw: unknown): number | null;
/** The reading as a ScrapeResult: text trimmed, the price parsed, the currency upper-cased when it is a code. */
declare function toResult(shop: string, url: string, reading: ScrapeReading | null | undefined): ScrapeResult;

interface ScraperTimeouts {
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
declare const DEFAULT_TIMEOUTS: ScraperTimeouts;
interface ScraperOptions {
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
    windowSize?: {
        width: number;
        height: number;
    };
    timeouts?: Partial<ScraperTimeouts>;
    /** Close the browsers after this long without a job (default 2 min); 0 closes them after every job. */
    idleCloseMs?: number;
    /** A browser that failed to start is not tried again for this long (default 1 min); jobs fail at once instead. */
    launchRetryMs?: number;
    /** The person-paced gap before each page load (default 1.5 to 3.5 s). */
    pace?: {
        minMs: number;
        maxMs: number;
    };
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
interface PageSession {
    readonly page: Page;
    readonly shop: string;
    readonly browser: BrowserChoice;
    open(url: string, options?: OpenOptions): Promise<OpenOutcome>;
    report(line: string): void;
}
interface JobOptions {
    /** This job's limit, instead of timeouts.jobMs (longer for a job that reads many pages). */
    limitMs?: number;
    report?: (line: string) => void;
}
/**
 * The shared scraper: one job at a time across every browser (a profile can be open only once, and one page at a
 * time is the polite pace), each shop in the browser its rule names, the browsers kept open between jobs and closed
 * when idle. Brick Tracker's PlaywrightScraper and BrickBudget's product lookup, made one.
 */
declare class Scraper {
    private readonly o;
    private readonly contexts;
    private readonly failed;
    private readonly t;
    private readonly args;
    private readonly launch;
    private readonly now;
    private readonly sleep;
    private readonly settings;
    private queue;
    private pending;
    private idleTimer;
    constructor(o: ScraperOptions);
    /** Jobs queued or running, so a newcomer can say it waits its turn. */
    get waiting(): number;
    /** The browser for a link's shop, by the plan, and the shop's name in messages. */
    shopFor(url: string): {
        shop: string;
        use: BrowserChoice[];
    };
    /**
     * Runs `work` with a page in the browser for `url`'s shop, after the jobs before it. The page is not opened: the
     * job opens what it needs (a search, then a product page) with `session.open`. Rejects with a ScraperError for an
     * invalid link, a browser that did not start, or a job past its limit.
     */
    withPage<T>(url: string, work: (session: PageSession) => Promise<T>, options?: JobOptions): Promise<T>;
    /** Opens `url` and reads it with `read`: the result in the one shape, or a ScraperError naming the shop and why. */
    scrape(url: string, read: (session: PageSession) => Promise<ScrapeReading | null>, options?: OpenOptions & JobOptions): Promise<ScrapeResult>;
    /** Closes every browser (as the app quits, and when idle). */
    close(): Promise<void>;
    private enqueue;
    private contextFor;
    private launchOne;
    private afterJob;
    private clearIdle;
    private closeContext;
}

/** Why a scrape failed, as a code an app can branch on (an HTTP route answers 503 for 'browser-did-not-start'). */
type ScrapeFailure = 'invalid-url' | 'browser-did-not-start' | 'load-failed' | 'bot-check' | 'blocked' | 'http-error' | 'timed-out';
/** A failed scrape: names the shop and the reason, in words and as a code. */
declare class ScraperError extends Error {
    readonly shop: string;
    readonly reason: ScrapeFailure;
    readonly status: number | null;
    readonly detail: string | null;
    constructor(shop: string, reason: ScrapeFailure, extra?: {
        status?: number | null;
        detail?: string | null;
    });
}
declare function isScraperError(e: unknown, reason?: ScrapeFailure): e is ScraperError;
/** The shop's name in messages: the link's host without "www.", or the link itself when it is not one. */
declare function shopOf(url: string): string;

/** The Chromium build the installed playwright-core expects, from its browsers.json. */
declare function chromiumBuild(from?: string): {
    revision: string;
    dirName: string;
};
/** Playwright's per-user browser cache on this platform. */
declare function playwrightCache(env?: NodeJS.ProcessEnv, platform?: NodeJS.Platform, home?: string): string;
interface StageChromiumOptions {
    /** The folder the installer carries as resources/ms-playwright (Brick Tracker: build-resources/ms-playwright). */
    target: string;
    /** Where playwright-core is resolved from (default: the current folder, the app's desktop package). */
    from?: string;
    /** Playwright's cache to copy from (default: playwrightCache()). */
    cache?: string;
    /** The app's own download, run only when neither the target nor the cache holds the build. */
    download?: (target: string, dirName: string) => void;
}
interface StagedChromium {
    dir: string;
    revision: string;
    how: 'already-staged' | 'copied' | 'downloaded';
}
/**
 * Build time: stages the Chromium the pinned playwright-core expects into `target`, from where the installer build
 * copies it (lego-tracker's scripts/prepare-chromium.mjs). Copies from Playwright's cache; downloads nothing itself.
 * The bundled build is headed only (headless needs Playwright's separate headless shell, not staged).
 */
declare function stageBundledChromium(o: StageChromiumOptions): StagedChromium;

export { DEFAULT_PLAN, DEFAULT_TIMEOUTS, Scraper, ScraperError, browsersFor, chromiumBuild, isScraperError, launchArgs, openPage, parsePrice, playwrightCache, playwrightLaunch, revealWindow, shopOf, stageBundledChromium, toResult, useBundledChromium };
export type { BrowserChoice, BrowserPlan, JobOptions, Launch, LaunchRequest, OpenOptions, OpenOutcome, OpenSettings, PageSession, ScrapeFailure, ScrapeReading, ScrapeResult, ScraperOptions, ScraperTimeouts, ShopRule, StageChromiumOptions, StagedChromium };
