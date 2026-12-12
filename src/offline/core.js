// Offline-capable wrappers used by src/api/client.js.
// Reads: network first, saved locally; on no connection, answered from the device copy.
// Writes: sent directly when online; on no connection, applied on the device and queued (see sync.js).
import { tenantFor, saveRecords, getRecord, queryRecords, pendingRecords, kvGet, kvSet } from "./store.js";
import { enqueue, listQueue } from "./queue.js";
import { classifyFunction, functionLabel, entityLabel, updateTarget } from "./policy.js";
import { applyEntityWrite, applyFunctionWrite } from "./optimistic.js";
import { runQuery } from "./localQuery.js";

let transport = null; // { request(url, options), getActiveShopId(), getToken() }
let syncTrigger = () => {};

export function configureOffline(t) { transport = t; }
export function onQueued(fn) { syncTrigger = fn; }

export function isNetworkError(err) {
  return Boolean(err && (err.isNetworkError || err.name === "TypeError" || err.name === "AbortError"));
}

const browserOffline = () => typeof navigator !== "undefined" && navigator.onLine === false;

export function offlineError(what) {
  const message = `No internet connection. ${what} needs internet. Please try again when you are back online.`;
  const err = new Error(message);
  err.status = 0;
  err.isOffline = true;
  err.response = { status: 0, data: { error: message, offline: true } };
  return err;
}

const shop = () => transport.getActiveShopId();
const newKey = () => crypto.randomUUID();
// Cached responses are kept per user (token) and shop so a shared device never shows one user's cache to another.
const scope = () => `${(transport.getToken() || "").slice(-24)}|${shop() || "_none"}`;

/**
 * The version a queued update starts from. Only the first waiting change to a record carries it: later ones queue
 * behind it (and wait if it turns into a conflict), so they are not mistaken for conflicts themselves.
 */
async function baseVersion(tenant, entity, id) {
  if (!entity || !id) return null;
  const q = await listQueue().catch(() => []);
  if (q.some((i) => i.tenant === tenant && ((i.base && i.base.id === id) || i.url.includes(id) || (i.creates || []).includes(id)))) return null;
  const current = await getRecord(tenant, entity, id).catch(() => null);
  return current && current.updated_date ? { entity, id, updated: current.updated_date } : null;
}

async function hasPendingFor(tenant) {
  const q = await listQueue();
  return q.some((i) => i.tenant === tenant);
}

// ---------------------------------------------------------------- reads

export async function entityList(entity, query, sort, limit, networkCall) {
  const tenant = tenantFor(entity, shop());
  if (!browserOffline()) {
    try {
      const rows = await networkCall();
      const unfiltered = !query || Object.keys(query).length === 0;
      await saveRecords(tenant, entity, rows, { complete: unfiltered && rows.length < Number(limit || 100) }).catch(() => {});
      // Changes made on this device that the server has not received yet still show in lists.
      if (await hasPendingFor(tenant).catch(() => false)) {
        const local = (await pendingRecords(tenant, entity)).filter((r) => !rows.some((x) => x.id === r.id));
        if (local.length) return runQuery([...rows, ...local], query, sort, limit);
      }
      return rows;
    } catch (err) {
      if (!isNetworkError(err)) throw err;
    }
  }
  return queryRecords(tenant, entity, query || {}, sort, limit);
}

export async function entityGet(entity, id, networkCall) {
  const tenant = tenantFor(entity, shop());
  if (!browserOffline()) {
    try {
      const row = await networkCall();
      await saveRecords(tenant, entity, [row]).catch(() => {});
      return row;
    } catch (err) {
      if (err.status === 404) {
        const local = await getRecord(tenant, entity, id).catch(() => null);
        if (local && local.provisional) return local; // provisional bill not synced yet
      }
      if (!isNetworkError(err)) throw err;
    }
  }
  const local = await getRecord(tenant, entity, id);
  if (local) return local;
  const err = new Error(`${entity} not available offline`);
  err.status = 404;
  err.response = { status: 404, data: { error: err.message } };
  throw err;
}

async function cachedRead(cacheKey, networkCall, what) {
  if (!browserOffline()) {
    try {
      const data = await networkCall();
      await kvSet(cacheKey, data).catch(() => {});
      return data;
    } catch (err) {
      if (!isNetworkError(err)) throw err;
    }
  }
  const cached = await kvGet(cacheKey).catch(() => undefined);
  if (cached !== undefined) return cached;
  throw offlineError(what);
}

export function authMe(networkCall) {
  return cachedRead(`me|${(transport.getToken() || "").slice(-24)}`, networkCall, "Signing in");
}

// ---------------------------------------------------------------- writes

/** Applies nothing itself: stores an already-applied change for sync.js, under the key the online attempt used. */
async function queueWrite(item) {
  await enqueue(item);
  syncTrigger();
}

/** True when this write must wait in the queue (offline, or older offline changes still waiting — order matters). */
async function mustQueue(tenant) {
  return browserOffline() || (await hasPendingFor(tenant).catch(() => false));
}

export async function entityWrite(entity, method, id, body, networkCall) {
  const tenant = tenantFor(entity, shop());
  const key = newKey();
  // Creates get their id on the device so later offline changes can refer to them.
  const stamped = method === "POST" && body && !body.id ? { ...body, id: newKey() } : body;
  if (!(await mustQueue(tenant))) {
    try {
      const data = await networkCall(stamped, key);
      if (data && data.id && method !== "DELETE") await saveRecords(tenant, entity, [data], { confirm: true }).catch(() => {});
      return data;
    } catch (err) {
      if (!isNetworkError(err)) throw err;
      // It may have reached the server: the queued copy reuses the same key, so a repeat is ignored.
    }
  }
  const base = method === "PUT" ? await baseVersion(tenant, entity, id) : null;
  const local = await applyEntityWrite(tenant, entity, method, id, stamped);
  await queueWrite({
    base,
    key, tenant, method, url: `/api/entities/${entity}${id ? `/${id}` : ""}`,
    body: method === "DELETE" ? undefined : local.body, label: entityLabel(entity, method),
    kind: "entity", records: local.records, creates: method === "POST" ? [local.body.id] : [],
  });
  return local.result;
}

export async function functionCall(name, payload, networkCall) {
  const kind = classifyFunction(name, payload);
  const what = functionLabel(name, payload);
  if (kind === "read") {
    // The session is cached per user only: it is what tells the app which shop is active after an offline restart.
    const cacheKey = name === "resolveSession"
      ? `session|${(transport.getToken() || "").slice(-24)}`
      : `fn|${scope()}|${name}|${JSON.stringify(payload || {})}`;
    return cachedRead(cacheKey, () => networkCall(undefined), what);
  }
  const key = newKey();
  if (kind === "online") {
    if (browserOffline()) throw offlineError(what);
    try { return await networkCall(key); } catch (err) {
      if (isNetworkError(err)) throw offlineError(what);
      throw err;
    }
  }
  // Queueable write: online first; otherwise applied on the device and queued under the same key.
  const tenant = tenantFor(name, shop());
  if (!(await mustQueue(tenant))) {
    try { return await networkCall(key); } catch (err) {
      if (!isNetworkError(err)) throw err;
    }
  }
  const target = updateTarget(name, payload);
  const base = target ? await baseVersion(tenant, target.entity, target.id) : null;
  const local = await applyFunctionWrite(tenant, name, payload || {});
  await queueWrite({
    base,
    key, tenant, method: "POST", url: `/api/functions/${name}`, body: local.payload, label: what,
    kind: "function", fn: name, records: local.records, creates: local.creates || [], provisional: local.provisional || null,
  });
  return local.result;
}
