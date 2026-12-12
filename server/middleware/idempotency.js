// Replay protection for writes sent by the offline queue.
// A client sends `x-idempotency-key: <uuid>`. The first response (status < 500) is stored; any repeat of the same key
// by the same user gets that stored response instead of running the write again (e.g. a payment sent twice
// because the connection dropped after the server had already saved it).
import { db } from '../db/database.js';

// Not stored: 401/409/428 depend on state that changes (sign-in, record versions, the master password), so a retry is re-checked.
const TRANSIENT = new Set([401, 409, 428]);

const KEY_PATTERN = /^[A-Za-z0-9_-]{8,100}$/;
const KEEP_DAYS = 30;

export async function ensureIdempotencyTable() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS _idempotency (
      key VARCHAR(100) NOT NULL,
      user_id VARCHAR(100) NOT NULL,
      tenant_id VARCHAR(100),
      status INTEGER NOT NULL,
      body JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id, key)
    );
  `);
  await db.query(`DELETE FROM _idempotency WHERE created_at < NOW() - INTERVAL '${KEEP_DAYS} days'`);
}

export function idempotent(req, res, next) {
  const key = req.headers['x-idempotency-key'];
  if (!key || !req._user) return next();
  if (typeof key !== 'string' || !KEY_PATTERN.test(key)) {
    return res.status(400).json({ error: 'Invalid idempotency key' });
  }
  const userId = String(req._user.id);

  db.query('SELECT status, body FROM _idempotency WHERE user_id = $1 AND key = $2', [userId, key])
    .then((found) => {
      if (found.rows[0]) {
        res.set('x-idempotent-replay', 'true');
        return res.status(found.rows[0].status).json(found.rows[0].body);
      }
      // Capture the response once it is produced and store it for replays.
      const originalJson = res.json.bind(res);
      res.json = (body) => {
        if (res.statusCode < 500 && !TRANSIENT.has(res.statusCode)) {
          db.query(
            `INSERT INTO _idempotency (key, user_id, tenant_id, status, body) VALUES ($1, $2, $3, $4, $5::jsonb)
             ON CONFLICT (user_id, key) DO NOTHING`,
            [key, userId, req._tenantId || null, res.statusCode, JSON.stringify(body ?? null)]
          ).catch((err) => console.warn('[idempotency] store failed:', err.message));
        }
        return originalJson(body);
      };
      return next();
    })
    .catch(next);
}
