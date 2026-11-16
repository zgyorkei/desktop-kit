/** What a scrape found, the same shape in every app. */
export interface ScrapeResult {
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
export type ScrapeReading = Partial<Omit<ScrapeResult, 'shop' | 'url' | 'price'>> & { price?: number | string | null; url?: string | null };

/**
 * A price from a page's text or number; null when there is none or it is not above 0. With both separators, the last
 * one is the decimal ("1.234,56"); with one, three digits after it are thousands ("38.990", "1,299"), others decimals.
 * BrickBudget's rule, from its product lookups.
 */
export function parsePrice(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? raw : null;
  if (typeof raw !== 'string') return null;
  let s = raw.replace(/[^\d.,]/g, '');
  if (!/\d/.test(s)) return null;
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    const decimal = lastDot > lastComma ? '.' : ',';
    s = s.split(decimal === '.' ? ',' : '.').join('').replace(decimal, '.');
  } else if (lastDot >= 0 || lastComma >= 0) {
    const parts = s.split(lastDot >= 0 ? '.' : ',');
    s = parts.length > 2 || parts[parts.length - 1].length === 3 ? parts.join('') : parts.join('.');
  }
  const n = parseFloat(s);
  return Number.isFinite(n) && n > 0 ? n : null;
}

const text = (v: unknown): string | null => (typeof v === 'string' && v.replace(/\s+/g, ' ').trim()) || null;

/** The reading as a ScrapeResult: text trimmed, the price parsed, the currency upper-cased when it is a code. */
export function toResult(shop: string, url: string, reading: ScrapeReading | null | undefined): ScrapeResult {
  const r = reading ?? {};
  const currency = text(r.currency)?.toUpperCase() ?? null;
  return {
    shop,
    url: text(r.url) ?? url,
    title: text(r.title),
    price: parsePrice(r.price),
    currency: currency && /^[A-Z]{3}$/.test(currency) ? currency : null,
    image: text(r.image),
    source: text(r.source),
  };
}
