// Security regression suite: account takeover, privilege escalation and cross-shop access.
// Run: npm run test:security   (starts the server in-process on an in-memory database)
import jwt from 'jsonwebtoken';

process.env.PORT = process.env.PORT || '3091';
process.env.TEST_MEMORY_DB = process.env.TEST_MEMORY_DB || 'true';
const BASE_URL = `http://127.0.0.1:${process.env.PORT}`;

let failures = 0;
const check = (name, condition, detail = '') => {
  if (condition) console.log(`✓ PASS: ${name}`);
  else { failures++; console.log(`✗ FAIL: ${name}${detail ? ` — ${detail}` : ''}`); }
};

async function startServer() {
  await import('./server.js');
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${BASE_URL}/api/health`)).ok) return; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('server did not start');
}

// Sensitive actions need the acting user's master password: every test user gets one, and every request carries it.
const MASTER = 'Master#Test2026';
const setMaster = (token, password = 'Password123!') => api('/api/auth/security/master', { method: 'POST', token, body: { password, new_master: MASTER } });

async function api(path, { method = 'GET', body, token, tenantId, headers = {} } = {}) {
  const h = { 'Content-Type': 'application/json', ...(token ? { 'x-master-password': encodeURIComponent(MASTER) } : {}), ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (tenantId) { h['x-tenant-id'] = tenantId; h['x-shop-id'] = tenantId; }
  const res = await fetch(`${BASE_URL}${path}`, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  let data = {};
  try { data = await res.json(); } catch { data = {}; }
  return { status: res.status, data };
}

const register = async (email, extra = {}) => {
  const r = await api('/api/auth/register', { method: 'POST', body: { phone: '9876543210', email, password: 'Password123!', full_name: email, ...extra } });
  if (r.data?.token) await setMaster(r.data.token);
  return r;
};
const login = (email, password) => api('/api/auth/login', { method: 'POST', body: { email, password } });

async function run() {
  await startServer();
  const t = Date.now();

  // The first account on a fresh database is the platform owner.
  await register(`platform_${t}@test.com`);

  const ownerA = await register(`owner_a_${t}@test.com`);
  const tokenA = ownerA.data.token;
  const shopA = (await api('/api/functions/onboardShop', { method: 'POST', token: tokenA, body: { shop_name: 'Shop A' } })).data.shop_id;
  const custA = await api('/api/entities/Customer', { method: 'POST', token: tokenA, tenantId: shopA, body: { full_name: 'SECRET CUSTOMER A', mobile: '9000000001' } });
  if (!shopA || custA.status !== 200) throw new Error(`setup failed: ${JSON.stringify(custA.data)}`);

  // 1. Self-promotion to platform admin at sign-up
  const attacker = await register(`attacker_${t}@test.com`, { role: 'admin', active_shop_role: 'admin' });
  const tokenX = attacker.data.token;
  check('Sign-up ignores a requested admin role', attacker.data.user?.role !== 'admin', `role=${attacker.data.user?.role}`);
  const peek = await api('/api/entities/Customer', { token: tokenX, tenantId: shopA });
  check('Self-registered user cannot read another shop', !JSON.stringify(peek.data).includes('SECRET CUSTOMER A'));
  const shopX = (await api('/api/functions/onboardShop', { method: 'POST', token: tokenX, body: { shop_name: 'Shop X' } })).data.shop_id;

  // 2. Password reset token leak
  const reset = await api('/api/auth/reset-password-request', { method: 'POST', body: { email: `owner_a_${t}@test.com` } });
  check('Password reset request does not return a reset token', !reset.data.token && !reset.data.resetToken, JSON.stringify(reset.data));

  // 3. Invited user without password
  const staffEmail = `staff_a_${t}@test.com`;
  const invite = await api('/api/functions/manageMembers', { method: 'POST', token: tokenA, tenantId: shopA, body: { action: 'invite', email: staffEmail, name: 'Staff A', role: 'staff', password: 'TempPass123!' } });
  check('Admin can invite staff with a starting password', invite.status === 200, JSON.stringify(invite.data));
  const wrongPw = await login(staffEmail, 'not-the-password');
  check('Invited user cannot log in with a wrong password', wrongPw.status === 401, `status=${wrongPw.status}`);
  const rightPw = await login(staffEmail, 'TempPass123!');
  check('Invited user can log in with the starting password', rightPw.status === 200, `status=${rightPw.status}`);
  const tokenStaff = rightPw.data.token;

  // 4. Forged token (wrong signature) on business functions
  const forged = jwt.sign({ id: ownerA.data.user.id, email: ownerA.data.user.email, role: 'admin', active_shop_role: 'admin' }, 'not-the-server-secret');
  const forgedCall = await api('/api/functions/getDashboardStats', { method: 'POST', token: forged, tenantId: shopA, body: {} });
  check('Forged token is rejected by business functions', forgedCall.status === 401, `status=${forgedCall.status}`);

  // 5. SQL injection through filter keys and sort
  const inj = await api('/api/entities/Customer/filter', { method: 'POST', token: tokenX, tenantId: shopX, body: { query: { "x') IS NULL OR 1=1 OR ('": 'a' } } });
  check('Filter field-name injection is refused', inj.status === 400 && !JSON.stringify(inj.data).includes('SECRET CUSTOMER A'), `status=${inj.status}`);
  const injSort = await api('/api/entities/Customer/filter', { method: 'POST', token: tokenX, tenantId: shopX, body: { query: {}, sort: "-x') DESC, (SELECT 1)--" } });
  check('Sort-field injection is refused', injSort.status === 400, `status=${injSort.status}`);

  // 6. Unknown / internal tables through the generic entity API
  const authTable = await api('/api/entities/_auth_users', { token: tokenX, tenantId: shopX });
  check('Internal auth table is not reachable', authTable.status === 404, `status=${authTable.status}`);
  const unknown = await api('/api/entities/NoSuchThing', { token: tokenX, tenantId: shopX });
  check('Unknown entity returns 404', unknown.status === 404, `status=${unknown.status}`);

  // 7. Editing someone else's user record
  const editOther = await api(`/api/entities/User/${ownerA.data.user.id}`, { method: 'PUT', token: tokenX, tenantId: shopX, body: { full_name: 'hacked' } });
  check("Cannot edit another user's record", editOther.status === 403, `status=${editOther.status}`);
  const selfPromote = await api(`/api/entities/User/${attacker.data.user.id}`, { method: 'PUT', token: tokenX, tenantId: shopX, body: { role: 'admin' } });
  const meAfter = await api('/api/auth/me', { token: tokenX });
  check('Cannot raise own platform role through the User record', selfPromote.status === 403 || meAfter.data.role !== 'admin', `status=${selfPromote.status}`);

  // 8. Staff escalating to admin through bulk-create
  const escalate = await api('/api/entities/ShopMembership/bulk-create', { method: 'POST', token: tokenStaff, tenantId: shopA, body: [{ user_id: rightPw.data.user.id, user_email: staffEmail, role: 'admin', is_active: true }] });
  check('Staff cannot create memberships through bulk-create', escalate.status === 403, `status=${escalate.status}`);

  // 9. Anonymous upload
  const form = new FormData();
  form.append('file', new Blob(['<svg onload="alert(1)"></svg>'], { type: 'image/svg+xml' }), 'x.svg');
  const anonUpload = await fetch(`${BASE_URL}/api/upload`, { method: 'POST', body: form });
  check('Anonymous upload is refused', anonUpload.status === 401, `status=${anonUpload.status}`);

  // 10. Password change and admin reset
  const change = await api('/api/auth/change-password', { method: 'POST', token: tokenStaff, body: { current_password: 'TempPass123!', new_password: 'NewPass456!' } });
  check('User can change own password', change.status === 200 && (await login(staffEmail, 'NewPass456!')).status === 200, JSON.stringify(change.data));
  const members = await api('/api/functions/manageMembers', { method: 'POST', token: tokenA, tenantId: shopA, body: { action: 'list' } });
  const staffMembership = (members.data.members || []).find((m) => m.user_email === staffEmail);
  const adminReset = await api('/api/functions/manageMembers', { method: 'POST', token: tokenA, tenantId: shopA, body: { action: 'reset_password', membership_id: staffMembership?.id, password: 'Reset789!' } });
  check('Shop admin can reset a staff password', adminReset.status === 200 && (await login(staffEmail, 'Reset789!')).status === 200, JSON.stringify(adminReset.data));
  const foreignReset = await api('/api/functions/manageMembers', { method: 'POST', token: tokenX, tenantId: shopX, body: { action: 'reset_password', membership_id: staffMembership?.id, password: 'Owned000!' } });
  check("Another shop's admin cannot reset that password", foreignReset.status !== 200 && (await login(staffEmail, 'Owned000!')).status === 401, `status=${foreignReset.status}`);

  console.log(failures === 0 ? '\nALL SECURITY CHECKS PASSED' : `\n${failures} SECURITY CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

run().catch((err) => { console.error(err); process.exit(1); });
