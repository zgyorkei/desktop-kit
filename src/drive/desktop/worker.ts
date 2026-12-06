import { EventEmitter } from 'node:events';
import { randomBytes } from 'node:crypto';
import os from 'node:os';
import { readJsonFile, writeFileAtomic } from '../../store/files';
import { createDriveClient, type DriveClient, type TokenSource } from '../client';
import type { DriveReplyStatus, DriveWorkerStatus, MailboxRequest } from '../bridge';
import { Inbox } from './inbox';
import { Publisher } from './publisher';
import type { BatchCheck, MailboxSource } from './source';
import { MailboxState } from './state';

/** The Google permission for the account's Drive app-data folder, which the mailbox lives in. */
const DRIVE_APPDATA_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';

// Runs the Drive mailbox (publisher.ts, inbox.ts) for the account whose copy is open, when Drive is on in the app's
// settings and the Google session has the app-data permission for that account (lego-tracker's
// desktop/src/drive/worker.ts). Its status is what the page shows (../bridge.ts). Emits 'status' and 'request'.

const RETRY_MS = 60_000;

/** What the worker needs of the Google session (the app supplies it; the kit no longer ships a sign-in). */
export interface DriveSession {
  account(): { sub: string; email: string | null } | null;
  hasScope(scope: string): boolean;
  onChange(listener: () => void): () => void;
  accessToken: TokenSource;
}

export interface DriveWorkerOptions<B> {
  /** Whether Drive is on in the app's settings, and what the app runs as (status.json's mode). */
  settings(): { drive: boolean; mode: string };
  /** The app's check of a batch. */
  validate: BatchCheck<B>;
  /** <userData>/drive-publisher.json: this install's id and name, made once. */
  selfFile: string;
  appVersion: string;
  detailPrefix?: string;
  detailsKey?: string;
  /** The scope that reaches the folder (drive.appdata). */
  scope?: string;
  /** A Drive client of the test's own; one from the session's tokens by default. */
  client?: DriveClient;
}

export class DriveWorker<P extends object, B> extends EventEmitter {
  private current: { account: string; publisher: Publisher<P, B>; inbox: Inbox<P, B> } | null = null;
  private starting: string | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private self: { id: string; name: string } | null = null;
  private value: DriveWorkerStatus = { state: 'off', account: null, lastPublishedAt: null, otherPublisher: null, detail: null };
  private readonly offs: (() => void)[] = [];

  constructor(
    private readonly source: MailboxSource<P, B>,
    private readonly session: DriveSession,
    private readonly o: DriveWorkerOptions<B>,
  ) {
    super();
    this.offs.push(source.onOpened(() => void this.update()), session.onChange(() => void this.update()));
  }

  status(): DriveWorkerStatus {
    return this.value;
  }

  private set(patch: Partial<DriveWorkerStatus>): void {
    this.value = { ...this.value, ...patch };
    this.emit('status', this.value);
  }

  /** Starts, stops or switches the mailbox to match the settings, the session and the open copy. */
  async update(): Promise<void> {
    const account = this.session.account();
    const hasDrive = !!account && this.session.hasScope(this.o.scope ?? DRIVE_APPDATA_SCOPE);
    const open = this.source.accountId();
    const on = this.o.settings().drive;
    const want = on && account && hasDrive && open && open === account.sub ? open : null;
    if (this.current && this.current.account !== want) this.stop();
    if (!on) return this.set({ state: 'off', account: null, detail: null });
    if (!account || !hasDrive) return this.set({ state: 'not-connected', account: account?.email ?? null, detail: null });
    if (open && open !== account.sub) return this.set({ state: 'wrong-account', account: account.email, detail: null });
    if (!want) return this.set({ state: 'starting', account: account.email });
    if (this.current || this.starting === want) return;
    await this.start(want, account.email);
  }

  private async start(account: string, email: string | null): Promise<void> {
    this.starting = account;
    this.set({ state: 'starting', account: email, detail: null, otherPublisher: null });
    try {
      const dir = this.source.accountDir();
      if (!dir) throw new Error('No copy is open');
      const state = await MailboxState.load(dir);
      const drive = this.o.client ?? createDriveClient((t) => this.session.accessToken(t));
      const publisher = new Publisher<P, B>(
        drive,
        this.source,
        state,
        {
          self: await this.identity(),
          mode: this.o.settings().mode,
          appVersion: this.o.appVersion,
          ...(this.o.detailPrefix ? { detailPrefix: this.o.detailPrefix } : {}),
          ...(this.o.detailsKey ? { detailsKey: this.o.detailsKey } : {}),
        },
        {
          published: (at) => this.set({ state: 'publishing', lastPublishedAt: at, otherPublisher: null, detail: null }),
          paused: (name) => this.set({ state: 'paused', otherPublisher: name }),
          failed: (err) => this.failed(err),
        },
      );
      const inbox = new Inbox<P, B>(drive, this.source, this.o.validate, state, publisher, {
        request: (r: MailboxRequest) => this.emit('request', r),
        failed: (err) => this.failed(err),
      });
      await publisher.start();
      if (this.starting !== account) {
        // Signed out (or switched) while starting.
        publisher.stop();
        return;
      }
      inbox.start();
      this.current = { account, publisher, inbox };
      if (!publisher.paused) this.set({ state: 'publishing' });
    } catch (err) {
      this.failed(err);
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        void this.update();
      }, RETRY_MS);
    } finally {
      if (this.starting === account) this.starting = null;
    }
  }

  stop(): void {
    this.starting = null;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.current?.inbox.stop();
    this.current?.publisher.stop();
    this.current = null;
  }

  /** Stops for good: the listeners on the copy and the session go too. */
  close(): void {
    this.stop();
    for (const off of this.offs.splice(0)) off();
  }

  /** How a request asked for over Drive went (the page reports it). */
  async reply(requestId: string, status: DriveReplyStatus, error?: string): Promise<void> {
    await this.current?.inbox.reply(requestId, status, error);
  }

  private failed(err: unknown): void {
    const detail = err instanceof Error ? err.message : String(err);
    this.set({ state: 'error', detail: detail.slice(0, 300) });
  }

  /** This install's id and the PC's name, made once. */
  private async identity(): Promise<{ id: string; name: string }> {
    if (this.self) return this.self;
    const saved = await readJsonFile<{ id?: string; name?: string }>(this.o.selfFile);
    this.self = saved?.id && /^[0-9a-f]{16,64}$/.test(saved.id) ? { id: saved.id, name: saved.name || os.hostname() } : { id: randomBytes(16).toString('hex'), name: os.hostname() };
    if (!saved?.id) await writeFileAtomic(this.o.selfFile, JSON.stringify(this.self));
    return this.self;
  }
}
