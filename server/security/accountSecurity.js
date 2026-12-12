// Account security: registered devices, master password, printable recovery key, and recovery sign-in.
//
//  - Every sign-in names the device (device_id from the browser). The token carries it (did); a device the owner
//    has removed is refused on its next request and wipes its local copy.
//  - The master password (separate from the login password) is asked for before sensitive actions
//    (see SENSITIVE below) and can reset a forgotten login password.
//  - The recovery key (shown once, printable) resets the login password and the master password when both are lost.
//    Only bcrypt hashes of the master password and the recovery key are stored.
import crypto from 'node:crypto';

const RECOVERY_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789'; // no I, L, O, U, 0, 1
const MASTER_MIN = 8;

export function normalizeRecoveryKey(key) {
  return String(key || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function newRecoveryKey() {
  const bytes = crypto.randomBytes(30);
  const chars = [...bytes].map((b) => RECOVERY_ALPHABET[b % RECOVERY_ALPHABET.length]).join('');
  return chars.match(/.{5}/g).join('-'); // 6 groups of 5
}

export async function ensureSecuritySchema(db) {
  await db.query(`ALTER TABLE _auth_users ADD COLUMN IF NOT EXISTS phone TEXT`);
  await db.query(`ALTER TABLE _auth_users ADD COLUMN IF NOT EXISTS master_hash TEXT`);
  await db.query(`ALTER TABLE _auth_users ADD COLUMN IF NOT EXISTS recovery_hash TEXT`);
  await db.query(`
    CREATE TABLE IF NOT EXISTS _devices (
      user_id TEXT NOT NULL,
      id TEXT NOT NULL,
      name TEXT,
      platform TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      revoked_at TIMESTAMPTZ,
      PRIMARY KEY (user_id, id)
    )`);
}

const DEVICE_ID = /^[A-Za-z0-9-]{8,64}$/;
export const cleanDeviceId = (v) => (DEVICE_ID.test(String(v || '')) ? String(v) : null);
const cleanName = (v, max = 80) => String(v || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, max);

/** Records a sign-in from a device. Returns the device id to put in the token (null if the client sent none). */
export async function registerDevice(db, userId, body = {}, userAgent = '') {
  const id = cleanDeviceId(body.device_id);
  if (!id) return null;
  const name = cleanName(body.device_name) || 'Browser';
  const platform = cleanName(userAgent, 200);
  // Signing in again with the password re-activates a device that was removed earlier.
  await db.query(`
    INSERT INTO _devices (user_id, id, name, platform, created_at, last_seen_at, revoked_at)
    VALUES ($1, $2, $3, $4, now(), now(), NULL)
    ON CONFLICT (user_id, id) DO UPDATE SET name = EXCLUDED.name, platform = EXCLUDED.platform, last_seen_at = now(), revoked_at = NULL
  `, [userId, id, name, platform]);
  return id;
}

// Revocation is checked on every request; results are cached briefly so this costs one lookup per device per 30 s.
const deviceCache = new Map(); // `${user}|${did}` -> { revoked, at }
const seenWrites = new Map(); // throttle last_seen updates
export function forgetDevice(userId, did) { deviceCache.delete(`${userId}|${did}`); }

export async function isDeviceRevoked(db, userId, did) {
  if (!did) return false;
  const k = `${userId}|${did}`;
  const hit = deviceCache.get(k);
  const now = Date.now();
  if (hit && now - hit.at < 30000) return hit.revoked;
  const r = await db.query('SELECT revoked_at FROM _devices WHERE user_id = $1 AND id = $2', [userId, did]);
  // A token naming a device that has no row (e.g. removed from the table) is treated as revoked.
  const revoked = !r.rows[0] || Boolean(r.rows[0].revoked_at);
  deviceCache.set(k, { revoked, at: now });
  if (!revoked && (!seenWrites.get(k) || now - seenWrites.get(k) > 5 * 60000)) {
    seenWrites.set(k, now);
    db.query('UPDATE _devices SET last_seen_at = now() WHERE user_id = $1 AND id = $2', [userId, did]).catch(() => {});
  }
  return revoked;
}

// ---------------------------------------------------------------------------------------------- master password

/** Sensitive actions: need the acting user's master password (header x-master-password). */
const SENSITIVE = {
  manageMembers: ['reset_password', 'update_role', 'deactivate', 'delete'],
  manageData: ['deleteSelected', 'deleteAllModule', 'clearBusinessData', 'import', 'restore', 'clearSampleData'],
  cancelBill: '*',
  deleteBill: '*',
  restoreRecord: '*',
};

export function isSensitive(functionName, payload = {}) {
  const rule = SENSITIVE[functionName];
  if (!rule) return false;
  return rule === '*' || rule.includes(payload && payload.action);
}

function readMasterHeader(req) {
  const raw = req.headers['x-master-password'];
  if (!raw) return '';
  try { return decodeURIComponent(String(raw)); } catch { return String(raw); }
}

/** null when allowed; otherwise {status, body} to send. 428 tells the app to ask for the master password. */
export async function checkMaster(db, bcrypt, req) {
  const r = await db.query('SELECT master_hash FROM _auth_users WHERE id = $1', [req._user.id]);
  const hash = r.rows[0]?.master_hash;
  if (!hash) {
    return { status: 428, body: { code: 'MASTER_NOT_SET', error: 'Set your master password first (My account & security). It protects sensitive actions like this one.' } };
  }
  const given = readMasterHeader(req);
  if (!given) return { status: 428, body: { code: 'MASTER_REQUIRED', error: 'Enter your master password to continue.' } };
  if (!bcrypt.compareSync(given, hash)) return { status: 428, body: { code: 'MASTER_INVALID', error: 'Wrong master password.' } };
  return null;
}

// ---------------------------------------------------------------------------------------------- routes

export function registerSecurityRoutes(app, { db, bcrypt, rateLimitAuth, requireUser }) {
  const userRow = async (id) => (await db.query('SELECT * FROM _auth_users WHERE id = $1', [id])).rows[0];
  const fail = (res, status, error, code) => res.status(status).json({ error, ...(code ? { code } : {}) });

  // Security overview for the Account page.
  app.get('/api/auth/security', requireUser, async (req, res) => {
    try {
      const u = await userRow(req._user.id);
      const devices = (await db.query(
        'SELECT id, name, platform, created_at, last_seen_at, revoked_at FROM _devices WHERE user_id = $1 ORDER BY last_seen_at DESC',
        [req._user.id],
      )).rows;
      return res.json({
        phone: u?.phone || '',
        has_master: Boolean(u?.master_hash),
        has_recovery: Boolean(u?.recovery_hash),
        current_device: req._deviceId || null,
        devices,
      });
    } catch (e) { return fail(res, 500, e.message); }
  });

  // Set or change the master password. First time: confirm with the login password; later: with the current master.
  // When no recovery key exists yet, one is created and returned (shown once).
  app.post('/api/auth/security/master', requireUser, rateLimitAuth, async (req, res) => {
    try {
      const { password, current_master, new_master } = req.body || {};
      if (!new_master || String(new_master).length < MASTER_MIN) return fail(res, 400, `Master password must be at least ${MASTER_MIN} characters`);
      const u = await userRow(req._user.id);
      if (u.master_hash) {
        if (!current_master || !bcrypt.compareSync(String(current_master), u.master_hash)) return fail(res, 403, 'Current master password is wrong');
      } else if (!password || !u.password_hash || !bcrypt.compareSync(String(password), u.password_hash)) {
        return fail(res, 403, 'Login password is wrong');
      }
      if (u.password_hash && bcrypt.compareSync(String(new_master), u.password_hash)) {
        return fail(res, 400, 'Use a master password that is different from your login password');
      }
      let recovery_key = null;
      const updates = [bcrypt.hashSync(String(new_master), 10)];
      let sql = 'UPDATE _auth_users SET master_hash = $1, updated_at = now()';
      if (!u.recovery_hash) {
        recovery_key = newRecoveryKey();
        updates.push(bcrypt.hashSync(normalizeRecoveryKey(recovery_key), 10));
        sql += `, recovery_hash = $${updates.length}`;
      }
      updates.push(req._user.id);
      await db.query(`${sql} WHERE id = $${updates.length}`, updates);
      return res.json({ success: true, recovery_key });
    } catch (e) { return fail(res, 500, e.message); }
  });

  // Make a new recovery key (the old one stops working). Needs the master password.
  app.post('/api/auth/security/recovery-key', requireUser, rateLimitAuth, async (req, res) => {
    try {
      const denied = await checkMaster(db, bcrypt, req);
      if (denied) return res.status(denied.status).json(denied.body);
      const recovery_key = newRecoveryKey();
      await db.query('UPDATE _auth_users SET recovery_hash = $1, updated_at = now() WHERE id = $2',
        [bcrypt.hashSync(normalizeRecoveryKey(recovery_key), 10), req._user.id]);
      return res.json({ success: true, recovery_key });
    } catch (e) { return fail(res, 500, e.message); }
  });

  // Checks the master password (used by the app before an encrypted backup).
  app.post('/api/auth/security/verify-master', requireUser, rateLimitAuth, async (req, res) => {
    const denied = await checkMaster(db, bcrypt, req);
    if (denied) return res.status(denied.status).json(denied.body);
    return res.json({ success: true });
  });

  app.post('/api/auth/security/phone', requireUser, async (req, res) => {
    const phone = String((req.body || {}).phone || '').replace(/[\s-]/g, '');
    if (!/^(\+?91)?[6-9]\d{9}$/.test(phone)) return fail(res, 400, 'Enter a valid 10-digit mobile number');
    await db.query('UPDATE _auth_users SET phone = $1, updated_at = now() WHERE id = $2', [phone, req._user.id]);
    return res.json({ success: true, phone });
  });

  // Remove a device from the account: it is signed out and its local copy is wiped on its next contact.
  app.post('/api/auth/devices/:id/revoke', requireUser, async (req, res) => {
    try {
      const denied = await checkMaster(db, bcrypt, req);
      if (denied) return res.status(denied.status).json(denied.body);
      const id = cleanDeviceId(req.params.id);
      if (!id) return fail(res, 400, 'Invalid device');
      await db.query('UPDATE _devices SET revoked_at = now() WHERE user_id = $1 AND id = $2', [req._user.id, id]);
      forgetDevice(req._user.id, id);
      return res.json({ success: true });
    } catch (e) { return fail(res, 500, e.message); }
  });

  app.post('/api/auth/devices/:id/rename', requireUser, async (req, res) => {
    const id = cleanDeviceId(req.params.id);
    const name = cleanName((req.body || {}).name);
    if (!id || !name) return fail(res, 400, 'Device name required');
    await db.query('UPDATE _devices SET name = $1 WHERE user_id = $2 AND id = $3', [name, req._user.id, id]);
    return res.json({ success: true });
  });

  // Forgotten login password: email + master password, or email + recovery key.
  // With the recovery key a new master password must be set too, and a fresh recovery key is issued.
  app.post('/api/auth/recover', rateLimitAuth, async (req, res) => {
    try {
      const { email, method, secret, new_password, new_master } = req.body || {};
      const generic = () => fail(res, 403, 'The details do not match. Check the email and the master password or recovery key.');
      if (!email || !secret || !new_password) return fail(res, 400, 'Email, master password or recovery key, and a new password are required');
      if (String(new_password).length < 8) return fail(res, 400, 'New password must be at least 8 characters');
      const u = (await db.query('SELECT * FROM _auth_users WHERE email = $1', [String(email).trim().toLowerCase()])).rows[0];
      if (!u) return generic();
      const now = new Date().toISOString();
      if (method === 'recovery') {
        if (!u.recovery_hash || !bcrypt.compareSync(normalizeRecoveryKey(secret), u.recovery_hash)) return generic();
        if (!new_master || String(new_master).length < MASTER_MIN) return fail(res, 400, `Set a new master password (at least ${MASTER_MIN} characters)`);
        if (String(new_master) === String(new_password)) return fail(res, 400, 'The master password must be different from the login password');
        const recovery_key = newRecoveryKey();
        await db.query(
          'UPDATE _auth_users SET password_hash = $1, master_hash = $2, recovery_hash = $3, updated_at = $4 WHERE id = $5',
          [bcrypt.hashSync(String(new_password), 10), bcrypt.hashSync(String(new_master), 10), bcrypt.hashSync(normalizeRecoveryKey(recovery_key), 10), now, u.id],
        );
        return res.json({ success: true, recovery_key });
      }
      if (!u.master_hash || !bcrypt.compareSync(String(secret), u.master_hash)) return generic();
      if (bcrypt.compareSync(String(new_password), u.master_hash)) return fail(res, 400, 'The login password must be different from the master password');
      await db.query('UPDATE _auth_users SET password_hash = $1, updated_at = $2 WHERE id = $3', [bcrypt.hashSync(String(new_password), 10), now, u.id]);
      return res.json({ success: true });
    } catch (e) { return fail(res, 500, e.message); }
  });
}
