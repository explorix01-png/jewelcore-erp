import { entityService } from '../db/entityService.js';
import { db } from '../db/database.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';

// The signed-in user, as verified by the server's auth middleware (signature + live account lookup).
// Never decode a token here: an unverified token would let anyone claim any identity.
export function getUserFromRequest(req) {
  return req._user || null;
}

export function createEntitiesProxy(service = entityService) {
  return new Proxy({}, {
    get(target, entityName) {
      return {
        get: async (id) => service.get(entityName, id),
        list: async (sort, limit) => service.list(entityName, sort, limit),
        filter: async (query, sort, limit) => service.filter(entityName, query, sort, limit),
        create: async (data) => service.create(entityName, data),
        update: async (id, data) => service.update(entityName, id, data),
        delete: async (id) => service.delete(entityName, id),
        deleteMany: async (query) => service.deleteMany(entityName, query),
        bulkCreate: async (items) => service.bulkCreate(entityName, items),
      };
    }
  });
}

// LLM gateway: Uses GEMINI_API_KEY if present, with graceful deterministic fallbacks
export async function invokeLLM({ prompt, response_json_schema, file_urls }) {
  const apiKey = process.env.GEMINI_API_KEY || process.env.VITE_GEMINI_API_KEY;
  if (apiKey) {
    try {
      // Call Google Gemini REST endpoint directly
      const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`;
      const parts = [{ text: prompt }];

      if (Array.isArray(file_urls) && file_urls.length > 0) {
        for (const fUrl of file_urls) {
          if (fUrl.startsWith('data:image')) {
            const matches = fUrl.match(/^data:([^;]+);base64,(.+)$/);
            if (matches) {
              parts.push({
                inline_data: {
                  mime_type: matches[1],
                  data: matches[2]
                }
              });
            }
          }
        }
      }

      const bodyPayload = {
        contents: [{ role: 'user', parts }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: response_json_schema
        }
      };

      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload)
      });

      if (res.ok) {
        const json = await res.json();
        const text = json.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) return JSON.parse(text);
      }
    } catch (e) {
      console.warn('Gemini API call failed, using fallback:', e.message);
    }
  }

  // Graceful fallback for barcode reading
  if (prompt.includes('jewellery barcode label')) {
    return { barcode: '' };
  }

  // Graceful fallback for voice assistant intent
  if (prompt.includes('JewelX jewellery ERP voice assistant')) {
    return {
      intent: 'UNKNOWN',
      reply: 'Voice command received.'
    };
  }

  return {};
}

// Data file extractor using xlsx or csv
export async function extractDataFromUploadedFile({ file_url, json_schema }) {
  let buffer;
  if (file_url.startsWith('http://') || file_url.startsWith('https://')) {
    const res = await fetch(file_url);
    buffer = Buffer.from(await res.arrayBuffer());
  } else if (file_url.startsWith('data:')) {
    const base64Data = file_url.split(',')[1];
    buffer = Buffer.from(base64Data, 'base64');
  } else {
    // Local path
    const localPath = file_url.startsWith('/') ? path.join(process.cwd(), file_url) : file_url;
    buffer = fs.readFileSync(localPath);
  }

  let xlsx;
  try {
    xlsx = await import('xlsx');
  } catch (e) {
    throw new Error('xlsx module required for data extraction');
  }

  const workbook = xlsx.read(buffer, { type: 'buffer' });
  const firstSheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[firstSheetName];
  const rows = xlsx.utils.sheet_to_json(sheet);

  return rows;
}

// Stand-in data service for an account that has no shop: every read and write is refused.
const NO_SHOP_SERVICE = new Proxy({}, {
  get: (_t, prop) => (prop === 'then' ? undefined : async () => {
    const e = new Error('This account has no shop yet.');
    e.status = 403;
    throw e;
  }),
});

export function createClientFromRequest(req, options = {}) {
  const user = getUserFromRequest(req);
  const requestedTenantId = options.tenantId || req._tenantId || null;

  const tenantId = requestedTenantId ? String(requestedTenantId) : null;
  const baseService = options.txClient ? entityService.withTx(options.txClient) : (options.entityService || entityService);
  // No shop → no data. Only callers that look a record up by its own secret (the public bill link) may read
  // across shops, and they must ask for it explicitly.
  const scopedService = tenantId ? baseService.forTenant(tenantId) : (options.allowGlobal ? baseService : NO_SHOP_SERVICE);
  const entities = createEntitiesProxy(scopedService);

  const client = {
    tenantId,
    auth: {
      me: async () => user,
    },
    entities,
    asServiceRole: {
      entities,
      integrations: {
        Core: {
          InvokeLLM: invokeLLM,
          ExtractDataFromUploadedFile: extractDataFromUploadedFile,
        }
      }
    },
    bindTenant: (tid) => {
      if (!tid) return;
      client.tenantId = String(tid);
      const newScoped = baseService.forTenant(String(tid));
      const newEntities = createEntitiesProxy(newScoped);
      client.entities = newEntities;
      client.asServiceRole.entities = newEntities;
    },
    withTx: (txClient) => createClientFromRequest(req, { ...options, txClient, tenantId: client.tenantId }),
    users: {
      // Creates the login for an invited person with the starting password chosen by the shop admin.
      // An existing account keeps its own password.
      inviteUser: async (email, role, password, fullName = '') => {
        const cleanEmail = email.toLowerCase();
        const found = await db.query('SELECT id, email, role, password_hash FROM _auth_users WHERE email = $1', [cleanEmail]);
        if (found.rows[0]) {
          if (!found.rows[0].password_hash && password) {
            await db.query('UPDATE _auth_users SET password_hash = $1, updated_at = $2 WHERE id = $3', [bcrypt.hashSync(password, 10), new Date().toISOString(), found.rows[0].id]);
          }
          return found.rows[0];
        }
        const id = crypto.randomUUID();
        const now = new Date().toISOString();
        await db.query(`
          INSERT INTO _auth_users (id, email, password_hash, full_name, role, active_shop_role, created_at, updated_at)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        `, [id, cleanEmail, password ? bcrypt.hashSync(password, 10) : null, fullName, role || 'user', 'staff', now, now]);
        await entityService.create('User', { id, email: cleanEmail, full_name: fullName, role: role || 'user', active_shop_role: 'staff', onboarding_completed: true }).catch(() => {});
        return { id, email: cleanEmail, role: role || 'user', created: true };
      }
    }
  };

  return client;
}

export default createClientFromRequest;
