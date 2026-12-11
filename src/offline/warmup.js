// After sign-in (and every 10 minutes while online), copies the shop's working data to the device,
// so billing, stock, customers and rates work offline even on screens not opened yet.
import { kvGet, kvSet } from "./store.js";

const EVERY_MS = 10 * 60 * 1000;
const today = () => new Date().toISOString().slice(0, 10);

// [entity, query, sort, limit]: unfiltered lists below their limit also prune records deleted elsewhere.
const DATASETS = [
  ["ShopSettings", {}, "-created_date", 5],
  ["PurityMaster", {}, "-created_date", 500],
  ["CategoryMaster", {}, "-created_date", 1000],
  ["ItemMaster", {}, "-created_date", 3000],
  ["GSTConfig", {}, "-created_date", 50],
  ["RateHistory", {}, "-created_date", 1000],
  ["Customer", {}, "-created_date", 10000],
  ["Supplier", {}, "-created_date", 2000],
  ["Karagir", {}, "-created_date", 1000],
  ["InventoryItem", {}, "-updated_date", 10000],
  ["Bill", {}, "-created_date", 1000],
  ["BillItem", {}, "-created_date", 4000],
  ["Payment", {}, "-created_date", 2000],
  ["CustomerOrder", {}, "-created_date", 1000],
  ["KaragirOrder", {}, "-created_date", 1000],
];

let running = false;

export async function warmUp(api, { force = false } = {}) {
  if (running || (typeof navigator !== "undefined" && navigator.onLine === false)) return;
  const shop = api.shops.getActiveShopId();
  if (!shop) return;
  const stampKey = `warmup|${shop}`;
  const last = await kvGet(stampKey).catch(() => 0);
  if (!force && last && Date.now() - last < EVERY_MS) return;
  running = true;
  try {
    for (const [entity, query, sort, limit] of DATASETS) {
      try {
        if (Object.keys(query).length) await api.entities[entity].filter(query, sort, limit);
        else await api.entities[entity].list(sort, limit);
      } catch { /* a role may not read every entity: skip it */ }
    }
    for (const [name, payload] of [["getNextBillNumber", {}], ["getEffectiveRates", { date: today() }], ["getDashboardStats", {}]]) {
      try { await api.functions.invoke(name, payload); } catch { /* optional */ }
    }
    await kvSet(stampKey, Date.now());
  } finally {
    running = false;
  }
}
