/** A Google "Desktop app" OAuth client. The secret is optional: PKCE is enough for a public client. */
interface OAuthClient {
    clientId: string;
    clientSecret?: string;
    authUri: string;
    tokenUri: string;
}
declare const GOOGLE_AUTH_URI = "https://accounts.google.com/o/oauth2/v2/auth";
declare const GOOGLE_TOKEN_URI = "https://oauth2.googleapis.com/token";
declare const GOOGLE_REVOKE_URI = "https://oauth2.googleapis.com/revoke";
/** Google Drive's hidden app-data folder. */
declare const DRIVE_APPDATA_SCOPE = "https://www.googleapis.com/auth/drive.appdata";
/** Only the Drive files (and Sheets) the app created itself. */
declare const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";
/** Always asked: who the user is. */
declare const BASE_SCOPES: string[];
declare const SIGN_IN_TIMEOUT_MS: number;
interface GoogleTokens {
    idToken: string;
    /** Only with offline access: Google sends one with prompt=consent. */
    refreshToken: string | null;
    accessToken: string;
    /** Seconds the access token lasts. */
    expiresIn: number;
    /** The scopes granted: the user may untick an extra one on the consent screen. */
    scope: string;
}
type Fetch = typeof fetch;
interface SignInOptions {
    /** The app's name, for the page the browser shows when the sign-in ends. */
    productName: string;
    /** Opens the consent screen in the user's browser: Electron's shell.openExternal. */
    openBrowser: (url: string) => Promise<unknown>;
    /** Scopes beyond BASE_SCOPES, such as DRIVE_APPDATA_SCOPE. */
    scopes?: string[];
    /** Ask for offline access, so Google sends a refresh token (access_type=offline, prompt=consent). */
    offline?: boolean;
    /** Ends the sign-in early with SignInCancelledError (a new sign-in, a sign-out, the app quitting). */
    signal?: AbortSignal;
    timeoutMs?: number;
    fetch?: Fetch;
}
/** Google refused the refresh token (revoked, expired, replaced): the session is gone. */
declare class SessionRevokedError extends Error {
    constructor();
}
/** The user cancelled on Google's consent screen, or the app ended the sign-in. */
declare class SignInCancelledError extends Error {
    constructor(message?: string);
}
/** The client from the JSON the Google Cloud console downloads for a "Desktop app" (installed) or web client. */
declare function parseOAuthClient(json: unknown, source?: string): OAuthClient;
/** Reads a client file; the app keeps it out of the repository (oauth-client.json is gitignored). */
declare function loadOAuthClient(file: string): OAuthClient;
/** A new access token (and, usually, ID token) from a refresh token. */
declare function refreshGoogleTokens(client: OAuthClient, refreshToken: string, { fetch: f }?: {
    fetch?: Fetch;
}): Promise<Omit<GoogleTokens, 'refreshToken' | 'idToken'> & {
    idToken: string | null;
}>;
/**
 * Runs the browser sign-in and exchanges the code. A callback whose state does not match (another local page) is
 * refused with 400 and the sign-in keeps waiting; Google's access_denied, an abort or the timeout end it.
 */
declare function googleSignIn(client: OAuthClient, o: SignInOptions): Promise<GoogleTokens>;
/** Who an ID token straight from Google's token endpoint (over TLS) is for; its signature is not checked here. */
declare function claimsOf(idToken: string): {
    sub: string;
    email: string | null;
    name: string | null;
};

/** Electron's safeStorage, or anything that encrypts the same way. */
interface SecretBox {
    isEncryptionAvailable(): boolean;
    encryptString(plain: string): Buffer;
    decryptString(encrypted: Buffer): string;
}
interface GoogleAccount {
    sub: string;
    email: string | null;
    name: string | null;
    /** The scopes granted (the user may untick an extra one on the consent screen). */
    scopes: string[];
}
/** Why the kept session ended by itself, kept until the user signs in or out, so the app can say so after a restart. */
interface SessionEnded {
    at: string;
    why: 'refused' | 'unreadable';
}
interface GoogleSessionOptions extends Pick<SignInOptions, 'productName' | 'openBrowser' | 'timeoutMs'> {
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
declare class GoogleSession {
    private readonly o;
    private stored;
    private access;
    private listeners;
    private pending;
    private readonly endedFile;
    private readonly f;
    private readonly now;
    constructor(o: GoogleSessionOptions);
    /** Reads the kept session, if any; call once the app is ready (safeStorage needs it). An unreadable one is discarded and marked. */
    load(): void;
    /** Called when the account, its scopes or the ended marker change. */
    onChange(listener: () => void): () => void;
    account(): GoogleAccount | null;
    /** Whether the kept account granted a scope. */
    hasScope(scope: string): boolean;
    /** How the last kept session ended by itself, or null. */
    ended(): SessionEnded | null;
    /**
     * The browser sign-in; a sign-in already open is cancelled first. With `keep`, it asks for the extra scopes and
     * offline access and keeps the session (replacing any before; when Google sends no new refresh token for the same
     * account, the kept one stays). Without, nothing is kept. Resolves with the ID token for the page.
     */
    signIn({ keep }?: {
        keep?: boolean;
    }): Promise<string>;
    /** Ends a sign-in under way (it rejects with SignInCancelledError). */
    cancel(): void;
    /** An access token for the main process only; refreshed when it is near its end, or when asked. */
    accessToken({ refresh }?: {
        refresh?: boolean;
    }): Promise<string>;
    /** A fresh Google ID token for the kept account (the page signs in to Firebase with it), or null. */
    idToken(): Promise<string | null>;
    /** The user signs out: the session is forgotten on this PC (and revoked at Google only with revokeOnForget). */
    forget(): Promise<void>;
    private refresh;
    private drop;
    private persist;
    private markEnded;
    private clearEnded;
    private changed;
}

export { BASE_SCOPES, DRIVE_APPDATA_SCOPE, DRIVE_FILE_SCOPE, GOOGLE_AUTH_URI, GOOGLE_REVOKE_URI, GOOGLE_TOKEN_URI, GoogleSession, SIGN_IN_TIMEOUT_MS, SessionRevokedError, SignInCancelledError, claimsOf, googleSignIn, loadOAuthClient, parseOAuthClient, refreshGoogleTokens };
export type { Fetch, GoogleAccount, GoogleSessionOptions, GoogleTokens, OAuthClient, SecretBox, SessionEnded, SignInOptions };
