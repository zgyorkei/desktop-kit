import type http from 'node:http';
import type { LeaseHolder } from './lease';
import type { Logger } from './log';
import { assertName, type ServiceKind } from './profile';

/** A route handler in the Express shape: the request, the response and `next` for a request it does not answer. */
export type ApiHandler = (req: http.IncomingMessage, res: http.ServerResponse, next: (err?: unknown) => void) => void;

// What an app hands the service: a module whose default export (or `service` export) is a ServiceDefinition. The
// module is imported only while the switch has the service on, so its top level only defines; the work starts in
// start(). A scraper reads its pages through desktop-kit/scraper (Playwright over its pipe), never a browser of its own
// with a debugging port.

/** One entry a service puts on its app's tray menu: a plain item, a check box (`checked` set), or a separator. */
export type TrayEntry = { id: string; text: string; checked?: boolean; disabled?: boolean } | { sep: true };

/**
 * A service's part of its app's tray menu (CHROME.BT.TRAY-MENU). Every call does nothing when the tray is off or does not
 * name the app. The entries sit on the menu between the page's quick actions and "Changes waiting", and go when the
 * service stops; they are not kept across a restart, so start() sets them again.
 */
export interface ServiceTray {
  /** Replaces this service's entries (at most 12, ids of letters, digits, "_", "." and "-" up to 40 long, each id once). */
  setEntries(entries: TrayEntry[]): void;
  /** The one handler of a click on one of this service's entries (given the entry's id); a check box is not toggled by the menu, so set the entries again. */
  onClick(cb: (id: string) => unknown): void;
  /** A balloon from the app's icon (Windows' own notification area); an empty or blank text shows no balloon. */
  notify(title: string, text: string): void;
  /** A short state in the icon's tooltip ("checking wishlist prices"); undefined clears it. */
  setStatus(text: string | undefined): void;
  /** Whether a window of the app has its stream open (pwa-kit's connectService). */
  windowOpen(): boolean;
  /** Called when the first window of the app opens (true) and when the last one closes (false). */
  onWindow(cb: (open: boolean) => void): void;
  /**
   * Exit the app on this PC, as the tray menu's Exit does (DK.TRAY.EXIT): every open page of the app is told to exit
   * (the `exit` event, see the README's protocol; its own `window.close()` is refused by Chrome for a window that has
   * moved) and the tray host closes what is left of its windows (the way that works), its tray icon is
   * removed, and its timed jobs and services stop (this service included, so code after the call may find its signal
   * aborted), until a window of the app opens again (its pin, the Start menu). Kept across restarts of the service.
   * Does nothing, and logs a warning, for an app none of whose pages has ever opened its event stream (pwa-kit's
   * connectService): nothing could bring it back (DK.TRAY.EXIT.UNLINKED).
   */
  exit(): void;
  /** The same as exit(): the name this method had when it only held the app's jobs and kept its icon. */
  quit(): void;
  /** Start at sign-in (the service's Startup shortcut); set throws where the host has no autostart. */
  autostart: AutostartControl;
}

/** Whether the service starts at sign-in on this PC, and the switch for it (the host's: the Startup shortcut `autostart on` writes). */
export interface AutostartControl {
  get(): boolean;
  set(on: boolean): void | Promise<void>;
}

export interface ServiceContext {
  name: string;
  app: string;
  kind: ServiceKind;
  machine: LeaseHolder;
  /** The service's lines in the service's log. */
  log: Logger;
  /** Aborted when the service is stopped (switched off, the lease lost, the service stopping). */
  signal: AbortSignal;
  /** A folder of the service's own in the profile (its state, a scraper's browser profiles). */
  dataDir: string;
  /** A folder shared by every service of the app (a setting several of them read), in the profile. */
  appDataDir: string;
  /** The host's own address (http://127.0.0.1:<port>), for a service that calls another service's routes. */
  hostUrl: string;
  /** The app's tray menu, its notifications, its window and exit (see ServiceTray). */
  tray: ServiceTray;
  /**
   * Runs `job` every `ms` (at least a second), never two at once, until the service stops. For a leased service `ms` is
   * at least a minute: the job runs once per interval of the clock (the same intervals on every machine), and each run
   * is claimed through the lease first, so a hand-over between machines neither repeats nor doubles a run. The job's
   * name (lower case letters, digits, hyphens; default "every-<ms>") names its runs in the lease.
   */
  every(ms: number, job: (signal: AbortSignal) => unknown, options?: { name?: string }): void;
  /**
   * Runs `job` once a day at or after `at` (local "HH:MM"), also on the first check after the PC wakes past it. For a
   * leased service each day's run is claimed through the lease first, so a hand-over between machines runs it once. The
   * job's name defaults to "daily-HHMM".
   *
   * The day is marked done only when the run succeeds (the job returns, or its promise resolves, without `retryAt` in
   * the result). A run that throws, or returns `{ retryAt }` (see RetryAt), is tried again on the same day: after 15
   * minutes, 30 minutes, an hour, then every hour, or at the `retryAt` the job names, until it succeeds or the day ends
   * (the next day's run starts afresh). A run missed while the PC was off, or the app paused, or the service stopped, is
   * made once when it can (the first check after), not once for each day or each try missed. A run a stop cut off (the
   * signal aborted) is tried again at once when the service starts.
   */
  daily(at: string, job: (signal: AbortSignal) => unknown, options?: { name?: string }): void;
  /**
   * Sets the service's one-line note, shown next to its state by `status` and by the health route (a job that cannot
   * run says why here, for example a missing setting). The note is redacted like an error (no credential, no folder of
   * this PC) and cut to 200 characters; no argument (or an empty one) clears it. It is cleared when the service stops
   * or fails, and ignored once the service has been told to stop. Name what is missing, never a value.
   */
  status(note?: string): void;
  /**
   * Sets this service's share of its app's count on the tray icon (a whole number, 0 clears it), e.g. the new films a
   * timed job found while no window is open. The app's count is the page's own count plus every service's share; a
   * page that reports its count takes the shares as seen (they go back to 0). Nothing happens when the tray is off.
   */
  setCount(n: number): void;
  /** Adds to this service's share of its app's tray count (see setCount). */
  addCount(n: number): void;
  /**
   * Runs `fn` as work the host lets finish: while it runs, the host does not restart itself to load updated code
   * (DK.SERVICE.RELOAD-ON-UPDATE). Timed jobs (`every`, `daily`) and the service's route requests count already; wrap what
   * a service starts by itself, such as a scrape a timer or an event starts, so a restart waits for it. Returns what `fn` returns.
   */
  work<T>(fn: () => T | Promise<T>): Promise<T>;
}

/**
 * A service's route handler: an ApiHandler that may also be async. A throw, or a rejected promise, is logged and answers
 * 500 (the answer is ended when it had begun); it never ends the host.
 */
export type ServiceHttpHandler = (...args: Parameters<ApiHandler>) => void | Promise<void>;

/** A started service: what to call to stop it, and its routes (mounted at /services/<name>/). */
export interface RunningService {
  stop?(): void | Promise<void>;
  http?: ServiceHttpHandler;
}

export interface ServiceDefinition {
  /** The name it is registered and switched by (lower case, digits, hyphens). */
  name: string;
  /** The app it belongs to: its lease is the app's. */
  app: string;
  /** 'leased': a timed job or a scraper, runs only where the app's lease is held. 'local': answers on this PC, never leased. */
  kind: ServiceKind;
  description?: string;
  start(context: ServiceContext): RunningService | void | Promise<RunningService | void>;
}

/** Checks a definition and returns it (a service module's default export). */
export function defineService<T extends ServiceDefinition>(definition: T): T {
  assertDefinition(definition);
  return definition;
}

export function assertDefinition(d: unknown): asserts d is ServiceDefinition {
  if (typeof d !== 'object' || d === null) throw new Error('desktop-kit/service: a service definition is an object');
  const def = d as Partial<ServiceDefinition>;
  assertName(def.name);
  assertName(def.app, 'app');
  if (def.kind !== 'leased' && def.kind !== 'local') {
    throw new Error(`desktop-kit/service: the service ${def.name} declares the kind ${JSON.stringify(def.kind)}, not "leased" or "local"`);
  }
  if (typeof def.start !== 'function') throw new Error(`desktop-kit/service: the service ${def.name} has no start()`);
}

/** The definition a service module exports (its default export, or `service`). */
export function definitionOf(mod: unknown): ServiceDefinition {
  const m = mod as { default?: unknown; service?: unknown };
  const d = m?.default ?? m?.service;
  assertDefinition(d);
  return d;
}

/**
 * What a daily job says when its run did not finish and it knows when to try again (DK.SERVICE.DAILY-RETRY): a returned
 * object with `retryAt`, or an error it throws that carries one (`Object.assign(new Error('quota'), { retryAt })`). The
 * time is a Date, epoch milliseconds or an ISO string ("2026-12-24T08:00:00Z"); the host takes it in place of its own
 * backoff, and at least a minute from now. A result without `retryAt` is a success.
 */
export interface RetryAt { retryAt: Date | number | string }

/**
 * The time a job's result (or the error it threw) names for its next try, in epoch milliseconds. undefined: it names none
 * (a returned value without one is a success); NaN: it names one that cannot be read (a failure with the host's own backoff).
 */
export function retryAtOf(x: unknown): number | undefined {
  if (typeof x !== 'object' || x === null || !('retryAt' in x)) return undefined;
  const v = (x as { retryAt?: unknown }).retryAt;
  if (v === undefined || v === null) return undefined;
  const ms = v instanceof Date ? v.getTime() : typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) : Number.NaN;
  return Number.isFinite(ms) ? ms : Number.NaN;
}

/** The wait before a daily job's next try after its n-th failure of the day (n from 1): 15 minutes, 30 minutes, an hour, then hourly. */
export const DAILY_RETRY_BACKOFF_MS: readonly number[] = [15 * 60_000, 30 * 60_000, 60 * 60_000];

export function retryDelayMs(failures: number): number {
  return DAILY_RETRY_BACKOFF_MS[Math.max(0, Math.min(failures, DAILY_RETRY_BACKOFF_MS.length) - 1)];
}

/** A retry time a job names is at least this far from now (a job that names a moment already gone is not asked again at once). */
export const MIN_RETRY_MS = 60_000;

/** The attempts a daily run may have through the lease in one day (hourly after the first three, so the day's end comes first). */
export const DAILY_MAX_ATTEMPTS = 24;

/** The start of the local day after `at`'s, in epoch milliseconds: a daily job's retries end there. */
export function endOfDay(at: Date): number {
  return new Date(at.getFullYear(), at.getMonth(), at.getDate() + 1).getTime();
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Throws unless `at` is a local time as "HH:MM". */
export function assertTimeOfDay(at: string): void {
  if (!HHMM.test(at)) throw new Error(`desktop-kit/service: ${JSON.stringify(at)} is not a time of day as HH:MM`);
}

/** The local day ("YYYY-MM-DD") of a moment. */
export function localDay(at: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())}`;
}

/** The day whose run of a daily job at `at` is due at `now`, or null (before the time, or the day's run done). */
export function dueDay(now: Date, at: string, lastDay: string | undefined): string | null {
  assertTimeOfDay(at);
  const [h, m] = at.split(':').map(Number) as [number, number];
  const today = localDay(now);
  if (lastDay === today) return null;
  return now.getHours() * 60 + now.getMinutes() >= h * 60 + m ? today : null;
}
