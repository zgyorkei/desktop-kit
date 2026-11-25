import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppUpdater } from 'electron-updater';
import { compareVersions, createUpdater, feedVersion, type GenericFeed, type UpdateOffer, type UpdaterLike, type UpdaterOptions, type UpdateState } from '../src/update/index.ts';

// APPS.UPDATE: the decisions, with a fake electron-updater. What the real one does on the wire (the token sent to the
// site, the redirect to another origin followed, the token dropped there) was checked in Electron 45 with
// electron-updater 6.8.11 against stand-in servers on 127.0.0.1; the feed's server half is tested in updateServer.test.ts.

// compile time: the real updater fits what the kit uses of it
export const fits = (u: AppUpdater): UpdaterLike => u;

class FakeUpdater implements UpdaterLike {
  autoDownload = true;
  autoInstallOnAppQuit = false;
  allowDowngrade = true;
  allowPrerelease = true;
  disableWebInstaller = false;
  requestHeaders: UpdaterLike['requestHeaders'] = null;
  logger: UpdaterLike['logger'] = null;
  feed: GenericFeed | null = null;
  offered: string | null = '1.1.0';
  failCheck: Error | null = null;
  checks: string[] = [];
  downloads: string[] = [];
  private progress: ((p: { percent: number }) => void)[] = [];
  setFeedURL(f: GenericFeed) {
    this.feed = f;
  }
  async checkForUpdates() {
    this.checks.push(String(this.requestHeaders?.authorization));
    this.logger?.info('Checking for update');
    await new Promise((r) => setTimeout(r, 1));
    if (this.failCheck) throw this.failCheck;
    return this.offered ? { updateInfo: { version: this.offered, releaseDate: '2026-11-16T10:00:00.000Z', releaseNotes: 'Fixes' } } : null;
  }
  async downloadUpdate() {
    this.downloads.push(String(this.requestHeaders?.authorization));
    // what electron-updater 6.8.11 logs when the blockmap download fails (the probe's case)
    this.logger?.error('Cannot download differentially, fallback to full download: Error: Maximum allowed size is 50 MB');
    this.progress.forEach((f) => f({ percent: 50.4 }));
    return ['C:/cache/pending/App-Setup-1.1.0.exe'];
  }
  on(_event: 'download-progress', listener: (p: { percent: number }) => void) {
    this.progress.push(listener);
    return this;
  }
  quitAndInstall() {
    throw new Error('the kit never installs before the app quits');
  }
}

const setup = (over: Partial<UpdaterOptions> = {}) => {
  const updater = new FakeUpdater();
  const asked: UpdateOffer[] = [];
  const states: UpdateState['kind'][] = [];
  let n = 0;
  let answer = true;
  const o: UpdaterOptions = {
    updater,
    feedUrl: 'https://app.example/api/updates/',
    currentVersion: '1.0.0',
    platform: 'win32',
    token: async () => `t${++n}`,
    ask: async (offer) => {
      asked.push(offer);
      return answer;
    },
    onState: (s) => states.push(s.kind),
    ...over,
  };
  const u = createUpdater(o);
  return { u, updater, asked, states, say: (yes: boolean) => (answer = yes) };
};

afterEach(() => {
  vi.useRealTimers();
});

describe('the app updates', () => {
  it('sets electron-updater up: the generic feed, one range per request, never downloading by itself, installing on quit', () => {
    const { updater } = setup({ channel: 'beta' });
    expect(updater.feed).toEqual({ provider: 'generic', url: 'https://app.example/api/updates', channel: 'beta', useMultipleRangeRequest: false });
    expect(updater).toMatchObject({ autoDownload: false, autoInstallOnAppQuit: true, allowDowngrade: false, allowPrerelease: false, disableWebInstaller: true });
    // no app log given: electron-updater keeps its own (the console)
    expect(updater.logger).toBeNull();
  });

  it("writes electron-updater's own messages to the app's log, beside the kit's lines, with any token taken out", async () => {
    const lines: string[] = [];
    const log = { info: (l: string) => lines.push(`info ${l}`), warn: (l: string) => lines.push(`warn ${l}`), error: (l: string) => lines.push(`error ${l}`) };
    const { u, updater } = setup({ log });
    expect(await u.check()).toEqual({ kind: 'ready', version: '1.1.0' });
    updater.logger?.warn('retrying with Bearer eyJhbGciOi.secret.part');
    updater.logger?.error(new Error('net::ERR_CONNECTION_RESET'));
    expect(lines.slice(0, 4)).toEqual([
      'info electron-updater: Checking for update',
      'error electron-updater: Cannot download differentially, fallback to full download: Error: Maximum allowed size is 50 MB',
      'info Update 1.1.0 downloaded; it installs when the app quits',
      'warn electron-updater: retrying with Bearer [redacted]',
    ]);
    expect(lines[4]).toMatch(/^error electron-updater: Error: net::ERR_CONNECTION_RESET\n/);
    updater.logger?.warn({ url: 'https://app.example/api/updates/latest.yml', status: 503 });
    expect(lines[5]).toBe('warn electron-updater: {"url":"https://app.example/api/updates/latest.yml","status":503}');
    expect(lines).toHaveLength(6);
  });

  it('asks nothing of the feed when nobody is signed in', async () => {
    const { u, updater } = setup({ token: async () => null });
    expect(await u.check()).toEqual({ kind: 'signed-out' });
    expect(updater.checks).toEqual([]);
  });

  it('is up to date when the feed offers nothing newer', async () => {
    for (const offered of [null, '1.0.0', '0.9.9', '1.0.0-beta.2']) {
      const { u, updater, asked } = setup();
      updater.offered = offered;
      expect(await u.check(), String(offered)).toEqual({ kind: 'up-to-date', version: '1.0.0' });
      expect(asked).toEqual([]);
    }
  });

  it('asks first, downloads with a fresh token on yes, and is then ready to install when the app quits, never sooner', async () => {
    const { u, updater, asked, states } = setup();
    expect(await u.check()).toEqual({ kind: 'ready', version: '1.1.0' });
    expect(asked).toEqual([{ version: '1.1.0', releaseDate: '2026-11-16T10:00:00.000Z', releaseNotes: 'Fixes', manual: false }]);
    expect(updater.checks).toEqual(['Bearer t1']);
    expect(updater.downloads).toEqual(['Bearer t2']);
    expect(states).toEqual(['checking', 'available', 'downloading', 'downloading', 'ready']);
    // downloaded: nothing more to check until the app has quit and installed it
    expect(await u.check()).toEqual({ kind: 'ready', version: '1.1.0' });
    expect(updater.checks).toHaveLength(1);
  });

  it('on no, does not ask again for that version, and asks for a newer one', async () => {
    const { u, updater, asked, say } = setup();
    say(false);
    expect(await u.check()).toEqual({ kind: 'declined', version: '1.1.0' });
    expect(await u.check()).toEqual({ kind: 'declined', version: '1.1.0' });
    expect(asked).toHaveLength(1);
    expect(updater.downloads).toEqual([]);
    updater.offered = '1.2.0';
    say(true);
    expect(await u.check()).toEqual({ kind: 'ready', version: '1.2.0' });
    expect(asked.map((a) => a.version)).toEqual(['1.1.0', '1.2.0']);
  });

  it('runs one check at a time', async () => {
    const { u, updater } = setup();
    updater.offered = null;
    await Promise.all([u.check(), u.check(), u.check()]);
    expect(updater.checks).toHaveLength(1);
  });

  it('reports a failure without the token in it', async () => {
    const { u, updater } = setup();
    updater.failCheck = new Error('HttpError: 401 for https://app.example/api/updates/latest.yml with Bearer eyJhbGciOi.secret.part\nheaders: ...');
    const s = await u.check();
    expect(s.kind).toBe('error');
    expect(JSON.stringify(s)).not.toMatch(/eyJhbGciOi|secret\.part/);
    expect(s).toEqual({ kind: 'error', message: 'HttpError: 401 for https://app.example/api/updates/latest.yml with Bearer [redacted]' });
  });

  it('checks a while after start, then once a day, until stopped', async () => {
    vi.useFakeTimers();
    const { u, updater } = setup({ firstCheckMs: 10_000 });
    updater.offered = null;
    u.start();
    u.start();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(updater.checks).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(10);
    expect(updater.checks).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
    expect(updater.checks).toHaveLength(2);
    u.stop();
    await vi.advanceTimersByTimeAsync(48 * 60 * 60 * 1000);
    expect(updater.checks).toHaveLength(2);
  });

  it('on macOS, reads the feed itself with the token, says a newer version is available and opens the download page on yes', async () => {
    const fetched: [string, Record<string, string>][] = [];
    const opened: string[] = [];
    const { u, updater, asked } = setup({
      platform: 'darwin',
      downloadPage: 'https://app.example/download',
      openExternal: (url) => {
        opened.push(url);
      },
      fetchText: async (url, headers) => {
        fetched.push([url, headers]);
        return { status: 200, text: "version: 1.3.0\r\nfiles:\r\n  - url: App-1.3.0.dmg\r\nreleaseDate: '2026-11-16'\r\n" };
      },
    });
    expect(updater.feed).toBeNull();
    expect(await u.check()).toEqual({ kind: 'newer-available', version: '1.3.0', downloadPage: 'https://app.example/download' });
    expect(fetched).toEqual([['https://app.example/api/updates/latest-mac.yml', { authorization: 'Bearer t1' }]]);
    expect(asked).toEqual([{ version: '1.3.0', releaseDate: null, releaseNotes: null, manual: true }]);
    expect(opened).toEqual(['https://app.example/download']);
    expect(updater.checks).toEqual([]);
  });

  it('on macOS, reports a refused feed as an error', async () => {
    const { u } = setup({ platform: 'darwin', fetchText: async () => ({ status: 401, text: 'Sign in first' }) });
    expect(await u.check()).toEqual({ kind: 'error', message: 'the feed answered HTTP 401' });
  });
});

describe('versions', () => {
  it('compares major, minor and patch, a pre-release below its release', () => {
    const cases: [string, string, -1 | 0 | 1][] = [
      ['1.0.0', '1.0.0', 0],
      ['1.0.1', '1.0.0', 1],
      ['1.10.0', '1.9.9', 1],
      ['2.0.0', '10.0.0', -1],
      ['1.0.0-beta.1', '1.0.0', -1],
      ['1.0.0', '1.0.0-beta.1', 1],
      ['1.0.0-beta.2', '1.0.0-beta.1', 1],
      ['v1.2', '1.2.0', 0],
    ];
    for (const [a, b, want] of cases) expect(compareVersions(a, b), `${a} vs ${b}`).toBe(want);
    expect(() => compareVersions('one', '1.0.0')).toThrow(/not a version: one/);
  });

  it("reads a feed file's version", () => {
    expect(feedVersion("version: 0.2.0\nfiles: []\n")).toBe('0.2.0');
    expect(feedVersion("files: []\r\nversion: '1.0.0-beta.1'\r\n")).toBe('1.0.0-beta.1');
    expect(feedVersion('files: []\n')).toBeNull();
  });
});
