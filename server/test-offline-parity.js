// Offline query parity: src/offline/localQuery.js must return exactly what the server's SQL returns
// for the same filter/sort/limit, so screens show the same rows offline as online.
// Run: npm run test:parity
import { runQuery } from '../src/offline/localQuery.js';

process.env.PORT = process.env.PORT || '3094';
const BASE_URL = `http://127.0.0.1:${process.env.PORT}`;

async function startServer() {
  await import('./server.js');
  for (let i = 0; i < 300; i++) {
    try { if ((await fetch(`${BASE_URL}/api/health`)).ok) return; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('server did not start');
}

async function api(path, { method = 'GET', body, token, tenantId } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (tenantId) headers['x-tenant-id'] = tenantId;
  const res = await fetch(`${BASE_URL}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json() };
}

const ROWS = [
  { name: 'Asha', mobile: '9000000001', outstanding: 0, is_deleted: false, city: 'Pune', credit_limit: 5000 },
  { name: 'Bala', mobile: '9000000002', outstanding: 1500.5, city: 'Mumbai' },
  { name: 'Chitra', mobile: '9000000003', outstanding: 20, is_deleted: true, city: 'Pune', credit_limit: 100 },
  { name: 'Deepak', mobile: '9000000004', outstanding: 300, is_deleted: false, city: null },
  { name: 'Esha', mobile: '9000000005', outstanding: '75', is_deleted: 'false', city: 'Nashik', credit_limit: 0 },
  { name: 'farah', mobile: '9000000006', outstanding: 9, city: 'pune' },
];

const CASES = [
  [{}, '-created_date', 100],
  [{ is_deleted: false }, 'name', 100],
  [{ is_deleted: true }, 'name', 100],
  [{ city: 'Pune' }, 'name', 100],
  [{ city: null }, 'name', 100],
  [{ city: { $ne: 'Pune' } }, 'name', 100],
  [{ city: { $in: ['Pune', 'Nashik'] } }, '-name', 100],
  [{ outstanding: { $gte: 20 } }, '-outstanding', 100],
  [{ outstanding: { $lt: 100 } }, 'outstanding', 100],
  [{ credit_limit: { $gt: 0 } }, 'credit_limit', 100],
  [{ name: { $gte: 'C' } }, 'name', 100],
  [{}, 'credit_limit', 100],
  [{}, '-credit_limit', 100],
  [{}, 'name', 2],
  [{ is_deleted: false, outstanding: { $gt: 0 } }, '-outstanding', 3],
];

async function run() {
  await startServer();
  await api('/api/auth/register', { method: 'POST', body: { phone: '9876543210', email: `p_${Date.now()}@t.com`, password: 'Password123!' } });
  const reg = await api('/api/auth/register', { method: 'POST', body: { phone: '9876543210', email: `o_${Date.now()}@t.com`, password: 'Password123!' } });
  const token = reg.data.token;
  const shop = (await api('/api/functions/onboardShop', { method: 'POST', token, body: { shop_name: 'Parity' } })).data.shop_id;
  for (const row of ROWS) {
    await api('/api/entities/Customer', { method: 'POST', token, tenantId: shop, body: row });
    await new Promise((r) => setTimeout(r, 5)); // distinct created_date order
  }
  const all = (await api('/api/entities/Customer/filter', { method: 'POST', token, tenantId: shop, body: { query: {}, limit: 1000 } })).data;

  let failures = 0;
  for (const [query, sort, limit] of CASES) {
    const server = (await api('/api/entities/Customer/filter', { method: 'POST', token, tenantId: shop, body: { query, sort, limit } })).data.map((r) => r.name);
    const local = runQuery(all, query, sort, limit).map((r) => r.name);
    const same = JSON.stringify(server) === JSON.stringify(local);
    if (!same) failures++;
    console.log(`${same ? '✓ PASS' : '✗ FAIL'}: ${JSON.stringify(query)} sort=${sort} limit=${limit}${same ? '' : `\n    server=${JSON.stringify(server)}\n    local =${JSON.stringify(local)}`}`);
  }
  console.log(failures === 0 ? '\nOFFLINE QUERY PARITY: ALL CASES MATCH' : `\n${failures} PARITY CASE(S) DIFFER`);
  process.exit(failures === 0 ? 0 : 1);
}

run().catch((err) => { console.error(err); process.exit(1); });
