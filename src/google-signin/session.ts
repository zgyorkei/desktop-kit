import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { writeFileAtomicSync } from './atomic';
import {
  GOOGLE_REVOKE_URI,
  SessionRevokedError,
  claimsOf,
  googleSignIn,
  refreshGoogleTokens,
  type Fetch,
  type OAuthClient,
  type SignInOptions,
} from './oauth';

// The desktop's own Google session: the refresh token, kept only when the app
// signs in with offline access, encrypted with the OS keychain through
// Electron's safeStorage (Windows DPAPI, the macOS Keychain) in a file the app
// names in its data folder. Access tokens never leave the main process; a page
// gets ID tokens (for Firebase) and the account only.
//
// Forgetting it does not revoke it at Google by default: Google ties consent to
// the Cloud project, not to one client, so a revoke here also cuts the same
// account's access from the app's website and from any other PC. An app whose
// sign-out should end every session sets revokeOnForget.

/** Electron's safeStorage, or anything that encrypts the same way. */
export interface SecretBox {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

export interface GoogleAccount {
  sub: string;
  email: string | null;
  name: string | null;
  /** The scopes granted (the user may untick an extra one on the consent screen). */
  scopes: string[];
}

/** Why the kept session ended by itself, kept until the user signs in or out, so the app can say so after a restart. */
export interface SessionEnded {
  at: string;
  why: 'refused' | 'unreadable';
}

export interface GoogleSessionOptions extends Pick<SignInOptions, 'productName' | 'openBrowser' | 'timeoutMs'> {
  /** The session file, in the app's data folder (google-session.bin is gitignored). */
  file: string;
  /** Where the ended marker is kept; by default <file's name>-ended.json beside it. */
  endedFile?: string;
  /** The OAuth client, read when it is needed. */
  client: () => OAuthClient;
  /** Electron's safeStorage. */
  secrets: SecretBox;
  /** The extra scopes a kept sign-in asks for, such as DRIVE_APPDATA_SCOPE. */
  scopes?: string[];
  /** Revoke the refresh token at Google on forget(); off by default (see the top of this file). */
  revokeOnForget?: boolean;
  fetch?: Fetch;
  now?: () => number;
}

interface Stored {
  refreshToken: string;
  sub: string;
  email: string | null;
  name: string | null;
  scope: string;
}

const isStored = (v: unknown): v is Stored => {
  const s = v as Partial<Stored> | null;
  return !!s && typeof s.refreshToken === 'string' && !!s.refreshToken && typeof s.sub === 'string'
    && (s.email === null || typeof s.email === 'string') && (s.name === null || typeof s.name === 'string') && typeof s.scope === 'string';
};

export class GoogleSession {
  private stored: Stored | null = null;
  private access: { token: string; expiresAt: number } | null = null;
  private listeners = new Set<() => void>();
  private pending: AbortController | null = null;
  private readonly endedFile: string;
  private readonly f: Fetch;
  private readonly now: () => number;

  constructor(private readonly o: GoogleSessionOptions) {
    this.endedFile = o.endedFile ?? path.join(path.dirname(o.file), `${path.basename(o.file, path.extname(o.file))}-ended.json`);
    this.f = o.fetch ?? fetch;
    this.now = o.now ?? Date.now;
  }

  /** Reads the kept session, if any; call once the app is ready (safeStorage needs it). An unreadable one is discarded and marked. */
  load(): void {
    if (!existsSync(this.o.file) || !this.o.secrets.isEncryptionAvailable()) return;
    let v: unknown;
    try { v = JSON.parse(this.o.secrets.decryptString(readFileSync(this.o.file))); } catch { v = undefined; }
    if (isStored(v)) { this.stored = v; return; }
    rmSync(this.o.file, { force: true });
    this.markEnded('unreadable');
  }

  /** Called when the account, its scopes or the ended marker change. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  account(): GoogleAccount | null {
    const s = this.stored;
    return s ? { sub: s.sub, email: s.email, name: s.name, scopes: s.scope.split(' ').filter(Boolean) } : null;
  }

  /** Whether the kept account granted a scope. */
  hasScope(scope: string): boolean { return this.account()?.scopes.includes(scope) ?? false; }

  /** How the last kept session ended by itself, or null. */
  ended(): SessionEnded | null {
    try {
      const m = JSON.parse(readFileSync(this.endedFile, 'utf8')) as Partial<SessionEnded>;
      return typeof m.at === 'string' && (m.why === 'refused' || m.why === 'unreadable') ? { at: m.at, why: m.why } : null;
    } catch {
      return null;
    }
  }

  /**
   * The browser sign-in; a sign-in already open is cancelled first. With `keep`, it asks for the extra scopes and
   * offline access and keeps the session (replacing any before; when Google sends no new refresh token for the same
   * account, the kept one stays). Without, nothing is kept. Resolves with the ID token for the page.
   */
  async signIn({ keep = true }: { keep?: boolean } = {}): Promise<string> {
    this.cancel();
    const pending = new AbortController();
    this.pending = pending;
    try {
      const t = await googleSignIn(this.o.client(), {
        productName: this.o.productName, openBrowser: this.o.openBrowser, signal: pending.signal, fetch: this.f,
        ...(this.o.timeoutMs !== undefined ? { timeoutMs: this.o.timeoutMs } : {}),
        ...(keep ? { offline: true, scopes: this.o.scopes ?? [] } : {}),
      });
      if (keep) {
        const who = claimsOf(t.idToken);
        const refreshToken = t.refreshToken ?? (this.stored?.sub === who.sub ? this.stored.refreshToken : null);
        if (refreshToken) {
          this.stored = { refreshToken, ...who, scope: t.scope };
          this.access = { token: t.accessToken, expiresAt: this.now() + t.expiresIn * 1000 };
          this.persist();
          this.clearEnded();
          this.changed();
        }
      }
      return t.idToken;
    } finally {
      if (this.pending === pending) this.pending = null;
    }
  }

  /** Ends a sign-in under way (it rejects with SignInCancelledError). */
  cancel(): void {
    this.pending?.abort();
    this.pending = null;
  }

  /** An access token for the main process only; refreshed when it is near its end, or when asked. */
  async accessToken({ refresh = false }: { refresh?: boolean } = {}): Promise<string> {
    if (!refresh && this.access && this.access.expiresAt - this.now() > 60_000) return this.access.token;
    return (await this.refresh()).accessToken;
  }

  /** A fresh Google ID token for the kept account (the page signs in to Firebase with it), or null. */
  async idToken(): Promise<string | null> {
    if (!this.stored) return null;
    return (await this.refresh()).idToken;
  }

  /** The user signs out: the session is forgotten on this PC (and revoked at Google only with revokeOnForget). */
  async forget(): Promise<void> {
    this.cancel();
    const token = this.stored?.refreshToken;
    const had = this.stored !== null || this.ended() !== null;
    this.drop();
    this.clearEnded();
    if (had) this.changed();
    if (this.o.revokeOnForget && token) {
      await this.f(`${GOOGLE_REVOKE_URI}?token=${encodeURIComponent(token)}`, { method: 'POST' }).catch(() => undefined);
    }
  }

  private async refresh() {
    if (!this.stored) throw new Error('Not signed in to Google');
    try {
      const t = await refreshGoogleTokens(this.o.client(), this.stored.refreshToken, { fetch: this.f });
      this.access = { token: t.accessToken, expiresAt: this.now() + t.expiresIn * 1000 };
      return t;
    } catch (err) {
      if (err instanceof SessionRevokedError) {
        // withdrawn in the account, replaced after many sign-ins, or expired: the app can say so even after a restart
        this.drop();
        this.markEnded('refused');
      }
      throw err;
    }
  }

  private drop(): void {
    this.stored = null;
    this.access = null;
    rmSync(this.o.file, { force: true });
  }

  private persist(): void {
    if (!this.stored || !this.o.secrets.isEncryptionAvailable()) return; // kept until the app quits
    writeFileAtomicSync(this.o.file, this.o.secrets.encryptString(JSON.stringify(this.stored)));
  }

  private markEnded(why: SessionEnded['why']): void {
    try { writeFileAtomicSync(this.endedFile, JSON.stringify({ at: new Date(this.now()).toISOString(), why })); } catch { /* the marker is a courtesy */ }
    this.changed();
  }

  private clearEnded(): void { rmSync(this.endedFile, { force: true }); }

  private changed(): void { for (const l of [...this.listeners]) l(); }
}
