// Two-way sync with the central server.
//
// Upload (this device's changes, oldest first, one at a time):
//  - no connection            → stop; everything stays queued (order kept) and is retried automatically
//  - server accepted           → removed from the queue; the device copy is replaced by the server's records
//  - changed on another device → 'conflict': kept for the owner to decide (Sync screen); nothing is overwritten,
//                                and later changes to the same record wait behind it
//  - item already sold         → 'conflict' too (the shop is notified by the server)
//  - server refused (4xx)      → 'failed' with the server's reason (shown on the Sync screen)
//  - server error (5xx)        → retried; failed after 5 attempts
//  - session expired (401)     → stop until the user signs in again (device removed → local copy wiped)
// Retrying can never duplicate: every change carries the idempotency key of its first attempt.
//
// Download (other devices' changes): after uploading, records of the active shop changed on the server since the
// last download are saved on this device (a waiting local change is never overwritten by them).
import { listQueue, updateItem, removeItem, notifyQueueChanged } from "./queue.js";
import { saveRecords, removeLocal, kvGetPlain, kvSetPlain } from "./store.js";
import { hasDataKey } from "./cipher.js";

const MAX_SERVER_ERRORS = 5;
const MAX_PULL_PAGES = 20;
export const SYNC_EVENT = "jx:synced";
export const REMOTE_CHANGES_EVENT = "jx:remote-changes";

let running = null;
let auth = { getToken: () => null, getActiveShopId: () => null, getDeviceName: () => "", onRevoked: () => {} };

export function configureSync(a) { auth = { ...auth, ...a }; }

const online = () => !(typeof navigator !== "undefined" && navigator.onLine === false);

async function send(item, method, url, body, extraHeaders = {}) {
  const headers = { "Content-Type": "application/json", "x-offline-sync": "1", ...extraHeaders };
  if (item.key) headers["x-idempotency-key"] = item.key;
  const token = auth.getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const deviceName = auth.getDeviceName();
  if (deviceName) headers["x-device-name"] = encodeURIComponent(deviceName).slice(0, 120);
  // Always the shop the change was made in, even if the user switched shop since.
  if (item.tenant && !item.tenant.startsWith("_")) { headers["x-tenant-id"] = item.tenant; headers["x-shop-id"] = item.tenant; }
  const res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (res.status === 401 && data && data.code === "DEVICE_REVOKED") auth.onRevoked();
  return { status: res.status, ok: res.ok, data };
}

const baseHeaders = (base) => (base && base.entity && base.id && base.updated
  ? { "x-base-entity": base.entity, "x-base-id": base.id, "x-base-updated": base.updated }
  : {});

async function fetchRecord(item, entity, id) {
  const res = await send({ ...item, key: undefined }, "GET", `/api/entities/${entity}/${id}`).catch(() => null);
  if (!res) return;
  if (res.ok && res.data && res.data.id) await saveRecords(item.tenant, entity, [res.data], { confirm: true });
  else if (res.status === 404) await removeLocal(item.tenant, entity, id);
}

/** Replaces the device's optimistic records with what the server actually saved. */
async function reconcile(item, data) {
  if (item.provisional && data && data.bill_id) {
    for (const ref of item.records || []) {
      if (ref.entity === "Bill" || ref.entity === "BillItem") await removeLocal(item.tenant, ref.entity, ref.id);
    }
    await fetchRecord(item, "Bill", data.bill_id);
    const items = await send({ ...item, key: undefined }, "POST", "/api/entities/BillItem/filter", { query: { bill_id: data.bill_id }, limit: 200 }).catch(() => null);
    if (items && items.ok && Array.isArray(items.data)) await saveRecords(item.tenant, "BillItem", items.data, { confirm: true });
    for (const ref of item.records || []) if (ref.entity === "InventoryItem") await fetchRecord(item, ref.entity, ref.id);
    return;
  }
  if (item.kind === "entity" && data && data.id && item.method !== "DELETE") {
    await saveRecords(item.tenant, item.url.split("/")[3], [data], { confirm: true });
    return;
  }
  for (const ref of item.records || []) await fetchRecord(item, ref.entity, ref.id);
}

/** Returns false when the pass stopped early (no connection / server down / signed out). */
async function upload() {
  const items = await listQueue();
  const blocked = new Set(); // ids whose create failed, or records with an undecided conflict
  for (const item of items) {
    const touches = (id) => JSON.stringify(item.body || {}).includes(id) || item.url.includes(id) || (item.base && item.base.id === id);
    const refersToBlocked = [...blocked].find(touches);
    if (item.status === "failed" || item.status === "conflict" || refersToBlocked) {
      if (item.status === "pending") {
        await updateItem(item.seq, { status: "failed", error: "Waits for an earlier change that failed or has a conflict. Resolve that one first." });
      }
      (item.creates || []).forEach((id) => blocked.add(id));
      if (item.base && item.base.id) blocked.add(item.base.id);
      continue;
    }
    let res;
    try {
      res = await send(item, item.method, item.url, item.body, baseHeaders(item.base));
    } catch {
      return false; // connection lost: stop, keep order, retry later
    }
    if (res.ok && !(res.data && res.data.success === false)) {
      await reconcile(item, res.data).catch(() => {});
      await removeItem(item.seq);
      continue;
    }
    if (res.status === 401) return false; // signed out / session expired / device removed
    if (res.status === 502 || res.status === 503 || res.status === 504) return false; // server down/starting: retry later
    const code = res.data && res.data.code;
    const reason = (res.data && (res.data.error || res.data.message)) || `Server returned ${res.status}`;
    if (code === "CONFLICT" || code === "STOCK_CONFLICT") {
      await updateItem(item.seq, {
        status: "conflict", conflict: code === "CONFLICT" ? "record" : "stock", error: reason,
        server_record: res.data.server_record || null,
      });
      (item.creates || []).forEach((id) => blocked.add(id));
      if (item.base && item.base.id) blocked.add(item.base.id);
      continue;
    }
    const attempts = (item.attempts || 0) + 1;
    if (res.status >= 500 && attempts < MAX_SERVER_ERRORS) {
      await updateItem(item.seq, { attempts, error: reason });
      return false; // transient server problem: keep order, try again later
    }
    await updateItem(item.seq, { status: "failed", attempts, error: reason });
    (item.creates || []).forEach((id) => blocked.add(id));
  }
  return true;
}

/** Downloads records changed on the server (by any device) since the last download. */
async function download() {
  const tenant = auth.getActiveShopId();
  if (!tenant) return true;
  const cursorKey = `pull|${tenant}`;
  let since = (await kvGetPlain(cursorKey)) || "";
  let changed = 0;
  for (let page = 0; page < MAX_PULL_PAGES; page++) {
    let res;
    try {
      res = await send({ tenant }, "GET", `/api/sync/changes?since=${encodeURIComponent(since)}`);
    } catch {
      return false;
    }
    if (!res.ok || !res.data) return false;
    for (const [entity, rows] of Object.entries(res.data.changes || {})) {
      await saveRecords(tenant, entity, rows);
      changed += rows.length;
    }
    since = res.data.server_time;
    await kvSetPlain(cursorKey, since);
    if (!res.data.more) break;
  }
  if (changed > 0 && typeof window !== "undefined") window.dispatchEvent(new CustomEvent(REMOTE_CHANGES_EVENT, { detail: { changed } }));
  return true;
}

async function runOnce() {
  if (!online() || !hasDataKey() || !auth.getToken()) return;
  const uploaded = await upload();
  if (!uploaded) return;
  const downloaded = await download().catch(() => false);
  if (downloaded) {
    const tenant = auth.getActiveShopId();
    if (tenant) await kvSetPlain(`lastSync|${tenant}`, new Date().toISOString());
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(SYNC_EVENT));
  }
}

/** Runs one sync pass (concurrent callers share it). */
export function syncNow() {
  if (!running) running = runOnce().catch(() => {}).finally(() => { running = null; notifyQueueChanged(); });
  return running;
}

export async function lastSyncTime() {
  const tenant = auth.getActiveShopId();
  return tenant ? kvGetPlain(`lastSync|${tenant}`).catch(() => null) : null;
}

export async function retryItem(seq) {
  await updateItem(seq, { status: "pending", error: null, conflict: null, attempts: 0 });
  // Changes that were only waiting for this one get another chance too.
  for (const it of await listQueue()) {
    if (it.status === "failed" && String(it.error || "").startsWith("Waits for")) await updateItem(it.seq, { status: "pending", error: null });
  }
  return syncNow();
}

/** Conflict: send this device's version anyway (the owner chose it). */
export async function keepMine(seq) {
  await updateItem(seq, { status: "pending", error: null, conflict: null, base: null, server_record: null, attempts: 0 });
  return retryItem(seq);
}

/** Conflict: keep the other device's version and drop this device's change. */
export async function keepTheirs(seq) {
  const item = (await listQueue()).find((i) => i.seq === seq);
  if (!item) return;
  if (item.server_record && item.base) await saveRecords(item.tenant, item.base.entity, [item.server_record], { confirm: true });
  await discardItem(seq, { keepRecords: Boolean(item.server_record) });
  for (const it of await listQueue()) {
    if (it.status === "failed" && String(it.error || "").startsWith("Waits for")) await updateItem(it.seq, { status: "pending", error: null });
  }
  return syncNow();
}

/** Drops a queued change and the records it created on this device. */
export async function discardItem(seq, { keepRecords = false } = {}) {
  const item = (await listQueue()).find((i) => i.seq === seq);
  if (!item) return;
  const created = new Set(item.creates || []);
  if (!keepRecords) {
    for (const ref of item.records || []) {
      if (created.has(ref.id) || ref.entity === "Bill" || ref.entity === "BillItem") await removeLocal(item.tenant, ref.entity, ref.id);
    }
  }
  await removeItem(seq);
}

let started = false;
/** Syncs on start, when the connection returns, when the app comes to the foreground, and every 20 s. */
export function startSync() {
  if (started || typeof window === "undefined") return;
  started = true;
  window.addEventListener("online", () => syncNow());
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") syncNow(); });
  setInterval(() => syncNow(), 20000);
  syncNow();
}
