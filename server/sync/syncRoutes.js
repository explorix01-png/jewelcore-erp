// Multi-device sync support.
//
//  GET /api/sync/changes?since=<iso>   records of the active shop changed after `since` (other devices download these)
//  Version check                        a queued change carries the version (updated_date) it was made from:
//                                       x-base-entity, x-base-id, x-base-updated. If the record has changed since
//                                       (another device), the change is refused with 409 CONFLICT, the shop gets a
//                                       notification, and the device asks the owner which version to keep.
//                                       Nothing is overwritten silently.

// The working data every device keeps (same list as the app's warm-up).
export const SYNCED_ENTITIES = [
  'ShopSettings', 'PurityMaster', 'CategoryMaster', 'ItemMaster', 'GSTConfig', 'RateHistory',
  'Customer', 'Supplier', 'Karagir', 'InventoryItem', 'Bill', 'BillItem', 'Payment',
  'CustomerOrder', 'KaragirOrder', 'Notification',
];
const PAGE = 500;

const ENTITY_LABEL = {
  Customer: 'Customer', Supplier: 'Supplier', Karagir: 'Karagir', CustomerOrder: 'Customer order',
  KaragirOrder: 'Karagir order', InventoryItem: 'Stock item', ItemMaster: 'Item', ShopSettings: 'Shop settings',
};

export function readBase(req) {
  const entity = req.headers['x-base-entity'];
  const id = req.headers['x-base-id'];
  const updated = req.headers['x-base-updated'];
  if (!entity || !id || !updated) return null;
  return { entity: String(entity), id: String(id), updated: String(updated) };
}

const sameInstant = (a, b) => {
  if (!a || !b) return false;
  const ta = Date.parse(a), tb = Date.parse(b);
  return Number.isFinite(ta) && Number.isFinite(tb) ? ta === tb : String(a) === String(b);
};

/** Resolves to null when the change may go ahead, or {status, body} for a conflict. */
export async function checkBaseVersion(svc, base, deviceLabel = 'another device') {
  if (!base || !SYNCED_ENTITIES.includes(base.entity)) return null;
  let current;
  try { current = await svc.get(base.entity, base.id); } catch { return null; }
  if (!current) return null; // deleted meanwhile: the normal handler reports it
  if (sameInstant(current.updated_date, base.updated)) return null;
  const what = ENTITY_LABEL[base.entity] || base.entity;
  const name = current.name || current.customer_name || current.item_name || current.order_number || current.id;
  await notify(svc, {
    type: 'sync_conflict',
    title: `Sync conflict: ${what} "${name}"`,
    message: `${what} "${name}" was changed on two devices. The later change from ${deviceLabel} is waiting for a decision on that device (Sync & offline changes). Nothing was overwritten.`,
    reference_type: base.entity,
    reference_id: base.id,
  });
  return {
    status: 409,
    body: {
      code: 'CONFLICT',
      error: `${what} "${name}" was changed on another device after this change was made. Choose which version to keep.`,
      server_record: current,
    },
  };
}

export async function notify(svc, n) {
  try {
    await svc.create('Notification', { ...n, is_read: false, created_date: new Date().toISOString() });
  } catch { /* notifications are best effort */ }
}

export function registerSyncRoutes(app, { db, requireUser }) {
  app.get('/api/sync/changes', requireUser, async (req, res) => {
    try {
      if (!req._tenantId) return res.status(403).json({ error: 'Active shop required' });
      const since = Date.parse(String(req.query.since || ''));
      const sinceIso = Number.isFinite(since) ? new Date(since).toISOString() : new Date(0).toISOString();
      // Server clock: the device stores this as its next `since`, so device clock errors do not matter.
      // A small overlap (2 s) covers writes that committed while this request was reading.
      const serverTime = new Date(Date.now() - 2000).toISOString();
      const changes = {};
      let cursor = null; // when a page is full, continue next time from the earliest "last row" of the full pages
      for (const entity of SYNCED_ENTITIES) {
        const r = await db.query(
          `SELECT data, updated_date FROM "${entity}" WHERE data->>'tenant_id' = $1 AND updated_date > $2 ORDER BY updated_date ASC LIMIT ${PAGE}`,
          [req._tenantId, sinceIso],
        );
        if (r.rows.length) changes[entity] = r.rows.map((x) => x.data);
        if (r.rows.length === PAGE) {
          const last = new Date(r.rows[PAGE - 1].updated_date).getTime() - 1;
          cursor = cursor === null ? last : Math.min(cursor, last);
        }
      }
      const more = cursor !== null;
      return res.json({ server_time: more ? new Date(cursor).toISOString() : serverTime, changes, more });
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
  });
}
