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

// src/google-signin/index.ts
var google_signin_exports = {};
__export(google_signin_exports, {
  BASE_SCOPES: () => BASE_SCOPES,
  DRIVE_APPDATA_SCOPE: () => DRIVE_APPDATA_SCOPE,
  DRIVE_FILE_SCOPE: () => DRIVE_FILE_SCOPE,
  GOOGLE_AUTH_URI: () => GOOGLE_AUTH_URI,
  GOOGLE_REVOKE_URI: () => GOOGLE_REVOKE_URI,
  GOOGLE_TOKEN_URI: () => GOOGLE_TOKEN_URI,
  GoogleSession: () => GoogleSession,
  SIGN_IN_TIMEOUT_MS: () => SIGN_IN_TIMEOUT_MS,
  SessionRevokedError: () => SessionRevokedError,
  SignInCancelledError: () => SignInCancelledError,
  claimsOf: () => claimsOf,
  googleSignIn: () => googleSignIn,
  loadOAuthClient: () => loadOAuthClient,
  parseOAuthClient: () => parseOAuthClient,
  refreshGoogleTokens: () => refreshGoogleTokens
});
module.exports = __toCommonJS(google_signin_exports);

// src/google-signin/oauth.ts
var import_node_crypto = require("crypto");
var import_node_fs = require("fs");
var import_node_http = __toESM(require("http"), 1);
var GOOGLE_AUTH_URI = "https://accounts.google.com/o/oauth2/v2/auth";
var GOOGLE_TOKEN_URI = "https://oauth2.googleapis.com/token";
var GOOGLE_REVOKE_URI = "https://oauth2.googleapis.com/revoke";
var DRIVE_APPDATA_SCOPE = "https://www.googleapis.com/auth/drive.appdata";
var DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";
var BASE_SCOPES = ["openid", "email", "profile"];
var SIGN_IN_TIMEOUT_MS = 5 * 60 * 1e3;
var SessionRevokedError = class extends Error {
  constructor() {
    super("The Google sign-in is no longer valid; sign in again.");
    this.name = "SessionRevokedError";
  }
};
var SignInCancelledError = class extends Error {
  constructor(message = "Sign-in was cancelled") {
    super(message);
    this.name = "SignInCancelledError";
  }
};
function parseOAuthClient(json, source = "the OAuth client") {
  const o = json;
  const c = o?.installed ?? o?.web ?? o;
  if (typeof c?.client_id !== "string" || !c.client_id) throw new Error(`${source} is not a Google OAuth client file (no client_id)`);
  return {
    clientId: c.client_id,
    ...typeof c.client_secret === "string" && c.client_secret ? { clientSecret: c.client_secret } : {},
    authUri: typeof c.auth_uri === "string" ? c.auth_uri : GOOGLE_AUTH_URI,
    tokenUri: typeof c.token_uri === "string" ? c.token_uri : GOOGLE_TOKEN_URI
  };
}
function loadOAuthClient(file) {
  return parseOAuthClient(JSON.parse((0, import_node_fs.readFileSync)(file, "utf8")), file);
}
async function requestToken(client, params, f) {
  const body = new URLSearchParams({ client_id: client.clientId, ...params });
  if (client.clientSecret) body.set("client_secret", client.clientSecret);
  const res = await f(client.tokenUri, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
  return { ok: res.ok, status: res.status, body: await res.json().catch(() => ({})) };
}
async function refreshGoogleTokens(client, refreshToken, { fetch: f = fetch } = {}) {
  const r = await requestToken(client, { refresh_token: refreshToken, grant_type: "refresh_token" }, f);
  if (r.body.error === "invalid_grant") throw new SessionRevokedError();
  if (!r.ok || !r.body.access_token) throw new Error(`Token refresh failed: ${r.body.error || r.status}`);
  return { idToken: r.body.id_token ?? null, accessToken: r.body.access_token, expiresIn: r.body.expires_in ?? 3600, scope: r.body.scope ?? "" };
}
var base64url = (buf) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
var escapeHtml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
var page = (productName, title, message) => {
  const p = escapeHtml(productName);
  return `<!doctype html><html><head><meta charset="utf-8"><title>${p}</title></head><body style="font-family:system-ui,sans-serif;display:grid;place-items:center;height:90vh;margin:0"><div style="text-align:center"><h1 style="font-size:1.3rem;margin:0 0 8px">${escapeHtml(title)}</h1><p style="margin:0">${escapeHtml(message)}</p></div></body></html>`;
};
async function googleSignIn(client, o) {
  const f = o.fetch ?? fetch;
  if (o.signal?.aborted) throw new SignInCancelledError();
  const verifier = base64url((0, import_node_crypto.randomBytes)(32));
  const challenge = base64url((0, import_node_crypto.createHash)("sha256").update(verifier).digest());
  const state = base64url((0, import_node_crypto.randomBytes)(16));
  const name = o.productName;
  const server = import_node_http.default.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const { port } = server.address();
  const redirectUri = `http://127.0.0.1:${port}`;
  try {
    const code = await new Promise((resolve, reject) => {
      let settled = false;
      const finish = (err, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        o.signal?.removeEventListener("abort", onAbort);
        if (err) reject(err);
        else resolve(value);
      };
      const timer = setTimeout(() => finish(new Error("Sign-in timed out")), o.timeoutMs ?? SIGN_IN_TIMEOUT_MS);
      const onAbort = () => finish(new SignInCancelledError());
      o.signal?.addEventListener("abort", onAbort, { once: true });
      server.on("request", (req, res) => {
        const url = new URL(req.url || "/", redirectUri);
        if (url.pathname !== "/") {
          res.writeHead(404).end();
          return;
        }
        const error = url.searchParams.get("error");
        const got = url.searchParams.get("code");
        if (settled || url.searchParams.get("state") !== state || !got && !error) {
          res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" }).end(page(name, "Sign-in failed", "This is not the sign-in the app is waiting for."));
          return;
        }
        if (error || !got) {
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page(name, "Sign-in cancelled", "You can close this tab."));
          finish(error === "access_denied" ? new SignInCancelledError() : new Error(`Sign-in failed: ${error}`));
          return;
        }
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page(name, "Signed in", `You can close this tab and return to ${name}.`));
        finish(null, got);
      });
      const auth = new URL(client.authUri);
      auth.search = new URLSearchParams({
        client_id: client.clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: [.../* @__PURE__ */ new Set([...BASE_SCOPES, ...o.scopes ?? []])].join(" "),
        code_challenge: challenge,
        code_challenge_method: "S256",
        state,
        ...o.offline ? { access_type: "offline", prompt: "consent select_account" } : { prompt: "select_account" }
      }).toString();
      o.openBrowser(auth.toString()).catch((e) => finish(e instanceof Error ? e : new Error(String(e))));
    });
    const r = await requestToken(client, { code, redirect_uri: redirectUri, grant_type: "authorization_code", code_verifier: verifier }, f);
    if (!r.ok || !r.body.id_token || !r.body.access_token) throw new Error(`Token exchange failed: ${r.body.error || r.status}`);
    return {
      idToken: r.body.id_token,
      refreshToken: r.body.refresh_token ?? null,
      accessToken: r.body.access_token,
      expiresIn: r.body.expires_in ?? 3600,
      scope: r.body.scope ?? ""
    };
  } finally {
    server.close();
  }
}
function claimsOf(idToken) {
  let payload;
  try {
    payload = JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString("utf8"));
  } catch {
    throw new Error("Google sent an unreadable ID token");
  }
  if (typeof payload.sub !== "string" || !/^[0-9]{1,64}$/.test(payload.sub)) throw new Error("Google sent no account id");
  return {
    sub: payload.sub,
    email: typeof payload.email === "string" ? payload.email : null,
    name: typeof payload.name === "string" ? payload.name : null
  };
}

// src/google-signin/session.ts
var import_node_fs3 = require("fs");
var import_node_path2 = __toESM(require("path"), 1);

// src/store/files.ts
var import_node_crypto2 = require("crypto");
var import_node_fs2 = __toESM(require("fs"), 1);
var import_node_path = __toESM(require("path"), 1);
var RETRY_CODES = /* @__PURE__ */ new Set(["EPERM", "EBUSY", "EACCES"]);
var RETRY_DELAYS_MS = [20, 50, 100, 200, 400, 800, 1e3];
var isRetryable = (err) => RETRY_CODES.has(err?.code ?? "");
var tmpName = (file) => `${file}.${(0, import_node_crypto2.randomBytes)(6).toString("hex")}.tmp`;
var sleepSync = (ms) => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};
function writeFileAtomicSync(file, data) {
  import_node_fs2.default.mkdirSync(import_node_path.default.dirname(file), { recursive: true });
  const tmp = tmpName(file);
  const fd = import_node_fs2.default.openSync(tmp, "w");
  try {
    import_node_fs2.default.writeFileSync(fd, data);
    import_node_fs2.default.fsyncSync(fd);
  } finally {
    import_node_fs2.default.closeSync(fd);
  }
  for (let attempt = 0; ; attempt++) {
    try {
      import_node_fs2.default.renameSync(tmp, file);
      return;
    } catch (err) {
      if (!isRetryable(err) || attempt >= RETRY_DELAYS_MS.length) {
        import_node_fs2.default.rmSync(tmp, { force: true });
        throw err;
      }
      sleepSync(RETRY_DELAYS_MS[attempt]);
    }
  }
}

// src/google-signin/session.ts
var isStored = (v) => {
  const s = v;
  return !!s && typeof s.refreshToken === "string" && !!s.refreshToken && typeof s.sub === "string" && (s.email === null || typeof s.email === "string") && (s.name === null || typeof s.name === "string") && typeof s.scope === "string";
};
var GoogleSession = class {
  constructor(o) {
    this.o = o;
    this.endedFile = o.endedFile ?? import_node_path2.default.join(import_node_path2.default.dirname(o.file), `${import_node_path2.default.basename(o.file, import_node_path2.default.extname(o.file))}-ended.json`);
    this.f = o.fetch ?? fetch;
    this.now = o.now ?? Date.now;
  }
  o;
  stored = null;
  access = null;
  listeners = /* @__PURE__ */ new Set();
  pending = null;
  endedFile;
  f;
  now;
  /** Reads the kept session, if any; call once the app is ready (safeStorage needs it). An unreadable one is discarded and marked. */
  load() {
    if (!(0, import_node_fs3.existsSync)(this.o.file) || !this.o.secrets.isEncryptionAvailable()) return;
    let v;
    try {
      v = JSON.parse(this.o.secrets.decryptString((0, import_node_fs3.readFileSync)(this.o.file)));
    } catch {
      v = void 0;
    }
    if (isStored(v)) {
      this.stored = v;
      return;
    }
    (0, import_node_fs3.rmSync)(this.o.file, { force: true });
    this.markEnded("unreadable");
  }
  /** Called when the account, its scopes or the ended marker change. */
  onChange(listener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  account() {
    const s = this.stored;
    return s ? { sub: s.sub, email: s.email, name: s.name, scopes: s.scope.split(" ").filter(Boolean) } : null;
  }
  /** Whether the kept account granted a scope. */
  hasScope(scope) {
    return this.account()?.scopes.includes(scope) ?? false;
  }
  /** How the last kept session ended by itself, or null. */
  ended() {
    try {
      const m = JSON.parse((0, import_node_fs3.readFileSync)(this.endedFile, "utf8"));
      return typeof m.at === "string" && (m.why === "refused" || m.why === "unreadable") ? { at: m.at, why: m.why } : null;
    } catch {
      return null;
    }
  }
  /**
   * The browser sign-in; a sign-in already open is cancelled first. With `keep`, it asks for the extra scopes and
   * offline access and keeps the session (replacing any before; when Google sends no new refresh token for the same
   * account, the kept one stays). Without, nothing is kept. Resolves with the ID token for the page.
   */
  async signIn({ keep = true } = {}) {
    this.cancel();
    const pending = new AbortController();
    this.pending = pending;
    try {
      const t = await googleSignIn(this.o.client(), {
        productName: this.o.productName,
        openBrowser: this.o.openBrowser,
        signal: pending.signal,
        fetch: this.f,
        ...this.o.timeoutMs !== void 0 ? { timeoutMs: this.o.timeoutMs } : {},
        ...keep ? { offline: true, scopes: this.o.scopes ?? [] } : {}
      });
      if (keep) {
        const who = claimsOf(t.idToken);
        const refreshToken = t.refreshToken ?? (this.stored?.sub === who.sub ? this.stored.refreshToken : null);
        if (refreshToken) {
          this.stored = { refreshToken, ...who, scope: t.scope };
          this.access = { token: t.accessToken, expiresAt: this.now() + t.expiresIn * 1e3 };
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
  cancel() {
    this.pending?.abort();
    this.pending = null;
  }
  /** An access token for the main process only; refreshed when it is near its end, or when asked. */
  async accessToken({ refresh = false } = {}) {
    if (!refresh && this.access && this.access.expiresAt - this.now() > 6e4) return this.access.token;
    return (await this.refresh()).accessToken;
  }
  /** A fresh Google ID token for the kept account (the page signs in to Firebase with it), or null. */
  async idToken() {
    if (!this.stored) return null;
    return (await this.refresh()).idToken;
  }
  /** The user signs out: the session is forgotten on this PC (and revoked at Google only with revokeOnForget). */
  async forget() {
    this.cancel();
    const token = this.stored?.refreshToken;
    const had = this.stored !== null || this.ended() !== null;
    this.drop();
    this.clearEnded();
    if (had) this.changed();
    if (this.o.revokeOnForget && token) {
      await this.f(`${GOOGLE_REVOKE_URI}?token=${encodeURIComponent(token)}`, { method: "POST" }).catch(() => void 0);
    }
  }
  async refresh() {
    if (!this.stored) throw new Error("Not signed in to Google");
    try {
      const t = await refreshGoogleTokens(this.o.client(), this.stored.refreshToken, { fetch: this.f });
      this.access = { token: t.accessToken, expiresAt: this.now() + t.expiresIn * 1e3 };
      return t;
    } catch (err) {
      if (err instanceof SessionRevokedError) {
        this.drop();
        this.markEnded("refused");
      }
      throw err;
    }
  }
  drop() {
    this.stored = null;
    this.access = null;
    (0, import_node_fs3.rmSync)(this.o.file, { force: true });
  }
  persist() {
    if (!this.stored || !this.o.secrets.isEncryptionAvailable()) return;
    writeFileAtomicSync(this.o.file, this.o.secrets.encryptString(JSON.stringify(this.stored)));
  }
  markEnded(why) {
    try {
      writeFileAtomicSync(this.endedFile, JSON.stringify({ at: new Date(this.now()).toISOString(), why }));
    } catch {
    }
    this.changed();
  }
  clearEnded() {
    (0, import_node_fs3.rmSync)(this.endedFile, { force: true });
  }
  changed() {
    for (const l of [...this.listeners]) l();
  }
};
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  BASE_SCOPES,
  DRIVE_APPDATA_SCOPE,
  DRIVE_FILE_SCOPE,
  GOOGLE_AUTH_URI,
  GOOGLE_REVOKE_URI,
  GOOGLE_TOKEN_URI,
  GoogleSession,
  SIGN_IN_TIMEOUT_MS,
  SessionRevokedError,
  SignInCancelledError,
  claimsOf,
  googleSignIn,
  loadOAuthClient,
  parseOAuthClient,
  refreshGoogleTokens
});
