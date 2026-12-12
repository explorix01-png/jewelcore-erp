// Local copy of the shop's records and cached responses, per shop (tenant). Encrypted at rest (cipher.js).
//   records  {k: "tenant|Entity|id", te: "tenant|Entity", box: <ciphertext of the record>, pending}
//   kv       {k, box} (encrypted)  or  {k, v} for the few plain values (vault, lock settings, sync clock)
import { tx, get, put, getAllByIndex, done } from "./idb.js";
import { runQuery } from "./localQuery.js";
import { seal, unseal, onKeyChange } from "./cipher.js";

const GLOBAL_ENTITIES = new Set(["User"]);

export function tenantFor(entity, activeShopId) {
  return GLOBAL_ENTITIES.has(entity) ? "_global" : activeShopId || "_none";
}

const keyOf = (tenant, entity, id) => `${tenant}|${entity}|${id}`;

// Decrypted copy of each list, so screens do not decrypt thousands of rows on every query.
const cache = new Map(); // te -> Promise<[{k, data, pending}]>
const forget = (te) => cache.delete(te);
onKeyChange(() => cache.clear());
export function clearRecordCache() { cache.clear(); }

const readData = (rec) => (rec.box ? unseal(rec.box) : Promise.resolve(rec.data));

function loadTe(te) {
  if (!cache.has(te)) {
    const p = getAllByIndex("records", "te", te)
      .then((recs) => Promise.all(recs.map(async (r) => ({ k: r.k, data: await readData(r), pending: Boolean(r.pending) }))));
    p.catch(() => cache.delete(te));
    cache.set(te, p);
  }
  return cache.get(te);
}

/**
 * Saves server rows locally.
 *  complete: rows is the entity's full set, so local rows the server no longer has are removed (unless still waiting to sync).
 *  confirm:  rows are the server's answer to this device's own change, so they replace the waiting local version.
 *            Otherwise a row that still has a change waiting on this device is left alone (it is not overwritten
 *            by another device's version before the waiting change has been sent and checked).
 */
export async function saveRecords(tenant, entity, rows, { complete = false, confirm = false } = {}) {
  if (!Array.isArray(rows)) return;
  const te = `${tenant}|${entity}`;
  const sealed = await Promise.all(rows.filter((r) => r && r.id).map(async (row) => ({ k: keyOf(tenant, entity, row.id), box: await seal(row) })));
  forget(te);
  await tx("records", "readwrite", async (s) => {
    const existing = await done(s.index("te").getAll(te));
    const pending = new Set(existing.filter((r) => r.pending).map((r) => r.k));
    if (complete) {
      const keep = new Set(sealed.map((r) => r.k));
      for (const rec of existing) if (!keep.has(rec.k) && !rec.pending) s.delete(rec.k);
    }
    for (const r of sealed) {
      if (!confirm && pending.has(r.k)) continue;
      s.put({ k: r.k, te, box: r.box, pending: false });
    }
  });
  forget(te);
}

export async function getRecord(tenant, entity, id) {
  const rec = await get("records", keyOf(tenant, entity, id));
  return rec ? readData(rec) : null;
}

export async function queryRecords(tenant, entity, query, sort, limit) {
  const rows = await loadTe(`${tenant}|${entity}`);
  return runQuery(rows.map((r) => r.data), query, sort, limit);
}

/** Records changed on this device and not yet confirmed by the server. */
export async function pendingRecords(tenant, entity) {
  const rows = await loadTe(`${tenant}|${entity}`);
  return rows.filter((r) => r.pending).map((r) => r.data);
}

export async function putLocal(tenant, entity, record) {
  const te = `${tenant}|${entity}`;
  const box = await seal(record);
  forget(te);
  await put("records", { k: keyOf(tenant, entity, record.id), te, box, pending: true });
  forget(te);
}

export async function patchLocal(tenant, entity, id, patch) {
  const current = await getRecord(tenant, entity, id);
  if (!current) return null;
  const next = { ...current, ...patch, updated_date: new Date().toISOString() };
  await putLocal(tenant, entity, next);
  return next;
}

export async function removeLocal(tenant, entity, id) {
  forget(`${tenant}|${entity}`);
  await tx("records", "readwrite", (s) => done(s.delete(keyOf(tenant, entity, id))));
}

/** Re-encrypts rows written before encryption existed (devices updated from an earlier version). */
export async function sealLegacyRows() {
  const all = await tx("records", "readonly", (s) => done(s.getAll()));
  const legacy = all.filter((r) => r.data !== undefined && !r.box);
  if (!legacy.length) return 0;
  const sealed = await Promise.all(legacy.map(async (r) => ({ k: r.k, te: r.te, box: await seal(r.data), pending: Boolean(r.pending) })));
  await tx("records", "readwrite", (s) => { for (const r of sealed) s.put(r); });
  cache.clear();
  return sealed.length;
}

// ---- small values

export async function kvGet(key) {
  const row = await get("kv", key);
  if (!row) return undefined;
  return row.box ? unseal(row.box) : row.v;
}

export async function kvSet(key, value) {
  await put("kv", { k: key, box: await seal(value), at: Date.now() });
}

/** Plain (unencrypted) values: only for things needed before unlock or not sensitive. */
export async function kvGetPlain(key) {
  const row = await get("kv", key);
  return row ? row.v : undefined;
}
export async function kvSetPlain(key, value) {
  await put("kv", { k: key, v: value, at: Date.now() });
}
