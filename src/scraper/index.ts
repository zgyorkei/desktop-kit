// desktop-kit/scraper: the one Playwright scraping module (main process). playwright-core is the app's own
// (an optional peer dependency), loaded on the first launch, never when this part is imported.
export { Scraper, DEFAULT_TIMEOUTS, type ScraperOptions, type ScraperTimeouts, type PageSession, type JobOptions } from './scraper';
export {
  browsersFor,
  DEFAULT_PLAN,
  launchArgs,
  playwrightLaunch,
  useBundledChromium,
  revealWindow,
  type BrowserChoice,
  type BrowserPlan,
  type ShopRule,
  type Launch,
  type LaunchRequest,
} from './browsers';
export { openPage, type OpenOptions, type OpenOutcome, type OpenSettings } from './open';
export { ScraperError, isScraperError, shopOf, type ScrapeFailure } from './errors';
export { parsePrice, toResult, type ScrapeResult, type ScrapeReading } from './result';
export { stageBundledChromium, chromiumBuild, playwrightCache, type StageChromiumOptions, type StagedChromium } from './stage';
