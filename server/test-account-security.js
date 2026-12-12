// Account security and multi-device sync: mobile number at sign-up, registered devices and removal,
// master password for sensitive actions, password recovery (master password / recovery key),
// change download for other devices, and conflict detection (never a silent overwrite).
import { spawn } from 'node:child_process';

process.env.PORT = process.env.PORT || '3093';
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

async function api(path, { method = 'GET', body, token, tenantId, headers = {} } = {}) {
  const h = { 'Content-Type': 'application/json', ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (tenantId) { h['x-tenant-id'] = tenantId; h['x-shop-id'] = tenantId; }
  const res = await fetch(`${BASE_URL}${path}`, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  let data = {};
  try { data = await res.json(); } catch { data = {}; }
  return { status: res.status, data };
}
const master = (m) => ({ 'x-master-password': encodeURIComponent(m) });

async function run() {
  await startServer();
  const t = Date.now();
  const PWD = 'Password123!';
  const MASTER = 'Master#Owner2026';
  await api('/api/auth/register', { method: 'POST', body: { email: `platform_${t}@t.com`, phone: '9876500000', password: PWD } });

  // --- Sign-up needs a mobile number ---
  const noPhone = await api('/api/auth/register', { method: 'POST', body: { email: `nophone_${t}@t.com`, password: PWD } });
  check('Sign-up without a mobile number is refused', noPhone.status === 400, JSON.stringify(noPhone.data));
  const badPhone = await api('/api/auth/register', { method: 'POST', body: { email: `badphone_${t}@t.com`, phone: '12345', password: PWD } });
  check('Sign-up with an invalid mobile number is refused', badPhone.status === 400);

  const email = `owner_${t}@t.com`;
  const reg = await api('/api/auth/register', { method: 'POST', body: { email, phone: '+91 98765 43210'.replace(/\s/g, ''), password: PWD, full_name: 'Owner', device_id: 'laptop-1', device_name: 'Counter laptop' } });
  check('Owner registers with email and mobile number', reg.status === 200 && reg.data.token, JSON.stringify(reg.data));
  const tokenLaptop = reg.data.token;
  const shop = (await api('/api/functions/onboardShop', { method: 'POST', token: tokenLaptop, body: { shop_name: 'Sync Shop' } })).data.shop_id;
  check('Shop created', Boolean(shop));

  // --- Master password ---
  let sec = await api('/api/auth/security', { token: tokenLaptop });
  check('Security overview: mobile saved, master not set yet', sec.data.phone === '+919876543210' && sec.data.has_master === false, JSON.stringify(sec.data));
  check('Security overview lists the registering device', (sec.data.devices || []).some((d) => d.id === 'laptop-1' && d.name === 'Counter laptop'));

  const cust = await api('/api/entities/Customer', { method: 'POST', token: tokenLaptop, tenantId: shop, body: { name: 'Asha', mobile: '9000000001' } });
  const delNoMaster = await api('/api/functions/manageData', { method: 'POST', token: tokenLaptop, tenantId: shop, body: { action: 'clearBusinessData', confirmation: 'DELETE' } });
  check('Sensitive action before a master password exists: 428 MASTER_NOT_SET', delNoMaster.status === 428 && delNoMaster.data.code === 'MASTER_NOT_SET', JSON.stringify(delNoMaster.data));

  const wrongLogin = await api('/api/auth/security/master', { method: 'POST', token: tokenLaptop, body: { password: 'wrong-pass', new_master: MASTER } });
  check('Setting the master password needs the correct login password', wrongLogin.status === 403);
  const sameAsLogin = await api('/api/auth/security/master', { method: 'POST', token: tokenLaptop, body: { password: PWD, new_master: PWD } });
  check('Master password must differ from the login password', sameAsLogin.status === 400);
  const setM = await api('/api/auth/security/master', { method: 'POST', token: tokenLaptop, body: { password: PWD, new_master: MASTER } });
  const recoveryKey = setM.data.recovery_key;
  check('Master password set; a printable recovery key is issued once', setM.status === 200 && /^[A-Z0-9]{5}(-[A-Z0-9]{5}){5}$/.test(recoveryKey || ''), JSON.stringify(setM.data));

  const noHeader = await api('/api/functions/manageData', { method: 'POST', token: tokenLaptop, tenantId: shop, body: { action: 'clearBusinessData', confirmation: 'DELETE' } });
  check('Sensitive action without the master password: 428 MASTER_REQUIRED', noHeader.status === 428 && noHeader.data.code === 'MASTER_REQUIRED');
  const wrongM = await api('/api/functions/manageData', { method: 'POST', token: tokenLaptop, tenantId: shop, headers: master('nope-nope'), body: { action: 'clearBusinessData', confirmation: 'DELETE' } });
  check('Sensitive action with a wrong master password: 428 MASTER_INVALID', wrongM.status === 428 && wrongM.data.code === 'MASTER_INVALID');
  const verify = await api('/api/auth/security/verify-master', { method: 'POST', token: tokenLaptop, headers: master(MASTER), body: {} });
  check('verify-master accepts the right master password', verify.status === 200);

  // A refused (428) attempt must not be replayed for the same idempotency key.
  const key = `idem-${t}`;
  const first = await api('/api/functions/manageCustomer', { method: 'POST', token: tokenLaptop, tenantId: shop, headers: { 'x-idempotency-key': key }, body: { action: 'create', data: { name: 'Idem', mobile: '9000000002' } } });
  const again = await api('/api/functions/manageCustomer', { method: 'POST', token: tokenLaptop, tenantId: shop, headers: { 'x-idempotency-key': key }, body: { action: 'create', data: { name: 'Idem', mobile: '9000000002' } } });
  const idemCount = ((await api('/api/entities/Customer', { token: tokenLaptop, tenantId: shop })).data || []).filter((c) => c.name === 'Idem').length;
  check('Retrying the same change never creates a duplicate', first.status === again.status && idemCount <= 1, `count=${idemCount}`);

  // --- Second device ---
  const login2 = await api('/api/auth/login', { method: 'POST', body: { email, password: PWD, device_id: 'phone-0001', device_name: 'Owner phone' } });
  const tokenPhone = login2.data.token;
  check('Signing in on a new device registers it', login2.status === 200 && tokenPhone);
  sec = await api('/api/auth/security', { token: tokenLaptop });
  check('Both devices are listed for the account', ['laptop-1', 'phone-0001'].every((id) => (sec.data.devices || []).some((d) => d.id === id)), JSON.stringify(sec.data.devices));

  // --- Download changes for other devices ---
  const since = new Date(Date.now() - 60_000).toISOString();
  const cust2 = await api('/api/entities/Customer', { method: 'POST', token: tokenLaptop, tenantId: shop, body: { name: 'Bharat', mobile: '9000000003' } });
  const changes = await api(`/api/sync/changes?since=${encodeURIComponent(since)}`, { token: tokenPhone, tenantId: shop });
  check('Other device downloads the new record', changes.status === 200 && (changes.data.changes?.Customer || []).some((c) => c.id === cust2.data.id), JSON.stringify(changes.data).slice(0, 200));
  // The cursor overlaps the last 2 s (a change committing right then is never missed; re-sending is harmless).
  await new Promise((r) => setTimeout(r, 2500));
  const mid = await api(`/api/sync/changes?since=${encodeURIComponent(changes.data.server_time)}`, { token: tokenPhone, tenantId: shop });
  const later = await api(`/api/sync/changes?since=${encodeURIComponent(mid.data.server_time)}`, { token: tokenPhone, tenantId: shop });
  check('Nothing new after the returned cursor', later.status === 200 && !(later.data.changes?.Customer || []).some((c) => c.id === cust2.data.id), JSON.stringify(later.data).slice(0, 200));
  const otherShop = await api(`/api/sync/changes?since=${encodeURIComponent(since)}`, { token: (await api('/api/auth/register', { method: 'POST', body: { email: `x_${t}@t.com`, phone: '9876511111', password: PWD } })).data.token, tenantId: shop });
  check('A user of another shop cannot download this shop\'s changes', otherShop.status === 403 || otherShop.status === 401 || !(JSON.stringify(otherShop.data).includes('Bharat')), `status=${otherShop.status}`);

  // --- Conflict: two devices edit the same record ---
  const base = cust.data;
  const edit1 = await api(`/api/entities/Customer/${base.id}`, { method: 'PUT', token: tokenLaptop, tenantId: shop, headers: { 'x-base-entity': 'Customer', 'x-base-id': base.id, 'x-base-updated': base.updated_date }, body: { name: 'Asha (laptop)' } });
  check('First device edit (from the current version) is saved', edit1.status === 200, JSON.stringify(edit1.data));
  const edit2 = await api(`/api/entities/Customer/${base.id}`, { method: 'PUT', token: tokenPhone, tenantId: shop, headers: { 'x-base-entity': 'Customer', 'x-base-id': base.id, 'x-base-updated': base.updated_date, 'x-device-name': 'Owner phone' }, body: { name: 'Asha (phone)' } });
  check('Second device edit from an old version is refused as a conflict', edit2.status === 409 && edit2.data.code === 'CONFLICT' && edit2.data.server_record?.name === 'Asha (laptop)', JSON.stringify(edit2.data).slice(0, 200));
  const now = (await api(`/api/entities/Customer/${base.id}`, { token: tokenLaptop, tenantId: shop })).data;
  check('Nothing was silently overwritten', now.name === 'Asha (laptop)');
  const notes = (await api('/api/entities/Notification', { token: tokenLaptop, tenantId: shop })).data || [];
  check('The owner is notified of the conflict', notes.some((n) => n.type === 'sync_conflict'), JSON.stringify(notes).slice(0, 200));

  // --- Remove a lost device ---
  const revokeNoMaster = await api('/api/auth/devices/phone-0001/revoke', { method: 'POST', token: tokenLaptop, body: {} });
  check('Removing a device needs the master password', revokeNoMaster.status === 428);
  const revoke = await api('/api/auth/devices/phone-0001/revoke', { method: 'POST', token: tokenLaptop, headers: master(MASTER), body: {} });
  check('Owner removes the phone with the master password', revoke.status === 200, JSON.stringify(revoke.data));
  const phoneAfter = await api('/api/entities/Customer', { token: tokenPhone, tenantId: shop });
  check('The removed device is signed out (401 DEVICE_REVOKED)', phoneAfter.status === 401 && phoneAfter.data.code === 'DEVICE_REVOKED', JSON.stringify(phoneAfter.data));
  const laptopAfter = await api('/api/entities/Customer', { token: tokenLaptop, tenantId: shop });
  check('Other devices keep working', laptopAfter.status === 200);

  // --- Forgotten password ---
  const badRecover = await api('/api/auth/recover', { method: 'POST', body: { email, method: 'master', secret: 'wrong-master', new_password: 'NewPass#2026' } });
  check('Recovery with a wrong master password is refused', badRecover.status === 403);
  const rec1 = await api('/api/auth/recover', { method: 'POST', body: { email, method: 'master', secret: MASTER, new_password: 'NewPass#2026' } });
  check('Master password resets the login password', rec1.status === 200);
  check('Old login password no longer works', (await api('/api/auth/login', { method: 'POST', body: { email, password: PWD } })).status === 401);
  check('New login password works', (await api('/api/auth/login', { method: 'POST', body: { email, password: 'NewPass#2026' } })).status === 200);

  const rec2 = await api('/api/auth/recover', { method: 'POST', body: { email, method: 'recovery', secret: recoveryKey.toLowerCase().replace(/-/g, ' '), new_password: 'Third#Pass2026', new_master: 'Master#New2026' } });
  check('Recovery key resets login and master password and issues a new key', rec2.status === 200 && rec2.data.recovery_key && rec2.data.recovery_key !== recoveryKey, JSON.stringify(rec2.data));
  const reuse = await api('/api/auth/recover', { method: 'POST', body: { email, method: 'recovery', secret: recoveryKey, new_password: 'Fourth#Pass2026', new_master: 'Master#Other2026' } });
  check('The old recovery key stops working', reuse.status === 403);
  const tok3 = (await api('/api/auth/login', { method: 'POST', body: { email, password: 'Third#Pass2026' } })).data.token;
  check('New master password works for sensitive actions', (await api('/api/auth/security/verify-master', { method: 'POST', token: tok3, headers: master('Master#New2026'), body: {} })).status === 200);
}

run()
  .then(() => {
    console.log(failures ? `\n${failures} ACCOUNT-SECURITY CHECK(S) FAILED` : '\nALL ACCOUNT-SECURITY & SYNC CHECKS PASSED');
    server?.kill();
    process.exit(failures ? 1 : 0);
  })
  .catch((e) => { console.error('TEST ERROR:', e); server?.kill(); process.exit(1); });
