/** Why a scrape failed, as a code an app can branch on (an HTTP route answers 503 for 'browser-did-not-start'). */
export type ScrapeFailure =
  | 'invalid-url'
  | 'browser-did-not-start'
  | 'load-failed'
  | 'bot-check'
  | 'blocked'
  | 'http-error'
  | 'timed-out';

const WHY: Record<ScrapeFailure, string> = {
  'invalid-url': 'the link is not a valid http or https address',
  'browser-did-not-start': 'the browser did not start',
  'load-failed': 'the page did not load in time',
  'bot-check': "the shop's bot check never let the browser through",
  blocked: 'the shop blocked the browser (a bot check or an error page instead of the page)',
  'http-error': 'the shop answered with an HTTP error',
  'timed-out': 'reading the page took too long, so it was given up',
};

// A brand rather than instanceof alone: an app can load the ESM and the CommonJS build side by side.
const BRAND = Symbol.for('desktop-kit.scraper.error');

/** A failed scrape: names the shop and the reason, in words and as a code. */
export class ScraperError extends Error {
  readonly shop: string;
  readonly reason: ScrapeFailure;
  readonly status: number | null;
  readonly detail: string | null;

  constructor(shop: string, reason: ScrapeFailure, extra: { status?: number | null; detail?: string | null } = {}) {
    const status = extra.status ?? null;
    const detail = extra.detail ?? null;
    super(`${shop}: ${WHY[reason]}${status ? ` (HTTP ${status})` : ''}${detail ? `: ${detail}` : ''}`);
    this.name = 'ScraperError';
    Object.defineProperty(this, BRAND, { value: true });
    this.shop = shop;
    this.reason = reason;
    this.status = status;
    this.detail = detail;
  }
}

export function isScraperError(e: unknown, reason?: ScrapeFailure): e is ScraperError {
  const brand = typeof e === 'object' && e !== null && (e as Record<symbol, unknown>)[BRAND] === true;
  return brand && (reason === undefined || (e as ScraperError).reason === reason);
}

/** The shop's name in messages: the link's host without "www.", or the link itself when it is not one. */
export function shopOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '') || url.slice(0, 60);
  } catch {
    return url.slice(0, 60);
  }
}

/** The link as a URL, when it is http or https; null otherwise. */
export function httpUrl(url: string): URL | null {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u : null;
  } catch {
    return null;
  }
}
