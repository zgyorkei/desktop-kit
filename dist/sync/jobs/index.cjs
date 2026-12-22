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

// src/sync/jobs.ts
var jobs_exports = {};
__export(jobs_exports, {
  DEFAULT_JOBS_COLLECTION: () => DEFAULT_JOBS_COLLECTION,
  DEFAULT_STATUS_COLLECTION: () => DEFAULT_STATUS_COLLECTION,
  JOB_TIMING: () => JOB_TIMING,
  canCancel: () => canCancel,
  createJobs: () => createJobs,
  dailyJobAction: () => dailyJobAction,
  dailyJobId: () => dailyJobId,
  isDesktopOnline: () => isDesktopOnline,
  newJob: () => newJob,
  newJobId: () => newJobId,
  outcomeFor: () => outcomeFor,
  shouldClaim: () => shouldClaim,
  stalePendingMs: () => stalePendingMs
});
module.exports = __toCommonJS(jobs_exports);
var DEFAULT_STATUS_COLLECTION = "desktopStatus";
var DEFAULT_JOBS_COLLECTION = "desktopJobs";
var JOB_TIMING = {
  heartbeatMs: 4 * 60 * 1e3,
  onlineWindowMs: 10 * 60 * 1e3,
  claimTimeoutMs: 45 * 1e3,
  runTimeoutMs: 45 * 60 * 1e3,
  dailyRetryMs: 30 * 60 * 1e3
};
var stalePendingMs = (t = JOB_TIMING) => t.claimTimeoutMs + 15 * 1e3;
var ms = (iso) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : null;
};
function isDesktopOnline(lastSeenAt, now = Date.now(), t = JOB_TIMING) {
  const seen = ms(lastSeenAt);
  return seen != null && now - seen < t.onlineWindowMs && seen - now < t.onlineWindowMs;
}
function shouldClaim(job, now = Date.now(), t = JOB_TIMING) {
  if (!job || job.status !== "pending") return false;
  const asked = ms(job.requestedAt);
  return asked != null && now - asked < stalePendingMs(t);
}
var canCancel = (job) => job?.status === "pending";
function outcomeFor(status) {
  if (status === "done") return "done";
  if (status === "failed") return "failed";
  if (status === "cancelled") return "unavailable";
  return null;
}
function newJob(userId, kind, payload, now = /* @__PURE__ */ new Date()) {
  return { ...payload, userId, kind, status: "pending", requestedAt: now.toISOString() };
}
function newJobId() {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
var dailyJobId = (uid, day, prefix = "daily") => `${prefix}-${uid}-${day}`;
function dailyJobAction(existing, now = Date.now(), t = JOB_TIMING) {
  if (!existing) return "create";
  switch (existing.status) {
    case "done":
      return "done";
    case "failed":
    case "cancelled":
      return now - (ms(existing.finishedAt) ?? 0) > t.dailyRetryMs ? "retry" : "wait";
    case "pending":
      return shouldClaim(existing, now, t) ? "wait" : "retry";
    case "running":
      return now - (ms(existing.claimedAt) ?? 0) > t.runTimeoutMs ? "retry" : "wait";
    default:
      return "wait";
  }
}
function createJobs(api, db, o = {}) {
  const statusColl = o.statusCollection ?? DEFAULT_STATUS_COLLECTION;
  const jobsColl = o.jobsCollection ?? DEFAULT_JOBS_COLLECTION;
  const t = { ...JOB_TIMING, ...o.timing };
  const now = o.now ?? (() => /* @__PURE__ */ new Date());
  const warn = o.warn ?? (() => {
  });
  const iso = () => now().toISOString();
  function serve(uid, run, { enabled = () => true } = {}) {
    let stopped = false;
    const beat = () => {
      if (stopped || !enabled()) return;
      api.setDoc(api.doc(db, statusColl, uid), { lastSeenAt: iso(), ...o.appVersion ? { appVersion: o.appVersion } : {} }).catch((err) => warn(`The desktop heartbeat failed (is the ${statusColl} rule published?)`, err));
    };
    beat();
    const timer = setInterval(beat, t.heartbeatMs);
    const inFlight = /* @__PURE__ */ new Set();
    let queue = Promise.resolve();
    const claim = async (id) => {
      const ref = api.doc(db, jobsColl, id);
      try {
        return await api.runTransaction(db, async (tx) => {
          const snap = await tx.get(ref);
          const job = snap.data();
          if (!job || !shouldClaim(job, now().getTime(), t)) return null;
          tx.update(ref, { status: "running", claimedAt: iso() });
          return { ...job, id };
        });
      } catch (err) {
        warn(`Could not claim job ${id}`, err);
        return null;
      }
    };
    const finish = (id, status, error) => api.updateDoc(api.doc(db, jobsColl, id), { status, finishedAt: iso(), ...error ? { error: error.slice(0, 300) } : {} }).catch((err) => warn(`Could not finish job ${id}`, err));
    const take = (id) => {
      inFlight.add(id);
      queue = queue.then(async () => {
        try {
          if (stopped || !enabled()) return;
          const job = await claim(id);
          if (!job) return;
          try {
            await run(job);
            await finish(id, "done");
          } catch (err) {
            await finish(id, "failed", err instanceof Error ? err.message : String(err));
          }
        } finally {
          inFlight.delete(id);
        }
      });
    };
    const pending = api.query(api.collection(db, jobsColl), api.where("userId", "==", uid), api.where("status", "==", "pending"));
    const unsubscribe = api.onSnapshot(
      pending,
      (snap) => {
        for (const d of snap.docs) {
          if (!inFlight.has(d.id) && shouldClaim(d.data(), now().getTime(), t)) take(d.id);
        }
      },
      (err) => warn(`The job subscription failed (is the ${jobsColl} rule published?)`, err)
    );
    return () => {
      stopped = true;
      clearInterval(timer);
      unsubscribe();
    };
  }
  function watchDesktop(uid, onSeen) {
    return api.onSnapshot(
      api.doc(db, statusColl, uid),
      (snap) => onSeen(snap.data()?.lastSeenAt ?? null),
      () => onSeen(null)
    );
  }
  async function delegate(uid, kind, payload, lastSeenAt) {
    if (!isDesktopOnline(lastSeenAt, now().getTime(), t)) return "unavailable";
    const ref = api.doc(db, jobsColl, newJobId());
    try {
      await api.setDoc(ref, newJob(uid, kind, payload, now()));
    } catch (err) {
      warn("Could not hand the job to the desktop", err);
      return "unavailable";
    }
    const outcome = await new Promise((resolve) => {
      let settled = false;
      const timers = {};
      let unsubscribe = () => {
      };
      const settle = (x) => {
        if (settled) return;
        settled = true;
        clearTimeout(timers.claim);
        clearTimeout(timers.run);
        unsubscribe();
        resolve(x);
      };
      unsubscribe = api.onSnapshot(
        ref,
        (snap) => {
          const job = snap.data();
          const x = outcomeFor(job?.status);
          if (x) return settle(x);
          if (job?.status === "running" && !timers.run) {
            clearTimeout(timers.claim);
            timers.run = setTimeout(() => settle("failed"), t.runTimeoutMs);
          }
        },
        () => settle("unavailable")
      );
      if (settled) return unsubscribe();
      const cancelUnclaimed = async () => {
        try {
          const cancelled = await api.runTransaction(db, async (tx) => {
            const snap = await tx.get(ref);
            if (!canCancel(snap.data())) return false;
            tx.update(ref, { status: "cancelled", finishedAt: iso() });
            return true;
          });
          if (cancelled) settle("unavailable");
        } catch {
          settle("unavailable");
        }
      };
      timers.claim = setTimeout(() => {
        void cancelUnclaimed();
      }, t.claimTimeoutMs);
    });
    await api.deleteDoc(ref).catch(() => {
    });
    return outcome;
  }
  async function scheduleDaily(uid, day, kind, payload, prefix = "daily") {
    const ref = api.doc(db, jobsColl, dailyJobId(uid, day, prefix));
    return api.runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const action = dailyJobAction(snap.exists() ? snap.data() : void 0, now().getTime(), t);
      if (action === "create" || action === "retry") tx.set(ref, newJob(uid, kind, payload, now()));
      return action;
    });
  }
  return { serve, watchDesktop, delegate, scheduleDaily, timing: t };
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  DEFAULT_JOBS_COLLECTION,
  DEFAULT_STATUS_COLLECTION,
  JOB_TIMING,
  canCancel,
  createJobs,
  dailyJobAction,
  dailyJobId,
  isDesktopOnline,
  newJob,
  newJobId,
  outcomeFor,
  shouldClaim,
  stalePendingMs
});
