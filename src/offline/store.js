// Local copy of the shop's records and cached responses, per shop (tenant).
import { tx, get, put, getAllByIndex, done } from "./idb.js";
import { runQuery } from "./localQuery.js";

const GLOBAL_ENTITIES = new Set(["User"]);

export function tenantFor(entity, activeShopId) {
  return GLOBAL_ENTITIES.has(entity) ? "_global" : activeShopId || "_none";
}

const keyOf = (tenant, entity, id) => `${tenant}|${entity}|${id}`;

/**
 * Saves server rows locally. `complete` means rows is the entity's full set (unfiltered list shorter than its limit),
 * so local rows the server no longer has are removed — except ones still waiting to sync.
 */
export async function saveRecords(tenant, entity, rows, { complete = false } = {}) {
  if (!Array.isArray(rows)) return;
  const te = `${tenant}|${entity}`;
  await tx("records", "readwrite", async (s) => {
    if (complete) {
      const keep = new Set(rows.map((r) => keyOf(tenant, entity, r.id)));
      const existing = await done(s.index("te").getAll(te));
      for (const rec of existing) if (!keep.has(rec.k) && !rec.pending) s.delete(rec.k);
    }
    for (const row of rows) {
      if (row && row.id) s.put({ k: keyOf(tenant, entity, row.id), te, data: row, pending: false });
    }
  });
}

export async function getRecord(tenant, entity, id) {
  const rec = await get("records", keyOf(tenant, entity, id));
  return rec ? rec.data : null;
}

export async function queryRecords(tenant, entity, query, sort, limit) {
  const recs = await getAllByIndex("records", "te", `${tenant}|${entity}`);
  return runQuery(recs.map((r) => r.data), query, sort, limit);
}

/** Records changed on this device and not yet confirmed by the server. */
export async function pendingRecords(tenant, entity) {
  const recs = await getAllByIndex("records", "te", `${tenant}|${entity}`);
  return recs.filter((r) => r.pending).map((r) => r.data);
}

export async function putLocal(tenant, entity, record) {
  await put("records", { k: keyOf(tenant, entity, record.id), te: `${tenant}|${entity}`, data: record, pending: true });
}

export async function patchLocal(tenant, entity, id, patch) {
  const current = await getRecord(tenant, entity, id);
  if (!current) return null;
  const next = { ...current, ...patch, updated_date: new Date().toISOString() };
  await putLocal(tenant, entity, next);
  return next;
}

export async function removeLocal(tenant, entity, id) {
  await tx("records", "readwrite", (s) => done(s.delete(keyOf(tenant, entity, id))));
}

export async function kvGet(key) {
  const row = await get("kv", key);
  return row ? row.v : undefined;
}

export async function kvSet(key, value) {
  await put("kv", { k: key, v: value, at: Date.now() });
}
