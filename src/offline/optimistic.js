// What a queued write does to the device's copy straight away, and the result handed back to the screen,
// so the app behaves offline as it does online. The server recalculates everything when the write syncs.
import { getRecord, queryRecords, putLocal, patchLocal, removeLocal } from "./store.js";
import { calcBill, computeDue, calcFineWeight } from "@/lib/billCalc";

const uuid = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const isUuid = (v) => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

/** Entity create/update/delete. Returns { body, result, records } with the (possibly id-stamped) body. */
export async function applyEntityWrite(tenant, entity, method, id, body = {}) {
  if (method === "POST") {
    const record = { ...body, id: isUuid(body.id) ? body.id : uuid(), created_date: now(), updated_date: now() };
    await putLocal(tenant, entity, record);
    return { body: record, result: record, records: [{ entity, id: record.id }] };
  }
  if (method === "PUT") {
    const next = (await patchLocal(tenant, entity, id, body)) || { ...body, id };
    return { body, result: next, records: [{ entity, id }] };
  }
  await removeLocal(tenant, entity, id);
  return { body, result: { success: true, id }, records: [] };
}

async function customerWrite(tenant, payload) {
  const action = payload.action;
  const data = payload.data || {};
  if (action === "create") {
    const id = isUuid(data.id) ? data.id : uuid();
    const customer = {
      ...data, id, customer_code: data.customer_code || `CUST-${Date.now().toString().slice(-6)}`,
      outstanding: 0, is_deleted: false, created_date: now(), updated_date: now(),
    };
    await putLocal(tenant, "Customer", customer);
    return { payload: { ...payload, data: { ...data, id } }, result: { success: true, id, customer }, records: [{ entity: "Customer", id }], creates: [id] };
  }
  if (action === "update" && payload.id) await patchLocal(tenant, "Customer", payload.id, data);
  if (action === "delete" && payload.id) await patchLocal(tenant, "Customer", payload.id, { is_deleted: true });
  return { payload, result: { success: true }, records: payload.id ? [{ entity: "Customer", id: payload.id }] : [] };
}

/** Offline bill: saved as PROVISIONAL with the same maths the billing screen shows; the real number comes on sync. */
async function provisionalBill(tenant, payload) {
  const billId = uuid();
  const customer = (await getRecord(tenant, "Customer", payload.customer_id)) || {};
  const [gstConfig] = await queryRecords(tenant, "GSTConfig", { is_active: true }, "-created_date", 1);
  const calc = calcBill(payload.items || [], Number(payload.bill_discount) || 0, gstConfig || null, {
    gst_enabled: payload.gst_enabled !== false, gst_mode: payload.gst_mode, other_charges: Number(payload.other_charges) || 0, round_total: true,
  });
  const paid = Number(payload.paid_amount) || 0;
  const provisionalNumber = `PROVISIONAL-${billId.slice(0, 6).toUpperCase()}`;
  const bill = {
    id: billId, bill_number: provisionalNumber, status: "provisional", provisional: true,
    operation_id: payload.operation_id, customer_id: payload.customer_id, customer_name: customer.name || "",
    customer_mobile: customer.mobile || "", customer_gst_number: customer.gst_number || "", customer_state: customer.state || "",
    bill_date: payload.bill_date ? new Date(payload.bill_date).toISOString() : now(), bill_source: payload.bill_source,
    subtotal: calc.subtotal, discount: calc.discount, other_charges: calc.otherCharges, hallmarking_charge: calc.hallmarkingTotal,
    gst_enabled: payload.gst_enabled !== false, gst_mode: calc.gstMode, cgst: calc.cgst, sgst: calc.sgst, igst: calc.igst,
    total_amount: calc.totalAmount, paid_amount: paid, due_amount: computeDue(calc.totalAmount, paid),
    payment_mode: payload.payment_mode, payment_reference: payload.payment_reference || "", notes: payload.notes || "",
    aadhaar_number: payload.aadhaar_number || "", pan_number: payload.pan_number || "",
    created_date: now(), updated_date: now(),
  };
  await putLocal(tenant, "Bill", bill);
  const records = [{ entity: "Bill", id: billId }];
  for (const c of calc.items) {
    const itemId = uuid();
    await putLocal(tenant, "BillItem", {
      ...c, id: itemId, bill_id: billId, fine_weight: calcFineWeight(Number(c.net_weight) || 0, Number(c.purity_value) || 0),
      created_date: now(), updated_date: now(),
    });
    records.push({ entity: "BillItem", id: itemId });
    // Sold stock leaves the shelf on this device too (the server repeats this authoritatively on sync).
    const invId = c.inventory_id || c.item_id;
    if (payload.bill_source === "inventory" && invId) {
      const inv = await getRecord(tenant, "InventoryItem", invId);
      if (inv) {
        const qty = (Number(inv.quantity) || 0) - (Number(c.quantity) || 0);
        await patchLocal(tenant, "InventoryItem", invId, { quantity: qty, status: qty <= 0 ? "out_of_stock" : qty <= 2 ? "low_stock" : "in_stock" });
        records.push({ entity: "InventoryItem", id: invId });
      }
    }
  }
  return {
    payload,
    result: { success: true, provisional: true, bill_id: billId, bill_number: provisionalNumber, total_amount: bill.total_amount, paid_amount: paid, due_amount: bill.due_amount },
    records, provisional: { billId },
  };
}

async function collectDue(tenant, payload) {
  const bill = payload.bill_id && (await getRecord(tenant, "Bill", payload.bill_id));
  const amount = Number(payload.amount) || 0;
  if (bill && amount > 0) {
    const paid = (Number(bill.paid_amount) || 0) + amount;
    await patchLocal(tenant, "Bill", bill.id, { paid_amount: paid, due_amount: computeDue(Number(bill.total_amount) || 0, paid) });
  }
  return { payload, result: { success: true }, records: bill ? [{ entity: "Bill", id: bill.id }] : [] };
}

/** Function write. Returns { payload, result, records, creates?, provisional? }. */
export async function applyFunctionWrite(tenant, name, payload = {}) {
  if (name === "finalizeBill") return provisionalBill(tenant, payload);
  if (name === "manageCustomer") return customerWrite(tenant, payload);
  if (name === "collectDue") return collectDue(tenant, payload);
  return { payload, result: { success: true, queued: true }, records: [] };
}
