"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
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
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/update/server-index.ts
var server_index_exports = {};
__export(server_index_exports, {
  createFeedHandler: () => createFeedHandler,
  feedFileName: () => feedFileName,
  isOwner: () => isOwner,
  nodeFeedHandler: () => nodeFeedHandler
});
module.exports = __toCommonJS(server_index_exports);

// src/update/server.ts
var FEED_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}\.(yml|exe|blockmap|dmg|zip)$/;
function feedFileName(raw) {
  let name;
  try {
    name = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (name.includes("/") || name.includes("\\") || name.includes("..")) return null;
  return FEED_FILE.test(name) ? name : null;
}
var answer = (status, body, headers = {}) => ({
  status,
  headers: { "cache-control": "private, no-store", "content-type": "text/plain; charset=utf-8", ...headers },
  body
});
var errorText = (e) => e instanceof Error ? e.stack ?? e.message : String(e);
var consoleLog = (line) => console.error(line);
function isOwner(user, owners) {
  if (owners.uids?.includes(user.uid)) return true;
  const email = user.email?.toLowerCase();
  return !!email && user.email_verified === true && (owners.emails ?? []).some((e) => e.toLowerCase() === email);
}
function createFeedHandler(o) {
  if (!o.owners.uids?.length && !o.owners.emails?.length) throw new Error("desktop-kit/update/server: name at least one owner");
  const log = o.log ?? (() => {
  });
  const fail = o.log ?? consoleLog;
  const handle = async (req) => {
    if (req.method !== "GET" && req.method !== "HEAD") return answer(405, "Method not allowed", { allow: "GET, HEAD" });
    const file = feedFileName(req.file);
    if (!file) return answer(404, "Not found");
    const m = /^Bearer\s+(\S+)$/i.exec(req.authorization?.trim() ?? "");
    if (!m) return answer(401, "Sign in first", { "www-authenticate": "Bearer" });
    let user;
    try {
      user = await o.verifyIdToken(m[1]);
    } catch {
      return answer(401, "Sign in again", { "www-authenticate": 'Bearer error="invalid_token"' });
    }
    if (!isOwner(user, o.owners)) {
      log(`update feed: ${file} refused to ${user.uid}`);
      return answer(403, "Not yours");
    }
    let url;
    try {
      url = await o.signedUrl(file);
    } catch (e) {
      fail(`update feed: ${file} failed at the storage: ${errorText(e)}`);
      return answer(500, "Try again later");
    }
    if (!url) return answer(404, "Not found");
    log(`update feed: ${file} to ${user.uid}`);
    return answer(302, "", { location: url });
  };
  return Object.assign(handle, { log: fail });
}
function nodeFeedHandler(handler, fileOf = (req) => (req.url ?? "").split("?")[0].split("/").pop() ?? "") {
  const log = handler.log ?? consoleLog;
  const send = (req, res, r) => {
    res.writeHead(r.status, r.headers);
    res.end(req.method === "HEAD" ? void 0 : r.body);
  };
  const serve = async (req, res) => {
    send(req, res, await handler({ method: req.method ?? "GET", file: fileOf(req), authorization: req.headers.authorization ?? null }));
  };
  return (req, res) => {
    serve(req, res).catch((e) => {
      try {
        log(`update feed: ${req.method ?? "GET"} ${(req.url ?? "").split("?")[0]} failed: ${errorText(e)}`);
      } catch {
      }
      try {
        if (!res.headersSent) send(req, res, answer(500, "Try again later"));
        else if (!res.writableEnded) res.end();
      } catch {
        res.destroy();
      }
    });
  };
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  createFeedHandler,
  feedFileName,
  isOwner,
  nodeFeedHandler
});
