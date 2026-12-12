// End-to-end offline test in a real browser (Chromium via Playwright), against the production build.
// Proves: the installed app opens with no internet, shows the shop's data, saves new work on the device,
// and syncs it to the server when the connection returns.
// Run: npm run build && npm run test:offline-e2e
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';

const PORT = 3095;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN = { email: 'admin@jewelcore.local', password: 'Admin@JewelX2026' }; // dev seed account
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jewelx-e2e-'));

let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? '✓ PASS' : '✗ FAIL'}: ${name}${ok || !detail ? '' : ` — ${detail}`}`);
  if (!ok) failures++;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const PIN = '2580';
// Setting a PIN needs OK; the unlock screen opens by itself once the PIN is complete.
const typePin = async (page, pin, { ok = true } = {}) => {
  for (const d of pin) await page.click(`.pin-key:text-is("${d}")`);
  if (ok) await page.click('.pin-key:text-is("OK")');
};

async function until(fn, ms = 20000, step = 250) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch { /* retry */ }
    await wait(step);
  }
  return null;
}

// Reads the offline queue / records straight from the page's IndexedDB.
const idbCount = (page, store) => page.evaluate((s) => new Promise((resolve) => {
  const req = indexedDB.open('jewelx-offline');
  req.onsuccess = () => {
    const db = req.result;
    if (!db.objectStoreNames.contains(s)) return resolve(0);
    const c = db.transaction(s).objectStore(s).count();
    c.onsuccess = () => resolve(c.result);
  };
  req.onerror = () => resolve(-1);
}), store);

async function serverApi(token, shop, pathname, body) {
  const res = await fetch(`${BASE}${pathname}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'x-tenant-id': shop },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json();
}

async function run() {
  const server = spawn(process.execPath, ['server/server.js'], {
    env: { ...process.env, PORT: String(PORT), PG_DATA_DIR: dataDir, NODE_ENV: 'development', LOG_LEVEL: 'warn' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  // Installed Chrome if present (PW_CHANNEL=chromium to use Playwright's own build).
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || 'chrome' });
  try {
    const up = await until(async () => (await fetch(`${BASE}/api/health`)).ok, 90000, 500);
    if (!up) throw new Error('server did not start');

    // 0. Shop data created online before this device signs in.
    const login = await (await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ADMIN) })).json();
    const session = await (await fetch(`${BASE}/api/functions/resolveSession`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${login.token}` }, body: '{}' })).json();
    const seedShop = session.shop?.id;
    const seeded = [];
    for (let i = 1; i <= 4; i++) {
      const name = `Server Cust ${i}-${Date.now()}`;
      await serverApi(login.token, seedShop, '/api/functions/manageCustomer', { action: 'create', data: { name, mobile: `98000000${i}0` } });
      seeded.push(name);
    }
    for (let i = 1; i <= 3; i++) {
      await serverApi(login.token, seedShop, '/api/entities/InventoryItem', { item_name: `Ring ${i}`, metal_type: 'gold', quantity: 1, status: 'in_stock', is_archived: false });
    }

    const context = await browser.newContext();
    const page = await context.newPage();
    if (process.env.E2E_DEBUG) {
      page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('  [browser]', m.text().slice(0, 200)); });
      page.on('request', (r) => { if (r.url().includes('/api/')) console.log('  [req]', r.method(), r.url().replace(/^https?:\/\/[^/]+/, '').slice(0, 90)); });
      page.on('requestfailed', (r) => console.log('  [failed]', r.method(), r.url().slice(0, 120), r.failure()?.errorText));
      page.on('response', (r) => { if (r.status() >= 400) console.log('  [http]', r.status(), r.request().method(), r.url().slice(0, 120)); });
    }

    // 1. Sign in online; the app installs itself (service worker) and copies the shop's data to the device.
    await page.goto(`${BASE}/login`);
    await page.fill('#email', ADMIN.email);
    await page.fill('#password', ADMIN.password);
    await page.click('button[type="submit"]');
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30000 });
    // First sign-in on this device: choose a PIN (twice), then the master-password step (later).
    const pinStep = await until(() => page.locator('text=Set a PIN for this device').first().isVisible(), 15000);
    check('First sign-in asks for a PIN for this device', Boolean(pinStep));
    await typePin(page, PIN);
    await until(() => page.locator('text=Enter the PIN again').first().isVisible(), 5000);
    await typePin(page, PIN);
    const masterStep = await until(() => page.locator('text=Protect your account').first().isVisible(), 15000);
    if (masterStep) await page.click('text=Remind me later');
    await until(() => page.locator('.jx-sidebar').first().isVisible(), 20000);
    const swReady = await until(() => page.evaluate(() => navigator.serviceWorker?.controller != null || navigator.serviceWorker.ready.then(() => true)), 20000);
    check('Service worker installed', Boolean(swReady));
    const warmed = await until(async () => (await idbCount(page, 'records')) >= 9, 30000);
    check('Shop data copied to the device after sign-in', Boolean(warmed), `records=${await idbCount(page, 'records')}`);
    const sealed = await page.evaluate((needle) => new Promise((resolve) => {
      const req = indexedDB.open('jewelx-offline');
      req.onsuccess = () => {
        const g = req.result.transaction('records').objectStore('records').getAll();
        g.onsuccess = () => resolve({
          all: g.result.length,
          boxed: g.result.filter((r) => r.box && r.box.ct && !r.data).length,
          plain: g.result.filter((r) => JSON.stringify(r).includes(needle)).length,
        });
      };
    }), seeded[0]);
    check('Shop data on the device is encrypted (no readable customer names)', sealed.all > 0 && sealed.boxed === sealed.all && sealed.plain === 0, JSON.stringify(sealed));
    const token = await page.evaluate(() => localStorage.getItem('token'));
    const shop = await page.evaluate(() => localStorage.getItem('active_shop_id'));

    // Make sure the page is controlled by the service worker before going offline.
    await page.reload();
    await until(() => page.evaluate(() => navigator.serviceWorker.controller != null), 15000);

    // 2. Go offline and restart the app.
    await context.setOffline(true);
    await page.goto(`${BASE}/customers`);
    await page.waitForLoadState('domcontentloaded');
    const shellLoaded = await until(() => page.locator('text=New Customer').first().isVisible(), 20000);
    check('App opens with no internet (signed in, customers screen)', Boolean(shellLoaded), page.url());
    const offlineList = await until(() => page.locator(`text=${seeded[0]}`).first().isVisible(), 10000);
    check("Offline customers screen lists the server's customers", Boolean(offlineList));

    // 3. Create a customer offline through the normal screen.
    const name = `Offline Cust ${Date.now()}`;
    await page.locator('button:has-text("New Customer")').first().click();
    await page.fill('input[placeholder="e.g. Rameshwar Soni"]', name);
    await page.fill('input[placeholder="e.g. 9876543210"]', '9123456780');
    await page.locator('[role="dialog"] button:has-text("Save")').last().click();
    const queued = await until(async () => (await idbCount(page, 'queue')) === 1, 10000);
    check('Offline customer is saved on the device and queued', Boolean(queued), `queue=${await idbCount(page, 'queue')}`);
    const shown = await until(() => page.locator(`text=${name}`).first().isVisible(), 10000);
    check('Offline customer shows in the list straight away', Boolean(shown));
    const banner = await until(() => page.locator('text=change waiting').first().isVisible(), 5000);
    check('Banner says a change is waiting', Boolean(banner));

    // 3b. A new window with no internet: the PIN opens the encrypted data on this device.
    const page2 = await context.newPage();
    await page2.goto(`${BASE}/customers`);
    const askedPin = await until(() => page2.locator('.pin-dots').first().isVisible(), 20000);
    check('New window offline asks for the PIN', Boolean(askedPin));
    await typePin(page2, '1111', { ok: false });
    const wrong = await until(() => page2.locator('text=Wrong PIN').first().isVisible(), 5000);
    check('A wrong PIN is refused', Boolean(wrong));
    await typePin(page2, PIN, { ok: false });
    const unlocked = await until(() => page2.locator(`text=${name}`).first().isVisible(), 20000);
    check('The right PIN opens the app offline with this device\'s data', Boolean(unlocked));
    await page2.close();

    // 4. Back online: the change syncs by itself.
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    const synced = await until(async () => (await idbCount(page, 'queue')) === 0, 30000);
    check('Queued change syncs when the connection returns', Boolean(synced), `queue=${await idbCount(page, 'queue')}`);
    const onServer = await serverApi(token, shop, '/api/entities/Customer/filter', { query: { name } });
    check('Customer exists on the server exactly once', Array.isArray(onServer) && onServer.length === 1, JSON.stringify(onServer).slice(0, 200));

    // 5. Offline bill: saved as PROVISIONAL, gets its real invoice number when it syncs.
    const customerId = onServer[0]?.id;
    await context.setOffline(true);
    await page.goto(`${BASE}/billing`);
    const billingOpens = await until(() => page.locator('text=Finalize Bill').first().isVisible(), 20000);
    check('Billing screen opens offline', Boolean(billingOpens));
    const operationId = `op-e2e-${Date.now()}`;
    const provisional = await page.evaluate(async ({ customerId, operationId }) => {
      const api = window.__JEWELX_API__;
      const res = await api.functions.invoke('finalizeBill', {
        customer_id: customerId, bill_source: 'manual', operation_id: operationId, gst_enabled: false,
        items: [{ item_name: 'Offline Ring', quantity: 1, gross_weight: 5, net_weight: 4.8, metal_type: 'gold', purity_display: '22K', rate_per_gram: 6600, making_charge: 500, making_charge_type: 'fixed' }],
        bill_discount: 0, paid_amount: 1000, payment_mode: 'cash',
      });
      const bill = await api.entities.Bill.get(res.data.bill_id);
      const items = await api.entities.BillItem.filter({ bill_id: res.data.bill_id });
      return { result: res.data, bill, itemCount: items.length };
    }, { customerId, operationId });
    check('Offline bill is saved as provisional with a provisional number',
      provisional.result.provisional === true && provisional.bill.status === 'provisional' && String(provisional.bill.bill_number).startsWith('PROVISIONAL'),
      JSON.stringify(provisional.result));
    check('Provisional bill total matches the billing maths', provisional.bill.total_amount === 32180 && provisional.itemCount === 1,
      `total=${provisional.bill.total_amount} items=${provisional.itemCount}`);

    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    const billSynced = await until(async () => (await idbCount(page, 'queue')) === 0, 30000);
    const queueDump = billSynced ? '' : await page.evaluate(() => new Promise((resolve) => {
      const req = indexedDB.open('jewelx-offline');
      req.onsuccess = () => { const g = req.result.transaction('queue').objectStore('queue').getAll(); g.onsuccess = () => resolve(JSON.stringify(g.result.map((i) => ({ label: i.label, status: i.status, error: i.error, attempts: i.attempts })))); };
    }));
    check('Provisional bill syncs when the connection returns', Boolean(billSynced), queueDump);
    const serverBills = await serverApi(token, shop, '/api/entities/Bill/filter', { query: { operation_id: operationId } });
    check('Server has exactly one bill with a real invoice number',
      Array.isArray(serverBills) && serverBills.length === 1 && !String(serverBills[0].bill_number).startsWith('PROVISIONAL') && serverBills[0].status === 'finalized',
      JSON.stringify(serverBills).slice(0, 200));
    const swapped = await page.evaluate(async ({ provisionalId, realId }) => {
      const api = window.__JEWELX_API__;
      const real = await api.entities.Bill.get(realId);
      let stillProvisional = true;
      try { await api.entities.Bill.get(provisionalId); } catch { stillProvisional = false; }
      return { realNumber: real.bill_number, stillProvisional };
    }, { provisionalId: provisional.result.bill_id, realId: serverBills[0]?.id });
    check('Device replaced the provisional bill with the real one', swapped.stillProvisional === false && swapped.realNumber === serverBills[0]?.bill_number, JSON.stringify(swapped));

    await context.close();
  } finally {
    await browser.close();
    server.kill();
    await wait(500);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
  console.log(failures === 0 ? '\nOFFLINE E2E: ALL CHECKS PASSED' : `\nOFFLINE E2E: ${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

run().catch((err) => { console.error(err); process.exit(1); });
