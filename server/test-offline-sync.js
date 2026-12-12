// Offline-sync guarantees: queued writes replayed after a dropped connection must not save twice,
// offline-created records keep their client id, and a provisional bill re-sent on sync yields one bill.
// Run: npm run test:offline   (starts the server in-process on a throwaway embedded database)
import crypto from 'node:crypto';

process.env.PORT = process.env.PORT || '3093';
const BASE_URL = `http://127.0.0.1:${process.env.PORT}`;

let failures = 0;
const check = (name, condition, detail = '') => {
  if (condition) console.log(`✓ PASS: ${name}`);
  else { failures++; console.log(`✗ FAIL: ${name}${detail ? ` — ${detail}` : ''}`); }
};

async function startServer() {
  await import('./server.js');
  for (let i = 0; i < 300; i++) {
    try { if ((await fetch(`${BASE_URL}/api/health`)).ok) return; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('server did not start');
}

async function api(path, { method = 'GET', body, token, tenantId, key } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (tenantId) headers['x-tenant-id'] = tenantId;
  if (key) headers['x-idempotency-key'] = key;
  const res = await fetch(`${BASE_URL}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data = {};
  try { data = await res.json(); } catch { data = {}; }
  return { status: res.status, data, replay: res.headers.get('x-idempotent-replay') === 'true' };
}

async function shopOwner(label) {
  const reg = await api('/api/auth/register', { method: 'POST', body: { phone: '9876543210', email: `${label}_${Date.now()}@test.com`, password: 'Password123!' } });
  const token = reg.data.token;
  const shop = (await api('/api/functions/onboardShop', { method: 'POST', token, body: { shop_name: `Shop ${label}`, state: 'Maharashtra' } })).data.shop_id;
  return { token, shop };
}

async function run() {
  await startServer();
  await shopOwner('platform'); // first account = platform owner
  const a = await shopOwner('a');
  const fn = (name, body, key) => api(`/api/functions/${name}`, { method: 'POST', token: a.token, tenantId: a.shop, body, key });

  // 1. Replayed function write runs once
  const key1 = crypto.randomUUID();
  const first = await fn('manageCustomer', { action: 'create', data: { name: 'Offline Customer', mobile: '9811111111' } }, key1);
  const again = await fn('manageCustomer', { action: 'create', data: { name: 'Offline Customer', mobile: '9811111111' } }, key1);
  check('Replayed queued write returns the first result', again.replay && again.data.id === first.data.id, JSON.stringify(again.data));
  const named = await api('/api/entities/Customer/filter', { method: 'POST', token: a.token, tenantId: a.shop, body: { query: { mobile: '9811111111' } } });
  check('Replayed queued write saved only once', named.data.length === 1, `count=${named.data.length}`);

  // 2. Offline-created customer keeps the id made on the device
  const clientId = crypto.randomUUID();
  const created = await fn('manageCustomer', { action: 'create', data: { id: clientId, name: 'Device Id Customer' } }, crypto.randomUUID());
  check('Offline-created customer keeps its device id', created.data.id === clientId, JSON.stringify(created.data));

  // 3. The same key from another user is not replayed to them
  const b = await shopOwner('b');
  const foreign = await api('/api/functions/manageCustomer', { method: 'POST', token: b.token, tenantId: b.shop, body: { action: 'create', data: { name: 'B Customer' } }, key: key1 });
  check("Another user's key never replays someone else's result", !foreign.replay && foreign.data.id !== first.data.id);

  // 4. Provisional bill re-sent on sync (same operation_id) gives one bill
  await fn('changeRate', { gold_24k_rate: 7200, silver_rate: 85 });
  const operationId = `op-offline-${Date.now()}`;
  const bill = {
    customer_id: clientId, bill_source: 'manual', operation_id: operationId, gst_enabled: false,
    items: [{ item_name: 'Ring', quantity: 1, gross_weight: 5, net_weight: 4.8, metal_type: 'gold', purity_display: '22K', rate_per_gram: 6600, making_charge: 500, making_charge_type: 'fixed' }],
    bill_discount: 0, paid_amount: 1000, payment_mode: 'cash',
  };
  const b1 = await fn('finalizeBill', bill, crypto.randomUUID());
  const b2 = await fn('finalizeBill', bill, crypto.randomUUID());
  check('Provisional bill synced twice creates one invoice', b1.data.success && b2.data.bill_id === b1.data.bill_id, `${JSON.stringify(b1.data)} / ${JSON.stringify(b2.data)}`);

  // 5. Replayed entity delete is harmless
  const tmp = await api('/api/entities/Karagir', { method: 'POST', token: a.token, tenantId: a.shop, body: { id: crypto.randomUUID(), name: 'Temp' }, key: crypto.randomUUID() });
  const delKey = crypto.randomUUID();
  const d1 = await api(`/api/entities/Karagir/${tmp.data.id}`, { method: 'DELETE', token: a.token, tenantId: a.shop, key: delKey });
  const d2 = await api(`/api/entities/Karagir/${tmp.data.id}`, { method: 'DELETE', token: a.token, tenantId: a.shop, key: delKey });
  check('Replayed delete returns the original success', d1.status === 200 && d2.status === 200 && d2.replay, `${d1.status}/${d2.status}`);

  console.log(failures === 0 ? '\nALL OFFLINE-SYNC CHECKS PASSED' : `\n${failures} OFFLINE-SYNC CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

run().catch((err) => { console.error(err); process.exit(1); });
