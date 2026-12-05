"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/scraper/index.ts
var scraper_exports = {};
__export(scraper_exports, {
  DEFAULT_PLAN: () => DEFAULT_PLAN,
  DEFAULT_TIMEOUTS: () => DEFAULT_TIMEOUTS,
  Scraper: () => Scraper,
  ScraperError: () => ScraperError,
  browsersFor: () => browsersFor,
  chromiumBuild: () => chromiumBuild,
  isScraperError: () => isScraperError,
  launchArgs: () => launchArgs,
  openPage: () => openPage,
  parsePrice: () => parsePrice,
  playwrightCache: () => playwrightCache,
  playwrightLaunch: () => playwrightLaunch,
  revealWindow: () => revealWindow,
  shopOf: () => shopOf,
  stageBundledChromium: () => stageBundledChromium,
  toResult: () => toResult,
  useBundledChromium: () => useBundledChromium
});
module.exports = __toCommonJS(scraper_exports);

// src/scraper/scraper.ts
var import_node_path = __toESM(require("path"), 1);

// src/scraper/browsers.ts
var import_node_fs = __toESM(require("fs"), 1);
var DEFAULT_PLAN = { default: ["chrome", "msedge", "bundled"] };
var matches = (rule, host) => typeof rule.match === "string" ? host === rule.match.toLowerCase() || host.endsWith(`.${rule.match.toLowerCase()}`) : rule.match.test(host);
function browsersFor(plan, host) {
  const h = host.toLowerCase();
  const rule = plan.shops?.find((r) => matches(r, h));
  const use = rule?.use.length ? rule.use : plan.default;
  if (!use.length) throw new Error("desktop-kit/scraper: the browser plan names no browser");
  return { use, name: rule?.name ?? null };
}
var FORBIDDEN_ARG = /^--(remote-debugging-port|remote-debugging-address|inspect|inspect-brk|inspect-port)(=|$)/i;
function launchArgs(windowSize, extra = []) {
  const bad = extra.find((a) => FORBIDDEN_ARG.test(a.trim()));
  if (bad) throw new Error(`desktop-kit/scraper: refused launch argument ${bad.split("=")[0]}: browsers are driven over Playwright's pipe only`);
  return [
    "--window-position=-32000,-32000",
    `--window-size=${windowSize.width},${windowSize.height}`,
    "--disable-blink-features=AutomationControlled",
    "--no-first-run",
    "--no-default-browser-check",
    "--mute-audio",
    ...extra
  ];
}
var playwrightLaunch = async (r) => {
  const { chromium } = await import("playwright-core");
  return chromium.launchPersistentContext(r.profileDir, {
    channel: r.choice === "bundled" ? void 0 : r.choice,
    headless: r.headless,
    timeout: r.timeoutMs,
    // Sets Accept-Language and navigator.languages together (Amazon.de serves en-US normally, not hu or de).
    locale: r.locale,
    // The real window size, not an emulated viewport (an automation tell in a headed browser).
    viewport: null,
    args: r.args,
    // Without this the browser sets navigator.webdriver and shows "controlled by automated software".
    ignoreDefaultArgs: ["--enable-automation"]
  });
};
function useBundledChromium(folder, env = process.env) {
  if (!import_node_fs.default.existsSync(folder)) return false;
  env.PLAYWRIGHT_BROWSERS_PATH = folder;
  return true;
}
async function revealWindow(page, bounds = { left: 120, top: 80, width: 1200, height: 860 }) {
  try {
    const cdp = await page.context().newCDPSession(page);
    const { windowId } = await cdp.send("Browser.getWindowForTarget");
    await cdp.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } });
    await cdp.send("Browser.setWindowBounds", { windowId, bounds });
  } catch {
  }
  await page.bringToFront().catch(() => {
  });
}

// src/scraper/errors.ts
var WHY = {
  "invalid-url": "the link is not a valid http or https address",
  "browser-did-not-start": "the browser did not start",
  "load-failed": "the page did not load in time",
  "bot-check": "the shop's bot check never let the browser through",
  blocked: "the shop blocked the browser (a bot check or an error page instead of the page)",
  "http-error": "the shop answered with an HTTP error",
  "timed-out": "reading the page took too long, so it was given up"
};
var BRAND = /* @__PURE__ */ Symbol.for("desktop-kit.scraper.error");
var ScraperError = class extends Error {
  shop;
  reason;
  status;
  detail;
  constructor(shop, reason, extra = {}) {
    const status = extra.status ?? null;
    const detail = extra.detail ?? null;
    super(`${shop}: ${WHY[reason]}${status ? ` (HTTP ${status})` : ""}${detail ? `: ${detail}` : ""}`);
    this.name = "ScraperError";
    Object.defineProperty(this, BRAND, { value: true });
    this.shop = shop;
    this.reason = reason;
    this.status = status;
    this.detail = detail;
  }
};
function isScraperError(e, reason) {
  const brand = typeof e === "object" && e !== null && e[BRAND] === true;
  return brand && (reason === void 0 || e.reason === reason);
}
function shopOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "") || url.slice(0, 60);
  } catch {
    return url.slice(0, 60);
  }
}
function httpUrl(url) {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u : null;
  } catch {
    return null;
  }
}

// src/scraper/open.ts
var CHALLENGE_TITLE = /just a moment|attention required/i;
var CAPTCHA_FORM = 'form[action*="validateCaptcha"], #challenge-form';
var isAkamaiBlock = (text2) => /something has gone wrong/i.test(text2) && /reference (id|#)/i.test(text2);
var titleOf = (page) => page.title().catch(() => "");
function textOf(page, ms = 3e3) {
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve(""), ms);
  });
  const read = page.evaluate(() => document.body ? document.body.innerText : "").catch(() => "");
  return Promise.race([read, late]).finally(() => clearTimeout(timer));
}
async function openPage(page, url, s, o = {}) {
  const report = o.report ?? (() => {
  });
  await s.pace();
  report(`Loading ${hostOf(url)}...`);
  const resp = await page.goto(url, { waitUntil: "domcontentloaded", timeout: s.navMs }).catch(() => null);
  if (!resp) {
    report("The page did not load in time");
    return { ok: false, reason: "load-failed", status: null };
  }
  const status = resp.status();
  let waited = false;
  if (CHALLENGE_TITLE.test(await titleOf(page))) {
    waited = true;
    report("The shop is checking the browser first (bot protection); waiting for the real page...");
    await page.waitForFunction(() => !/just a moment|attention required/i.test(document.title), null, { timeout: s.challengeMs }).catch(() => {
    });
    await page.waitForLoadState("domcontentloaded").catch(() => {
    });
  }
  if (s.realPageMinChars > 0 && (await textOf(page)).trim().length <= s.realPageMinChars) {
    waited = true;
    report("The shop is checking the browser first (bot protection); waiting for the real page...");
    const deadline = Date.now() + s.challengeMs;
    let real = false;
    while (!real && Date.now() < deadline) {
      await s.sleep(1e3);
      real = (await textOf(page)).trim().length > s.realPageMinChars;
    }
    if (!real) {
      report(`The shop's bot check never let the browser through (HTTP ${status})`);
      return { ok: false, reason: "bot-check", status };
    }
    await page.waitForLoadState("domcontentloaded").catch(() => {
    });
  }
  if (typeof o.consent === "string") {
    const button = page.locator(o.consent).first();
    if (await button.isVisible().catch(() => false)) await button.click().catch(() => {
    });
  } else if (o.consent) {
    await o.consent(page).catch(() => {
    });
  }
  if (CHALLENGE_TITLE.test(await titleOf(page))) {
    report("The shop's bot check never let the browser through");
    return { ok: false, reason: "bot-check", status };
  }
  const captcha = await page.locator(CAPTCHA_FORM).count().catch(() => 0);
  if (captcha > 0 || isAkamaiBlock(await textOf(page)) || o.blocked && await o.blocked(page).catch(() => false)) {
    report("The shop blocked the browser (a bot check or an error page instead of the page)");
    return { ok: false, reason: "blocked", status };
  }
  if (s.httpErrorBlocks && !waited && (status >= 500 || status === 403)) {
    report(`The shop answered HTTP ${status}`);
    return { ok: false, reason: "http-error", status };
  }
  return { ok: true, status };
}
var hostOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

// src/scraper/result.ts
function parsePrice(raw) {
  if (typeof raw === "number") return Number.isFinite(raw) && raw > 0 ? raw : null;
  if (typeof raw !== "string") return null;
  let s = raw.replace(/[^\d.,]/g, "");
  if (!/\d/.test(s)) return null;
  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  if (lastDot >= 0 && lastComma >= 0) {
    const decimal = lastDot > lastComma ? "." : ",";
    s = s.split(decimal === "." ? "," : ".").join("").replace(decimal, ".");
  } else if (lastDot >= 0 || lastComma >= 0) {
    const parts = s.split(lastDot >= 0 ? "." : ",");
    s = parts.length > 2 || parts[parts.length - 1].length === 3 ? parts.join("") : parts.join(".");
  }
  const n = parseFloat(s);
  return Number.isFinite(n) && n > 0 ? n : null;
}
var text = (v) => typeof v === "string" && v.replace(/\s+/g, " ").trim() || null;
function toResult(shop, url, reading) {
  const r = reading ?? {};
  const currency = text(r.currency)?.toUpperCase() ?? null;
  return {
    shop,
    url: text(r.url) ?? url,
    title: text(r.title),
    price: parsePrice(r.price),
    currency: currency && /^[A-Z]{3}$/.test(currency) ? currency : null,
    image: text(r.image),
    source: text(r.source)
  };
}

// src/scraper/scraper.ts
var DEFAULT_TIMEOUTS = { launchMs: 6e4, navMs: 3e4, challengeMs: 4e4, jobMs: 4 * 6e4, closeMs: 15e3 };
var realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
var firstLine = (e) => String(e?.message ?? e).split("\n")[0];
function withTimeout(p, ms, error) {
  if (!(ms > 0) || !Number.isFinite(ms)) return p;
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(error()), ms);
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}
var Scraper = class {
  constructor(o) {
    this.o = o;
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
      sleep: this.sleep
    };
  }
  o;
  contexts = /* @__PURE__ */ new Map();
  failed = /* @__PURE__ */ new Map();
  t;
  args;
  launch;
  now;
  sleep;
  settings;
  queue = Promise.resolve();
  pending = 0;
  idleTimer = null;
  /** Jobs queued or running, so a newcomer can say it waits its turn. */
  get waiting() {
    return this.pending;
  }
  /** The browser for a link's shop, by the plan, and the shop's name in messages. */
  shopFor(url) {
    const target = httpUrl(url);
    if (!target) throw new ScraperError(shopOf(url), "invalid-url");
    const { use, name } = browsersFor(this.o.browsers ?? DEFAULT_PLAN, target.hostname);
    return { shop: name ?? shopOf(url), use };
  }
  /**
   * Runs `work` with a page in the browser for `url`'s shop, after the jobs before it. The page is not opened: the
   * job opens what it needs (a search, then a product page) with `session.open`. Rejects with a ScraperError for an
   * invalid link, a browser that did not start, or a job past its limit.
   */
  withPage(url, work, options = {}) {
    let target;
    try {
      target = this.shopFor(url);
    } catch (e) {
      return Promise.reject(e);
    }
    const { shop, use } = target;
    const report = options.report ?? (() => {
    });
    if (this.pending > 0) report("Waiting for a page that is already being read to finish...");
    return this.enqueue(shop, options.limitMs ?? this.t.jobMs, async () => {
      this.clearIdle();
      const { context, choice } = await this.contextFor(use, shop, report);
      try {
        const page = context.pages()[0] ?? await context.newPage();
        return await work({
          page,
          shop,
          browser: choice,
          open: (u, oo) => openPage(page, u, this.settings, { report, ...oo }),
          report
        });
      } finally {
        await this.afterJob();
      }
    });
  }
  /** Opens `url` and reads it with `read`: the result in the one shape, or a ScraperError naming the shop and why. */
  scrape(url, read, options = {}) {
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
        }
        return toResult(s.shop, at, reading);
      },
      options
    );
  }
  /** Closes every browser (as the app quits, and when idle). */
  async close() {
    this.clearIdle();
    const all = [...this.contexts.values()];
    this.contexts.clear();
    await Promise.all(all.map((p) => p.then((c) => this.closeContext(c), () => {
    })));
  }
  enqueue(shop, limitMs, job) {
    this.pending++;
    const run = this.queue.then(
      () => withTimeout(job(), limitMs, () => new ScraperError(shop, "timed-out")).catch(async (e) => {
        if (isScraperError(e, "timed-out")) await this.close();
        throw e;
      })
    ).finally(() => {
      this.pending--;
    });
    this.queue = run.catch(() => {
    });
    return run;
  }
  async contextFor(use, shop, report) {
    for (const choice of use) {
      const open = this.contexts.get(choice);
      if (open) return { context: await open, choice };
    }
    const failures = [];
    for (const choice of use) {
      const last = this.failed.get(choice);
      if (last && this.now() - last.at < (this.o.launchRetryMs ?? 6e4)) {
        failures.push(`${choice}: ${last.why}`);
        continue;
      }
      report("Starting the browser...");
      try {
        return { context: await this.launchOne(choice), choice };
      } catch (e) {
        failures.push(`${choice}: ${firstLine(e)}`);
      }
    }
    throw new ScraperError(shop, "browser-did-not-start", { detail: failures.join(" | ") });
  }
  launchOne(choice) {
    const profileDir = this.o.profileDir?.(choice) ?? import_node_path.default.join(this.o.profileRoot, choice);
    const p = this.launch({
      choice,
      profileDir,
      timeoutMs: this.t.launchMs,
      headless: this.o.headless ?? false,
      locale: this.o.locale,
      args: this.args
    }).then(
      (context) => {
        this.failed.delete(choice);
        context.on("close", () => {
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
  async afterJob() {
    const idle = this.o.idleCloseMs ?? 2 * 6e4;
    if (idle <= 0) return this.close();
    this.clearIdle();
    this.idleTimer = setTimeout(() => void this.close(), idle);
    this.idleTimer.unref?.();
  }
  clearIdle() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }
  closeContext(c) {
    return withTimeout(c.close(), this.t.closeMs, () => new Error("A scraper browser did not finish closing; left to itself")).catch(
      (e) => (this.o.warn ?? console.warn)(firstLine(e))
    );
  }
};

// src/scraper/stage.ts
var import_node_fs2 = __toESM(require("fs"), 1);
var import_node_module = require("module");
var import_node_os = __toESM(require("os"), 1);
var import_node_path2 = __toESM(require("path"), 1);
function chromiumBuild(from = process.cwd()) {
  const req = (0, import_node_module.createRequire)(import_node_path2.default.join(import_node_path2.default.resolve(from), "package.json"));
  const browsersJson = import_node_path2.default.join(import_node_path2.default.dirname(req.resolve("playwright-core/package.json")), "browsers.json");
  const list = JSON.parse(import_node_fs2.default.readFileSync(browsersJson, "utf8")).browsers ?? [];
  const revision = list.find((b) => b.name === "chromium")?.revision;
  if (!revision) throw new Error(`desktop-kit/scraper: no chromium revision in ${browsersJson}`);
  return { revision: String(revision), dirName: `chromium-${revision}` };
}
function playwrightCache(env = process.env, platform = process.platform, home = import_node_os.default.homedir()) {
  if (platform === "win32" && env.LOCALAPPDATA) return import_node_path2.default.join(env.LOCALAPPDATA, "ms-playwright");
  if (platform === "darwin") return import_node_path2.default.join(home, "Library", "Caches", "ms-playwright");
  return import_node_path2.default.join(env.XDG_CACHE_HOME || import_node_path2.default.join(home, ".cache"), "ms-playwright");
}
var complete = (dir) => import_node_fs2.default.existsSync(import_node_path2.default.join(dir, "INSTALLATION_COMPLETE"));
function stageBundledChromium(o) {
  const { revision, dirName } = chromiumBuild(o.from);
  const dir = import_node_path2.default.join(o.target, dirName);
  if (complete(dir)) return { dir, revision, how: "already-staged" };
  import_node_fs2.default.mkdirSync(o.target, { recursive: true });
  const cache = o.cache ?? playwrightCache();
  if (complete(import_node_path2.default.join(cache, dirName))) {
    import_node_fs2.default.cpSync(import_node_path2.default.join(cache, dirName), dir, { recursive: true });
    return { dir, revision, how: "copied" };
  }
  if (!o.download) {
    throw new Error(
      `desktop-kit/scraper: ${dirName} (the Chromium playwright-core expects) is neither in ${o.target} nor in Playwright's cache ${cache}; install it once with Playwright's own command, or pass download`
    );
  }
  o.download(o.target, dirName);
  if (!complete(dir)) throw new Error(`desktop-kit/scraper: the download did not leave a complete ${dirName} in ${o.target}`);
  return { dir, revision, how: "downloaded" };
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  DEFAULT_PLAN,
  DEFAULT_TIMEOUTS,
  Scraper,
  ScraperError,
  browsersFor,
  chromiumBuild,
  isScraperError,
  launchArgs,
  openPage,
  parsePrice,
  playwrightCache,
  playwrightLaunch,
  revealWindow,
  shopOf,
  stageBundledChromium,
  toResult,
  useBundledChromium
});
