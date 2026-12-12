// Which server calls may be answered from the device, which may wait in the queue, and which need internet.

// Read-only functions: cached per shop and payload, answered from the cache when offline.
const READ_FUNCTIONS = new Set([
  "getDashboardStats", "getDashboardRangeStats", "getDashboardDrillDown", "getTopCustomers",
  "getEffectiveRates", "getNextBillNumber", "resolveSession",
]);

// Read-only actions of otherwise-writing functions.
const READ_ACTIONS = {
  manageMembers: ["list"],
  manageData: ["getCounts", "getRecords"],
  collectDue: ["get_reminders"],
  manageWhatsApp: ["getStatus"],
};

// Writes that may be saved offline and sent later (the server re-checks everything on sync).
const QUEUEABLE_FUNCTIONS = new Set([
  "finalizeBill", "collectDue", "changeRate",
  "manageCustomer", "manageSupplier", "manageOrder", "manageKaragir", "manageKaragirOrder",
  "manageItem", "manageInventory", "adjustStock", "manageMaster", "manageSettings",
]);

// Friendly names for the Sync screen.
const LABELS = {
  finalizeBill: "New bill", collectDue: "Payment / due collection", changeRate: "Rate change",
  manageCustomer: "Customer", manageSupplier: "Supplier", manageOrder: "Customer order",
  manageKaragir: "Karagir", manageKaragirOrder: "Karagir order", manageItem: "Stock item",
  manageInventory: "Inventory", adjustStock: "Stock adjustment", manageMaster: "Master data",
  manageSettings: "Shop settings",
};

/** 'read' | 'queue' | 'online' */
export function classifyFunction(name, payload = {}) {
  if (READ_FUNCTIONS.has(name)) return "read";
  const action = payload && payload.action;
  if (READ_ACTIONS[name] && READ_ACTIONS[name].includes(action)) return "read";
  if (QUEUEABLE_FUNCTIONS.has(name)) return "queue";
  return "online";
}

export function functionLabel(name, payload = {}) {
  const base = LABELS[name] || name;
  const action = payload && payload.action;
  if (name === "finalizeBill") return base;
  return action ? `${base} (${String(action).replace(/_/g, " ")})` : base;
}

export function entityLabel(entity, method) {
  const verb = method === "POST" ? "New" : method === "DELETE" ? "Delete" : "Update";
  return `${verb} ${entity.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()}`;
}

// Queued updates to these records carry the version they were made from, so a change made meanwhile on another
// device is detected on sync (conflict) instead of being overwritten.
const UPDATE_TARGET = {
  manageCustomer: { entity: "Customer", actions: ["update"] },
  manageSupplier: { entity: "Supplier", actions: ["update"] },
  manageKaragir: { entity: "Karagir", actions: ["update"] },
  manageOrder: { entity: "CustomerOrder", actions: ["update", "status_change"] },
  manageKaragirOrder: { entity: "KaragirOrder", actions: ["update", "status_change"] },
  manageInventory: { entity: "InventoryItem", actions: ["edit_metadata"] },
};

/** {entity, id} of the record a queued function call updates, or null. */
export function updateTarget(name, payload = {}) {
  const t = UPDATE_TARGET[name];
  if (!t || !payload || !payload.id || !t.actions.includes(payload.action)) return null;
  return { entity: t.entity, id: String(payload.id) };
}
