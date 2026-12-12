import { sanitizeInternalPath, isAuthRoute, buildLoginUrl } from '@/lib/authReturnTo';
import { configureOffline, entityList, entityGet, entityWrite, functionCall, authMe } from '@/offline/core';
import { configureSync } from '@/offline/sync';
import { wipe as wipeOfflineData } from '@/offline/idb';
import { askMasterPassword } from '@/lib/masterPrompt';
import { deviceId, deviceName, openVaultAfterLogin, wipeDevice, rewrapPassword } from '@/lib/deviceVault';

// JewelX API client: REST calls to the JewelX Express server (same origin).

const getToken = () => {
  if (typeof window === 'undefined') return null;
  const t = localStorage.getItem('token') || null;
  // Guard against corrupted or oversized storage values
  if (t && (typeof t !== 'string' || t.length > 2048 || t === 'null' || t === 'undefined')) {
    localStorage.removeItem('token');
    return null;
  }
  return t;
};

const setToken = (token) => {
  if (typeof window === 'undefined') return;
  if (token && typeof token === 'string' && token !== 'null' && token !== 'undefined') {
    localStorage.setItem('token', token);
  } else {
    localStorage.removeItem('token');
  }
};

const getActiveShopId = () => {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('active_shop_id') || localStorage.getItem('active_tenant_id') || null;
};

const setActiveShopId = (shopId) => {
  if (typeof window === 'undefined') return;
  if (shopId) {
    localStorage.setItem('active_shop_id', shopId);
    localStorage.setItem('active_tenant_id', shopId);
  } else {
    localStorage.removeItem('active_shop_id');
    localStorage.removeItem('active_tenant_id');
  }
};

const REQUEST_TIMEOUT_MS = 25000;

const request = async (url, options = {}) => {
  const token = getToken();
  const activeShopId = getActiveShopId();
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(activeShopId ? { 'x-tenant-id': activeShopId, 'x-shop-id': activeShopId } : {}),
    ...(options.headers || {})
  };

  // A hanging request on a bad connection counts as "no connection" (AbortError), so offline handling takes over.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let res;
  try {
    res = await fetch(url, { ...options, headers, signal: controller.signal });
  } catch (networkErr) {
    networkErr.isNetworkError = true;
    throw networkErr;
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    let errorData = {};
    try {
      errorData = await res.json();
    } catch {
      errorData = { error: res.statusText };
    }
    // Sensitive action: ask for the master password and send the request again with it.
    if (res.status === 428 && ['MASTER_REQUIRED', 'MASTER_INVALID', 'MASTER_NOT_SET'].includes(errorData.code)) {
      const tries = options._masterTries || 0;
      if (errorData.code !== 'MASTER_NOT_SET' && tries < 3) {
        const master = await askMasterPassword({ code: errorData.code, message: errorData.error });
        if (master) {
          return request(url, { ...options, _masterTries: tries + 1, headers: { ...(options.headers || {}), 'x-master-password': encodeURIComponent(master) } });
        }
        errorData = { ...errorData, error: 'Cancelled: the master password is needed for this.', cancelled: true };
      } else if (errorData.code === 'MASTER_NOT_SET') {
        await askMasterPassword({ code: errorData.code, message: errorData.error });
      }
    }
    // This device was removed from the account: sign out and delete its local copy.
    if (res.status === 401 && errorData.code === 'DEVICE_REVOKED') {
      await wipeDevice().catch(() => {});
      if (typeof window !== 'undefined' && !isAuthRoute(window.location.pathname)) window.location.href = '/login?removed=1';
    }
    const err = new Error(errorData.error || errorData.message || `Request failed with status ${res.status}`);
    err.status = res.status;
    // Gateway/bridge says the server is down or starting: same as no connection (device data, queued saves).
    if (res.status === 502 || res.status === 503 || res.status === 504) err.isNetworkError = true;
    err.data = errorData;
    if (errorData.cancelled) err.cancelled = true;
    err.response = { status: res.status, data: errorData };
    throw err;
  }
  return res.json();
};

export const client = {
  auth: {
    setToken: (token) => {
      setToken(token);
    },

    getToken: () => {
      return getToken();
    },

    me: async () => {
      const token = getToken();
      if (!token) throw { status: 401, message: 'Unauthenticated' };
      try {
        return await authMe(() => request('/api/auth/me'));
      } catch (err) {
        // Stale or invalid token: clean it up immediately to stop repeated 401 calls
        if (err.status === 401 || err.status === 403) {
          setToken(null);
        }
        throw err;
      }
    },

    // Creates the account and signs it in (the server returns a token; there is no email verification).
    register: async ({ email, password, full_name, phone }) => {
      const data = await request('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ email, password, full_name, phone, device_id: deviceId(), device_name: deviceName() })
      });
      if (data.token || data.access_token) {
        await openVaultAfterLogin(data.user, password);
        setToken(data.token || data.access_token);
      }
      return data.user;
    },

    resetPasswordRequest: async (email) => {
      return request('/api/auth/reset-password-request', {
        method: 'POST',
        body: JSON.stringify({ email })
      });
    },

    changePassword: async ({ currentPassword, newPassword }) => {
      const result = await request('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ current_password: currentPassword, new_password: newPassword })
      });
      await rewrapPassword(newPassword).catch(() => {}); // the new password also unlocks this device
      return result;
    },

    // Account security (devices, master password, recovery key)
    security: () => request('/api/auth/security'),
    setMasterPassword: (body) => request('/api/auth/security/master', { method: 'POST', body: JSON.stringify(body) }),
    newRecoveryKey: () => request('/api/auth/security/recovery-key', { method: 'POST', body: '{}' }),
    // Checks a master password the page already asked for (no automatic prompt).
    verifyMaster: (master) => request('/api/auth/security/verify-master', {
      method: 'POST', body: '{}', _masterTries: 3, headers: { 'x-master-password': encodeURIComponent(master) },
    }),
    setPhone: (phone) => request('/api/auth/security/phone', { method: 'POST', body: JSON.stringify({ phone }) }),
    revokeDevice: (id) => request(`/api/auth/devices/${encodeURIComponent(id)}/revoke`, { method: 'POST', body: '{}' }),
    renameDevice: (id, name) => request(`/api/auth/devices/${encodeURIComponent(id)}/rename`, { method: 'POST', body: JSON.stringify({ name }) }),
    recover: (body) => request('/api/auth/recover', { method: 'POST', body: JSON.stringify(body) }),

    loginViaEmailPassword: async (email, password) => {
      const data = await request('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password, device_id: deviceId(), device_name: deviceName() })
      });
      if (data.token || data.access_token) {
        // Opens (or creates) this device's encrypted store before the app starts using it.
        await openVaultAfterLogin(data.user, password);
        setToken(data.token || data.access_token);
      }
      return data.user;
    },

    // Signing out removes the shop's data from this device (shared computers).
    logout: async (redirectUrl = '/login') => {
      // Deletes this device's encrypted copy and its key.
      await wipeDevice().catch(() => wipeOfflineData().catch(() => {}));
      setToken(null);
      setActiveShopId(null);
      if (typeof window !== 'undefined') {
        const safe = sanitizeInternalPath(redirectUrl, '/login');
        window.location.href = isAuthRoute(safe) ? '/login' : safe;
      }
    },

    redirectToLogin: (returnTo) => {
      if (typeof window === 'undefined') return;
      // Rule 1: The login page must NEVER redirect to itself
      if (isAuthRoute(window.location.pathname)) {
        return;
      }
      const dest = buildLoginUrl(returnTo);
      const current = window.location.pathname + window.location.search;
      if (current === dest) {
        return;
      }
      window.location.href = dest;
    }
  },

  shops: {
    getActiveShopId,
    setActiveShopId,
    listMyShops: async () => request('/api/auth/my-shops'),
    switchShop: async (shopId) => {
      const res = await request('/api/auth/switch-shop', {
        method: 'POST',
        body: JSON.stringify({ shop_id: shopId })
      });
      if (res.success) {
        setActiveShopId(shopId);
      }
      return res;
    }
  },

  entities: new Proxy({}, {
    get(target, entityName) {
      const base = `/api/entities/${entityName}`;
      const send = (url, method, body, key) => request(url, {
        method,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        ...(key ? { headers: { 'x-idempotency-key': key } } : {}),
      });
      return {
        list: async (sort = '-created_date', limit = 100) => {
          const params = new URLSearchParams();
          if (sort) params.set('sort', sort);
          if (limit) params.set('limit', limit);
          return entityList(entityName, {}, sort, limit, () => request(`${base}?${params.toString()}`));
        },

        filter: async (query = {}, sort = '-created_date', limit = 100) => {
          return entityList(entityName, query, sort, limit, () => send(`${base}/filter`, 'POST', { query, sort, limit }));
        },

        get: async (id) => entityGet(entityName, id, () => request(`${base}/${id}`)),

        create: async (data) => entityWrite(entityName, 'POST', null, data, (body, key) => send(base, 'POST', body, key)),

        update: async (id, data) => entityWrite(entityName, 'PUT', id, data, (body, key) => send(`${base}/${id}`, 'PUT', body, key)),

        delete: async (id) => entityWrite(entityName, 'DELETE', id, undefined, (_body, key) => send(`${base}/${id}`, 'DELETE', undefined, key)),
      };
    }
  }),

  functions: {
    // Reads come from the device when offline; allowed writes are queued and synced (src/offline/policy.js).
    // opts.master: a master password the page already asked for (sent once, no second prompt).
    invoke: async (functionName, payload = {}, opts = {}) => {
      const data = await functionCall(functionName, payload, (key) => request(`/api/functions/${functionName}`, {
        method: 'POST',
        body: JSON.stringify(payload),
        headers: {
          ...(key ? { 'x-idempotency-key': key } : {}),
          ...(opts.master ? { 'x-master-password': encodeURIComponent(opts.master) } : {}),
        },
      }));
      return { data };
    }
  },

  integrations: {
    Core: {
      UploadFile: async ({ file }) => {
        const formData = new FormData();
        formData.append('file', file);
        const token = getToken();
        const res = await fetch('/api/upload', {
          method: 'POST',
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          body: formData
        });
        if (!res.ok) {
          throw new Error('File upload failed');
        }
        return res.json();
      },

      UploadPublicFile: async ({ file }) => {
        const formData = new FormData();
        formData.append('file', file);
        const token = getToken();
        const res = await fetch('/api/upload', {
          method: 'POST',
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          body: formData
        });
        if (!res.ok) {
          throw new Error('File upload failed');
        }
        return res.json();
      }
    }
  }
};

configureOffline({ request, getActiveShopId, getToken });
configureSync({
  getToken,
  getActiveShopId,
  getDeviceName: deviceName,
  onRevoked: () => {
    wipeDevice().catch(() => {}).finally(() => { if (typeof window !== 'undefined') window.location.href = '/login?removed=1'; });
  },
});

// Diagnostics and end-to-end tests (tests/offline-e2e.mjs). Grants nothing extra: page scripts can already call the API.
if (typeof window !== 'undefined') window.__JEWELX_API__ = client;

export const api = client;
export default client;
