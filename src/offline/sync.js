// Sends queued offline changes, oldest first, one at a time.
//  - no connection            → stop; everything stays queued (order kept) and is retried automatically
//  - server accepted           → removed from the queue; the device copy is replaced by the server's records
//  - server refused (4xx)      → marked failed with the server's reason (shown on the Sync screen)
//  - server error (5xx)        → retried; failed after 5 attempts
//  - needs a record whose create failed → failed ("waits for …"), so nothing is sent against a missing record
//  - session expired (401)     → stop until the user signs in again
import { listQueue, updateItem, removeItem, notifyQueueChanged } from "./queue.js";
import { saveRecords, removeLocal } from "./store.js";

const MAX_SERVER_ERRORS = 5;
let running = null;
let auth = { getToken: () => null };

export function configureSync(a) { auth = a; }

async function send(item, method, url, body) {
  const headers = { "Content-Type": "application/json" };
  if (item.key) headers["x-idempotency-key"] = item.key;
  const token = auth.getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  // Always the shop the change was made in, even if the user switched shop since.
  if (item.tenant && !item.tenant.startsWith("_")) { headers["x-tenant-id"] = item.tenant; headers["x-shop-id"] = item.tenant; }
  const res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, ok: res.ok, data };
}

async function fetchRecord(item, entity, id) {
  const res = await send({ ...item, key: undefined }, "GET", `/api/entities/${entity}/${id}`).catch(() => null);
  if (!res) return;
  if (res.ok && res.data && res.data.id) await saveRecords(item.tenant, entity, [res.data]);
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
    if (items && items.ok && Array.isArray(items.data)) await saveRecords(item.tenant, "BillItem", items.data);
    for (const ref of item.records || []) if (ref.entity === "InventoryItem") await fetchRecord(item, ref.entity, ref.id);
    return;
  }
  if (item.kind === "entity" && data && data.id && item.method !== "DELETE") {
    await saveRecords(item.tenant, item.url.split("/")[3], [data]);
    return;
  }
  for (const ref of item.records || []) await fetchRecord(item, ref.entity, ref.id);
}

async function runOnce() {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  const items = await listQueue();
  const blocked = new Set(); // ids whose create failed
  for (const item of items) {
    const refersToBlocked = [...blocked].find((id) => JSON.stringify(item.body || {}).includes(id) || item.url.includes(id));
    if (item.status === "failed" || refersToBlocked) {
      if (item.status !== "failed") {
        await updateItem(item.seq, { status: "failed", error: "Waits for an earlier change that failed. Fix or discard that one first." });
      }
      (item.creates || []).forEach((id) => blocked.add(id));
      continue;
    }
    let res;
    try {
      res = await send(item, item.method, item.url, item.body);
    } catch {
      return; // connection lost: stop, keep order, retry later
    }
    if (res.ok && !(res.data && res.data.success === false)) {
      await reconcile(item, res.data).catch(() => {});
      await removeItem(item.seq);
      continue;
    }
    if (res.status === 401) return; // signed out / session expired: wait for a new sign-in
    if (res.status === 502 || res.status === 503 || res.status === 504) return; // server down/starting: retry later
    const attempts = (item.attempts || 0) + 1;
    const reason = (res.data && (res.data.error || res.data.message)) || `Server returned ${res.status}`;
    if (res.status >= 500 && attempts < MAX_SERVER_ERRORS) {
      await updateItem(item.seq, { attempts, error: reason });
      return; // transient server problem: keep order, try again later
    }
    await updateItem(item.seq, { status: "failed", attempts, error: reason });
    (item.creates || []).forEach((id) => blocked.add(id));
  }
}

/** Runs one sync pass (concurrent callers share it). */
export function syncNow() {
  if (!running) running = runOnce().finally(() => { running = null; notifyQueueChanged(); });
  return running;
}

export async function retryItem(seq) {
  await updateItem(seq, { status: "pending", error: null, attempts: 0 });
  // Changes that were only waiting for this one get another chance too.
  for (const it of await listQueue()) {
    if (it.status === "failed" && String(it.error || "").startsWith("Waits for")) await updateItem(it.seq, { status: "pending", error: null });
  }
  return syncNow();
}

/** Drops a queued change and the records it created on this device. */
export async function discardItem(seq) {
  const item = (await listQueue()).find((i) => i.seq === seq);
  if (!item) return;
  const created = new Set(item.creates || []);
  for (const ref of item.records || []) {
    if (created.has(ref.id) || ref.entity === "Bill" || ref.entity === "BillItem") await removeLocal(item.tenant, ref.entity, ref.id);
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
