// Evaluates entity filter/sort/limit on the device exactly like server/db/entityService.js does in SQL,
// so screens show the same rows offline as online.

// Mirrors NUMERIC_FIELDS in server/db/entityService.js.
const NUMERIC_FIELDS = new Set([
  "subtotal", "discount", "other_charges", "hallmarking_charge", "cgst", "sgst", "igst",
  "total_amount", "paid_amount", "due_amount", "gst_rate_snapshot", "purity_value",
  "gross_weight", "net_weight", "wastage_weight", "wastage_percent", "fine_weight",
  "making_charges_per_gram", "making_charges_percent", "making_charges_fixed", "making_charge",
  "making_amount", "metal_value", "taxable_amount", "gst_amount", "total", "stone_weight",
  "wastage", "chargeable_weight", "gst_rate", "outstanding", "credit_limit", "debit_amount",
  "credit_amount", "rate_per_gram", "gold_24k_rate", "silver_rate", "quantity", "stock_quantity",
  "opening_stock", "current_stock", "amount", "balance", "balance_amount", "invoice_sequence",
  "purity", "stone_amount", "total_weight", "item_price",
]);

const isNil = (v) => v === null || v === undefined;
// PostgreSQL data->>'key' renders JSON values as text: true → "true", 5 → "5".
const asText = (v) => (isNil(v) ? null : typeof v === "object" ? JSON.stringify(v) : String(v));
const asBool = (v) => v === true || v === "true";

function compare(key, recordValue, op, target) {
  if (isNil(recordValue)) return false; // SQL: comparisons with NULL are never true
  if (NUMERIC_FIELDS.has(key)) {
    const a = Number(recordValue), b = Number(target);
    if (Number.isNaN(a) || Number.isNaN(b)) return false;
    return op === "gte" ? a >= b : op === "lte" ? a <= b : op === "gt" ? a > b : a < b;
  }
  const a = asText(recordValue), b = String(target);
  return op === "gte" ? a >= b : op === "lte" ? a <= b : op === "gt" ? a > b : a < b;
}

function matchesCondition(record, key, cond) {
  const value = key === "id" ? record.id : record[key];
  if (cond && typeof cond === "object" && !Array.isArray(cond)) {
    if (Array.isArray(cond.$in)) return cond.$in.map(String).includes(asText(value));
    if (cond.$gte !== undefined) return compare(key, value, "gte", cond.$gte);
    if (cond.$lte !== undefined) return compare(key, value, "lte", cond.$lte);
    if (cond.$gt !== undefined) return compare(key, value, "gt", cond.$gt);
    if (cond.$lt !== undefined) return compare(key, value, "lt", cond.$lt);
    if (cond.$ne !== undefined) return isNil(value) || asText(value) !== String(cond.$ne);
    return true; // unknown operator: the server ignores it too
  }
  if (key !== "id" && typeof cond === "boolean") return cond ? asBool(value) : !asBool(value);
  if (cond === null) return isNil(value);
  return asText(value) === String(cond);
}

export function matches(record, query = {}) {
  return Object.entries(query || {}).every(([key, cond]) => cond === undefined || matchesCondition(record, key, cond));
}

function parseSort(sort) {
  if (!sort || typeof sort !== "string") return null;
  const desc = sort.startsWith("-");
  return { field: desc || sort.startsWith("+") ? sort.slice(1) : sort, desc };
}

export function sortRows(rows, sort) {
  const s = parseSort(sort);
  if (!s) return rows;
  const numeric = NUMERIC_FIELDS.has(s.field);
  // Same tie-break as the server: newest first.
  const newestFirst = (x, y) => (asText(y.created_date) || "").localeCompare(asText(x.created_date) || "");
  return [...rows].sort((x, y) => {
    const a = x[s.field], b = y[s.field];
    if (isNil(a) && isNil(b)) return newestFirst(x, y);
    if (isNil(a)) return 1; // NULLS LAST in both directions
    if (isNil(b)) return -1;
    let c;
    if (numeric) c = Number(a) - Number(b);
    else { const ta = asText(a), tb = asText(b); c = ta < tb ? -1 : ta > tb ? 1 : 0; }
    if (c === 0) return newestFirst(x, y);
    return s.desc ? -c : c;
  });
}

export function runQuery(records, query, sort, limit) {
  const rows = sortRows(records.filter((r) => matches(r, query)), sort);
  return limit && Number(limit) > 0 ? rows.slice(0, Number(limit)) : rows;
}
