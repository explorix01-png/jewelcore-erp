// One email = one shop. The shop is decided by the signed-in account only; any other shop id is refused,
// for every role (including the platform owner, the first account on the database).
import { spawn } from 'node:child_process';

process.env.PORT = process.env.PORT || '3094';
const BASE_URL = `http://127.0.0.1:${process.env.PORT}`;
let server;
let failures = 0;

function check(name, ok, detail = '') {
  if (ok) console.log(`✓ PASS: ${name}`);
  else { failures++; console.log(`✗ FAIL: ${name}${detail ? ` — ${detail}` : ''}`); }
}

async function startServer() {
  server = spawn(process.execPath, ['server/server.js'], { env: { ...process.env, NODE_ENV: 'test' }, stdio: ['ignore', 'ignore', 'inherit'] });
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(`${BASE_URL}/api/health`)).ok) return; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('server did not start');
}

async function api(path, { method = 'GET', body, token, shop, headers = {} } = {}) {
  const h = { 'Content-Type': 'application/json', ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (shop) { h['x-tenant-id'] = shop; h['x-shop-id'] = shop; }
  const res = await fetch(`${BASE_URL}${path}`, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  let data = {};
  try { data = await res.json(); } catch { data = {}; }
  return { status: res.status, data };
}
const PWD = 'Password123!';
const register = async (email) => (await api('/api/auth/register', { method: 'POST', body: { email, phone: '9876543210', password: PWD, full_name: email } })).data.token;
const login = async (email, device) => (await api('/api/auth/login', { method: 'POST', body: { email, password: PWD, device_id: device } })).data.token;
const fn = (name, token, body = {}, shop) => api(`/api/functions/${name}`, { method: 'POST', token, shop, body });
const forbidden = (r) => r.status === 403 && r.data.code === 'SHOP_FORBIDDEN';

async function run() {
  await startServer();
  const t = Date.now();

  // The platform owner (first account) has no shop of its own.
  const owner = await register(`platform_${t}@t.com`);

  const tokenA = await register(`shop_a_${t}@t.com`);
  const shopA = (await fn('onboardShop', tokenA, { shop_name: 'Shop A Secret' })).data.shop_id;
  const tokenB = await register(`shop_b_${t}@t.com`);
  const shopB = (await fn('onboardShop', tokenB, { shop_name: 'Shop B Secret' })).data.shop_id;
  check('Two shops created with two emails', Boolean(shopA && shopB && shopA !== shopB));
  await api('/api/entities/Customer', { method: 'POST', token: tokenA, shop: shopA, body: { name: 'CUSTOMER OF A', mobile: '9000000001' } });
  await api('/api/entities/Customer', { method: 'POST', token: tokenB, shop: shopB, body: { name: 'CUSTOMER OF B', mobile: '9000000002' } });

  // --- Each account sees only its own shop
  const sessA = (await fn('resolveSession', tokenA)).data;
  check('Session of A: only shop A, no list of other shops', sessA.shop?.id === shopA && (sessA.shops || []).every((s) => s.id === shopA), JSON.stringify(sessA.shops));
  const custA = (await api('/api/entities/Customer', { token: tokenA })).data;
  check('A sees only its own customers (no shop id sent)', JSON.stringify(custA).includes('CUSTOMER OF A') && !JSON.stringify(custA).includes('CUSTOMER OF B'));
  const custB = (await api('/api/entities/Customer', { token: tokenB, shop: shopB })).data;
  check('B sees only its own customers', JSON.stringify(custB).includes('CUSTOMER OF B') && !JSON.stringify(custB).includes('CUSTOMER OF A'));

  // --- Changing the shop id in a request is refused
  check("A asking for B's customers is refused", forbidden(await api('/api/entities/Customer', { token: tokenA, shop: shopB })));
  check("A asking for B's shop settings is refused", forbidden(await api(`/api/entities/ShopSettings/${shopB}`, { token: tokenA, shop: shopB })));
  check("A writing into B's shop is refused", forbidden(await api('/api/entities/Customer', { method: 'POST', token: tokenA, shop: shopB, body: { name: 'INJECTED', mobile: '9000000009' } })));
  check("A calling a business action on B's shop is refused", forbidden(await fn('manageCustomer', tokenA, { action: 'create', data: { name: 'INJECTED2', mobile: '9000000008' } }, shopB)));
  check("A reading B's dashboard is refused", forbidden(await fn('getDashboardStats', tokenA, {}, shopB)));
  check("A downloading B's sync changes is refused", forbidden(await api('/api/sync/changes?since=2000-01-01T00:00:00Z', { token: tokenA, shop: shopB })));
  check("A switching to B's shop is refused", (await api('/api/auth/switch-shop', { method: 'POST', token: tokenA, body: { shop_id: shopB } })).status === 403);
  const myShops = (await api('/api/auth/my-shops', { token: tokenA })).data;
  check('my-shops returns only the own shop', (myShops.shops || []).length === 1 && myShops.shops[0].id === shopA, JSON.stringify(myShops));
  const bAfter = JSON.stringify((await api('/api/entities/Customer', { token: tokenB })).data);
  check("Nothing was written into B's shop", !bAfter.includes('INJECTED'));

  // --- Platform owner: no access to any shop
  const ownSess = (await fn('resolveSession', owner)).data;
  check('Platform owner gets no list of shops', (ownSess.shops || []).length === 0 && !ownSess.shop, JSON.stringify(ownSess).slice(0, 200));
  check("Platform owner cannot open shop A by id", forbidden(await api('/api/entities/Customer', { token: owner, shop: shopA })));
  const noShop = await api('/api/entities/Customer', { token: owner });
  check('Platform owner without a shop reads no shop data', noShop.status === 403 && !JSON.stringify(noShop.data).includes('CUSTOMER OF'), `status=${noShop.status}`);
  const rates = await fn('getEffectiveRates', owner, {});
  check('An account without a shop gets no rates of other shops', rates.status >= 400 || !(rates.data?.rates || []).length, `status=${rates.status}`);
  const users = (await api('/api/entities/User', { token: owner })).data;
  check('Platform owner sees only its own user record', Array.isArray(users) && users.length === 1, `count=${users.length}`);
  const usersA = (await api('/api/entities/User', { token: tokenA })).data;
  check('A sees only its own user record', Array.isArray(usersA) && usersA.length === 1);
  check("Platform owner's shop list is empty", ((await api('/api/auth/my-shops', { token: owner })).data.shops || []).length === 0);

  // --- One email = one shop
  const second = await fn('onboardShop', tokenA, { shop_name: 'Second shop of A' });
  check('An account that has a shop cannot create another', second.status === 409, JSON.stringify(second.data));
  const invite = await fn('manageMembers', tokenA, { action: 'invite', email: `shop_b_${t}@t.com`, role: 'staff', password: 'Starting#2026' }, shopA);
  check("A cannot add B's owner email to shop A", invite.status === 409, JSON.stringify(invite.data));
  const sessB = (await fn('resolveSession', tokenB)).data;
  check('B still belongs only to shop B', sessB.shop?.id === shopB);

  // --- Same account on another device: same shop and data
  const tokenA2 = await login(`shop_a_${t}@t.com`, 'second-device-01');
  const sessA2 = (await fn('resolveSession', tokenA2)).data;
  check('Same email on a second device opens the same shop', sessA2.shop?.id === shopA);
  check('…and the same data', JSON.stringify((await api('/api/entities/Customer', { token: tokenA2 })).data).includes('CUSTOMER OF A'));

  // --- Staff belongs to exactly the shop that added them
  const staffEmail = `staff_${t}@t.com`;
  const inv = await fn('manageMembers', tokenA, { action: 'invite', email: staffEmail, role: 'staff', password: 'Starting#2026' }, shopA);
  check('Owner A adds a staff member', inv.status === 200, JSON.stringify(inv.data));
  const staffTok = (await api('/api/auth/login', { method: 'POST', body: { email: staffEmail, password: 'Starting#2026' } })).data.token;
  const staffSess = (await fn('resolveSession', staffTok)).data;
  check('Staff sees shop A', staffSess.shop?.id === shopA);
  check('Staff cannot open shop B', forbidden(await api('/api/entities/Customer', { token: staffTok, shop: shopB })));
  const inv2 = await fn('manageMembers', tokenB, { action: 'invite', email: staffEmail, role: 'staff', password: 'Starting#2026' }, shopB);
  check("Shop B cannot add shop A's staff email", inv2.status === 409, JSON.stringify(inv2.data));

  // Public bill links keep working without a shop context.
  const pub = await api('/api/functions/getPublicBill', { method: 'POST', body: { token: 'does-not-exist' } });
  check('Public bill link lookup still answers (404 for an unknown link)', pub.status === 404 || pub.status === 400, `status=${pub.status}`);
}

run()
  .then(() => {
    console.log(failures ? `\n${failures} SHOP-ISOLATION CHECK(S) FAILED` : '\nALL SHOP-ISOLATION CHECKS PASSED');
    server?.kill();
    process.exit(failures ? 1 : 0);
  })
  .catch((e) => { console.error('TEST ERROR:', e); server?.kill(); process.exit(1); });
